/**
 * PipeRun Hierarchy — Person → Company → Deal management.
 * Extracted from smart-ops-lia-assign for reuse.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isFakeEmail } from "./lead-identity-guard.ts";
import {
  PIPELINES,
  STAGES_VENDAS,
  ORIGINS,
  piperunPost,
  piperunPut,
  piperunGet,
  updateDealOwner,
  addDealNote,
  customFieldsToDealPayload,
  PESSOA_CUSTOM_FIELDS,
  PESSOA_CUSTOM_FIELD_HASHES,
  buildPersonFormCustomFields,
} from "./piperun-field-map.ts";
import { findPersonByContact, verifyAndRecoverPersonContact } from "./piperun-person-resolver.ts";
import { loadOrganizationOpenVendasDeal } from "./organization-golden-rule.ts";

type SupabaseClient = ReturnType<typeof createClient>;

// ── Person Operations ──

export async function findPersonByEmail(
  apiToken: string,
  email: string,
  supabase?: SupabaseClient,
): Promise<{ id: number; company_id: number | null } | null> {
  if (!email) return null;
  const hit = await findPersonByContact(apiToken, email, null, supabase);
  if (!hit) return null;
  return { id: hit.id, company_id: hit.company_id };
}

export async function createPerson(
  apiToken: string,
  lead: Record<string, unknown>,
  originId?: number | null,
): Promise<number | null> {
  const email = lead.email as string | null;
  const nome = (lead.nome || email || "Lead Sem Nome") as string;
  const phone = (lead.telefone_normalized || lead.telefone_raw) as string | null;
  const especialidade = lead.especialidade as string | null;
  const areaAtuacao = lead.area_atuacao as string | null;

  // ── Hard-gate: NEVER create a Person without email AND without phone ──
  // Mirrors the guard in smart-ops-lia-assign:createPerson. Without at least
  // one identifier the resulting Person card cannot be deduplicated and ends
  // up as a permanent ghost in the CRM.
  if (!email && !phone) {
    console.warn(`[piperun-hierarchy] BLOCKED createPerson: no email AND no phone (nome="${nome}")`);
    return null;
  }

  const personPayload: Record<string, unknown> = { name: nome };
  if (email) personPayload.emails = [{ email }];
  if (phone) personPayload.phones = [{ phone }];
  if (especialidade) personPayload.job_title = especialidade;
  if (originId && Number.isFinite(originId)) personPayload.origin_id = originId;

  const personCustomFields: Array<{ custom_field_id: number; value: string }> = [];
  // Pessoa custom field IDs 674001/674002 rejected by Piperun (422). Disabled.
  void areaAtuacao; void especialidade; void personCustomFields;

  console.log(`[piperun-hierarchy] Creating person: ${nome}`);
  const createRes = await piperunPost(apiToken, "persons", personPayload);
  if (createRes.success && createRes.data) {
    const personData = (createRes.data as Record<string, unknown>).data as Record<string, unknown> | undefined;
    if (personData?.id) return Number(personData.id);
  }
  console.warn(`[piperun-hierarchy] Failed to create person (${createRes.status})`);
  return null;
}

export async function updatePersonFields(
  apiToken: string,
  personId: number,
  lead: Record<string, unknown>,
  originId?: number | null,
  supabase?: SupabaseClient,
): Promise<void> {
  const nome = (lead.nome || lead.email || "") as string;
  const email = lead.email as string | null;
  const phone = (lead.telefone_normalized || lead.telefone_raw) as string | null;
  const especialidade = lead.especialidade as string | null;
  const areaAtuacao = lead.area_atuacao as string | null;

  const updatePayload: Record<string, unknown> = {};
  if (nome) updatePayload.name = nome;
  // Re-publish canonical email — Piperun's native Meta integration leaves
  // emails[] empty on the Person card; without this PUT the card stays blank.
  if (email && !isFakeEmail(email)) updatePayload.emails = [{ email }];
  if (phone) updatePayload.phones = [{ phone }];
  if (especialidade) updatePayload.job_title = especialidade;
  if (originId && Number.isFinite(originId)) updatePayload.origin_id = originId;
  void areaAtuacao;

  // Person form custom fields: 772727 (Scanner), 772728 (Impressora),
  // 673900 (Área), 445631 (Especialidade). Verified IDs from PipeRun registry.
  const personCF = buildPersonFormCustomFields(lead);
  if (personCF.length > 0) updatePayload.custom_fields = personCF;

  if (Object.keys(updatePayload).length === 0) return;

  let res = await piperunPut(apiToken, `persons/${personId}`, updatePayload);
  console.log(`[piperun-hierarchy] Person ${personId} update: ${res.success} (${res.status}) cf=${personCF.length}`);

  // If full PUT failed and we sent custom_fields, retry without them so contact
  // data still lands on the Person card.
  if (!res.success && updatePayload.custom_fields) {
    const { custom_fields: _cf, ...withoutCF } = updatePayload;
    res = await piperunPut(apiToken, `persons/${personId}`, withoutCF);
    console.log(`[piperun-hierarchy] Person ${personId} retry without custom_fields: ${res.success} (${res.status})`);
  }

  // Active verify-and-recover: detect PipeRun's silent reject of emails/phones
  // and remap the lead to the rightful owner if needed.
  if (supabase && (updatePayload.emails || updatePayload.phones)) {
    try {
      const verify = await verifyAndRecoverPersonContact(
        apiToken,
        supabase,
        String(lead.id || ""),
        personId,
        email && !isFakeEmail(email) ? email : null,
        phone || null,
      );
      console.log(`[piperun-hierarchy] verifyRecover person=${personId} ok=${verify.ok} reason=${verify.reason || "-"} remapped=${verify.remapped_to || "-"}`);
    } catch (e) {
      console.warn("[piperun-hierarchy] verifyAndRecover error:", e);
    }
  }
}

// ── Company Operations ──

export async function findOrCreateCompany(
  apiToken: string,
  personId: number,
  existingCompanyId: number | null,
  lead: Record<string, unknown>
): Promise<number | null> {
  const nome = (lead.nome || lead.email || "Empresa Lead") as string;
  const email = lead.email as string | null;
  const phone = (lead.telefone_normalized || lead.telefone_raw) as string | null;
  const cnpj = lead.empresa_cnpj as string | null;
  const razaoSocial = lead.empresa_razao_social as string | null;
  const segmento = lead.empresa_segmento as string | null;
  const website = lead.empresa_website as string | null;

  if (existingCompanyId) {
    const enrichPayload: Record<string, unknown> = { name: razaoSocial || nome };
    if (email) enrichPayload.emails = [{ email }];
    if (phone) enrichPayload.phones = [{ phone }];
    if (cnpj) enrichPayload.cnpj = cnpj;
    if (segmento) enrichPayload.segment = segmento;
    if (website) enrichPayload.website = website;
    await piperunPut(apiToken, `companies/${existingCompanyId}`, enrichPayload);
    return existingCompanyId;
  }

  const companyPayload: Record<string, unknown> = { name: razaoSocial || nome };
  if (email) companyPayload.emails = [{ email }];
  if (phone) companyPayload.phones = [{ phone }];
  if (cnpj) companyPayload.cnpj = cnpj;
  if (segmento) companyPayload.segment = segmento;
  if (website) companyPayload.website = website;

  const createRes = await piperunPost(apiToken, "companies", companyPayload);
  const companyId = ((createRes.data as Record<string, unknown>)?.data as Record<string, unknown>)?.id;

  if (companyId) {
    await piperunPut(apiToken, `persons/${personId}`, { company_id: Number(companyId) });
    return Number(companyId);
  }
  return null;
}

export async function fetchCompanyData(
  apiToken: string,
  companyId: number
): Promise<Record<string, unknown> | null> {
  try {
    const res = await piperunGet(apiToken, `companies/${companyId}`, {});
    if (res.success && res.data) {
      const companyData = (res.data as Record<string, unknown>).data as Record<string, unknown> | undefined;
      return companyData || null;
    }
  } catch (e) {
    console.warn("[piperun-hierarchy] Error fetching company data:", e);
  }
  return null;
}

// ── Deal Operations ──

export async function findPersonDeals(
  apiToken: string,
  personId: number
): Promise<Array<Record<string, unknown>>> {
  try {
    const res = await piperunGet(apiToken, "deals", { person_id: personId, show: 50 });
    if (res.success && res.data) {
      const items = (res.data as Record<string, unknown>).data as Array<Record<string, unknown>> | undefined;
      if (items) return items.filter((d) => d.deleted !== 1 && d.deleted !== true);
    }
  } catch (e) {
    console.warn("[piperun-hierarchy] Error fetching person deals:", e);
  }
  return [];
}

export async function updateExistingDeal(
  apiToken: string,
  dealId: number,
  ownerId: number | null,
  customFields: Array<{ custom_field_id: number; value: string }>,
  lead: Record<string, unknown>,
  companyId: number | null | undefined,
  supabase: SupabaseClient,
  buildNotification: (lead: Record<string, unknown>, supabase: SupabaseClient) => Promise<string>
): Promise<void> {
  const cfPayload = customFieldsToDealPayload(customFields);
  // ORIGIN FROZEN on existing deals — origin is set only on createNewDeal.
  const updatePayload: Record<string, unknown> = {};
  if (cfPayload.length > 0) updatePayload.custom_fields = cfPayload;
  if (companyId) updatePayload.company_id = companyId;

  if (ownerId !== null) {
    // Canonical owner-change path: PUT + prune leftover involved users.
    await updateDealOwner(apiToken, dealId, ownerId, updatePayload);
  } else {
    await piperunPut(apiToken, `deals/${dealId}`, updatePayload);
  }

  const noteText = await buildNotification(lead, supabase);
  await addDealNote(apiToken, dealId, noteText);
}

export async function moveDealToVendas(
  apiToken: string,
  dealId: number,
  ownerId: number,
  stageId: number,
  customFields: Array<{ custom_field_id: number; value: string }>,
  lead: Record<string, unknown>,
  companyId: number | null | undefined,
  supabase: SupabaseClient,
  buildNotification: (lead: Record<string, unknown>, supabase: SupabaseClient) => Promise<string>
): Promise<void> {
  const cfPayload = customFieldsToDealPayload(customFields);
  // ORIGIN FROZEN on existing deals — only stage/owner/pipeline change here.
  const updatePayload: Record<string, unknown> = {
    pipeline_id: PIPELINES.VENDAS,
    stage_id: stageId,
    freezed: 0,
  };
  if (cfPayload.length > 0) updatePayload.custom_fields = cfPayload;
  if (companyId) updatePayload.company_id = companyId;

  await updateDealOwner(apiToken, dealId, ownerId, updatePayload);

  const noteText = "🔄 [Dra. L.I.A.] Deal reativado do funil Estagnados → Funil de Vendas\n\n" +
    await buildNotification(lead, supabase);
  await addDealNote(apiToken, dealId, noteText);
}

export async function createNewDeal(
  apiToken: string,
  personId: number,
  companyId: number | null,
  lead: Record<string, unknown>,
  pipelineId: number,
  stageId: number,
  ownerId: number,
  customFields: Array<{ custom_field_id: number; value: string }>,
  email: string,
  supabase: SupabaseClient,
  buildNotification: (lead: Record<string, unknown>, supabase: SupabaseClient) => Promise<string>
): Promise<string | null> {
  if (pipelineId === PIPELINES.VENDAS && companyId) {
    const organization = await loadOrganizationOpenVendasDeal(supabase, {
      companyId,
      excludeLeadId: String(lead.id ?? ""),
    });
    if (!organization.fetched_ok || organization.deal) {
      console.warn(`[piperun-hierarchy] Organization Golden Rule: criação bloqueada company=${companyId}; deal=${organization.deal?.piperun_deal_id ?? "consulta indisponível"}`);
      return null;
    }
  }
  const dealPayload: Record<string, unknown> = {
    title: lead.nome || email,
    pipeline_id: pipelineId,
    stage_id: stageId,
    owner_id: ownerId,
    origin_id: ORIGINS.DRA_LIA.id,
    reference: email,
    person_id: personId,
  };
  if (companyId) dealPayload.company_id = companyId;
  if (customFields.length > 0) dealPayload.custom_fields = customFields;

  const createRes = await piperunPost(apiToken, "deals", dealPayload);
  if (createRes.success && createRes.data) {
    const dealData = (createRes.data as Record<string, unknown>).data as Record<string, unknown> | undefined;
    if (dealData?.id) {
      const dealId = String(dealData.id);
      const noteText = await buildNotification(lead, supabase);
      await addDealNote(apiToken, Number(dealId), noteText);
      return dealId;
    }
  }
  return null;
}

export async function resolveFirstStage(
  apiToken: string,
  pipelineId: number
): Promise<number> {
  try {
    const res = await piperunGet(apiToken, `stages`, { pipeline_id: pipelineId });
    if (res.success && res.data) {
      const stages = (res.data as Record<string, unknown>).data as Array<Record<string, unknown>> | undefined;
      if (stages && stages.length > 0) {
        return Number(stages[0].id);
      }
    }
  } catch (e) {
    console.warn("[piperun-hierarchy] Error resolving first stage:", e);
  }
  return STAGES_VENDAS.SEM_CONTATO;
}
