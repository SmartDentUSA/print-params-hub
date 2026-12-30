import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { computeTagsFromStage, mergeTagsCrm, sendCampaignViaSellFlux, ALL_STAGNATION_TAGS, JOURNEY_TAGS } from "../_shared/sellflux-field-map.ts";
import {
  PIPELINES,
  STAGES_VENDAS,
  STAGES_ESTAGNADOS,
  STAGE_TO_ETAPA,
  DEAL_STATUS_MAP,
  normalizePipeRunDealStatus,
  DEAL_CUSTOM_FIELDS,
  PIPELINE_NAMES,
  PIPERUN_USERS,
  getCustomFieldValue,
  parseProposalItems,
  cleanPersonName,
  deepParseStringifiedFields,
  buildRichDealSnapshot,
  upsertDealHistory,
  callNormalizeFromLead,
  type RichDealSnapshot,
} from "../_shared/piperun-field-map.ts";
import { addDealNote, piperunPut } from "../_shared/piperun-field-map.ts";
import { buildSellerDealSummaryHTML } from "../_shared/seller-summary.ts";
import { validateLeadIdentity, logRejectedLead } from "../_shared/lead-identity-guard.ts";
import { normalizeBrazilianPhone } from "../_shared/phone-normalize.ts";
import { loadOrganizationOpenVendasDeal } from "../_shared/organization-golden-rule.ts";
import { sanitizeEquipmentLabel } from "../_shared/equipment-field-guard.ts";
import { equipmentAnswerFields } from "../_shared/equipment-answer.ts";
import { normalizeAreaAtuacao } from "../_shared/zernio-field-normalizer.ts";
import { hydrateDealPayload, needsHydration, fetchCompanyContacts } from "../_shared/piperun-deal-hydrate.ts";
import { claimSellerNoteSlot, releaseSellerNoteSlot } from "../_shared/seller-note-lock.ts";
import { syncPiperunActivitiesToTimeline } from "../_shared/piperun-activity-normalizer.ts";
import { sanitizeEmailField } from "../_shared/email-sanitize.ts";
import {
  buildProposalEvents,
  buildStageSnapshotEvent,
  insertTimelineEvents,
  type DealContext,
} from "../_shared/crm-timeline-events.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Sanitizador único (corrige typos, separa listas "a@x.com, b@y.com",
// rejeita domínio puro/placeholder) — nada é descartado: secundários e valor
// bruto inválido são preservados em colunas próprias.
function normalizeEmail(raw: string | null | undefined): string | null {
  return sanitizeEmailField(raw).primary;
}

function isStagnantPipeline(pipelineId: number | undefined): boolean {
  return pipelineId === PIPELINES.ESTAGNADOS;
}

function isInStagnantStatus(leadStatus: string): boolean {
  return leadStatus.startsWith("est_") || leadStatus === "estagnado_final";
}

// (deepParseStringifiedFields is now imported from shared piperun-field-map.ts)

// ─── Payload Extraction Helpers ───

function extractIds(deal: Record<string, unknown>) {
  const stage = deal.stage as Record<string, unknown> | undefined;
  const pipeline = deal.pipeline as Record<string, unknown> | undefined;
  const owner = (deal.owner || deal.user) as Record<string, unknown> | undefined;
  const person = deal.person as Record<string, unknown> | undefined;
  // Merge: deal.company traz contact_emails/contact_phones; person.company
  // costuma ser uma versão reduzida (só id/name/cnae). Mesclando garantimos
  // que campos de contato da empresa não se percam quando a Person também
  // referencia a company.
  const dealCompany = deal.company as Record<string, unknown> | undefined;
  const personCompany = person?.company as Record<string, unknown> | undefined;
  const company: Record<string, unknown> | undefined =
    dealCompany || personCompany
      ? { ...(dealCompany || {}), ...(personCompany || {}) }
      : undefined;

  return {
    stageId: Number(stage?.id || deal.stage_id) || undefined,
    stageName: stage?.name ? String(stage.name) : null,
    pipelineId: Number(pipeline?.id || deal.pipeline_id) || undefined,
    pipelineName: pipeline?.name ? String(pipeline.name) : null,
    ownerId: Number(owner?.id || deal.owner_id || deal.user_id) || undefined,
    ownerName: owner?.name ? String(owner.name) : null,
    ownerEmail: owner?.email ? String(owner.email) : null,
    // Person identity
    personId: Number(person?.id) || undefined,
    personHash: person?.hash ? String(person.hash) : null,
    // Person email: cascade (contact_emails array → flat email)
    personEmail: (() => {
      const emails = person?.contact_emails as Array<{ address?: string }> | undefined;
      if (emails?.[0]?.address) return String(emails[0].address);
      if (person?.email) return String(person.email);
      return null;
    })(),
    personName: person?.name ? cleanPersonName(String(person.name)) : null,
    // Person phone: cascade (contact_phones array → flat phone/mobile)
    personPhone: (() => {
      const phones = person?.contact_phones as Array<{ number?: string }> | undefined;
      if (phones?.[0]?.number) return String(phones[0].number);
      if (person?.phone) return String(person.phone);
      if (person?.mobile) return String(person.mobile);
      return null;
    })(),
    personCpf: person?.cpf ? String(person.cpf) : null,
    personJobTitle: person?.job_title ? String(person.job_title) : null,
    personGender: person?.gender ? String(person.gender) : null,
    personLinkedin: person?.linkedin ? String(person.linkedin) : null,
    personFacebook: person?.facebook ? String(person.facebook) : null,
    personObservation: person?.observation ? String(person.observation) : null,
    personBirthDay: person?.birth_day ? String(person.birth_day) : null,
    personWebsite: person?.website ? String(person.website) : null,
    personAddress: person?.address as Record<string, unknown> | undefined,
    personCity: (person?.city as Record<string, unknown>)?.name ? String((person?.city as Record<string, unknown>).name) : null,
    // Person UF: cascade (city.uf → state.abbr → state.initials → state.name)
    personState: (() => {
      const city = person?.city as Record<string, unknown> | undefined;
      if (city?.uf) return String(city.uf);
      const state = person?.state as Record<string, unknown> | undefined;
      return state?.abbr ? String(state.abbr) : (state?.initials ? String(state.initials) : (state?.name ? String(state.name) : null));
    })(),
    // Company identity
    companyId: Number(company?.id) || undefined,
    companyHash: company?.hash ? String(company.hash) : null,
    companyName: company?.name ? String(company.name) : null,
    companyRazaoSocial: company?.company_name ? String(company.company_name) : null,
    companyCnpj: company?.cnpj ? String(company.cnpj) : null,
    companyIe: company?.ie ? String(company.ie) : null,
    // Company segment: cascade (object.name → string)
    companySegment: (() => {
      const seg = company?.segment;
      if (!seg) return null;
      if (typeof seg === "object" && (seg as Record<string, unknown>).name) return String((seg as Record<string, unknown>).name);
      return String(seg);
    })(),
    companyWebsite: company?.website ? String(company.website) : null,
    companyCnae: company?.cnae ? String(company.cnae) : null,
    // Company situation: cascade (company_situation → situation)
    companySituacao: company?.company_situation ? String(company.company_situation) : (company?.situation ? String(company.situation) : null),
    companyFacebook: company?.facebook ? String(company.facebook) : null,
    companyLinkedin: company?.linkedin ? String(company.linkedin) : null,
    companyTouchModel: company?.status_touch ? String(company.status_touch) : null,
    // Company address: merge flat fields + nested object
    companyAddress: (() => {
      const nested = company?.address as Record<string, unknown> | undefined;
      const flat: Record<string, unknown> = {};
      if (company?.address_street) flat.street = String(company.address_street);
      if (company?.address_number) flat.number = String(company.address_number);
      if (company?.address_complement) flat.complement = String(company.address_complement);
      if (company?.address_postal_code) flat.postal_code = String(company.address_postal_code);
      if (company?.district) flat.district = String(company.district);
      const hasFlat = Object.keys(flat).length > 0;
      if (hasFlat) return { ...(nested || {}), ...flat };
      return nested || null;
    })(),
    companyCity: (company?.city as Record<string, unknown>)?.name ? String((company?.city as Record<string, unknown>).name) : null,
    // Company UF: cascade (city.uf → state.abbr → state.name)
    companyState: (() => {
      const city = company?.city as Record<string, unknown> | undefined;
      if (city?.uf) return String(city.uf);
      const state = company?.state as Record<string, unknown> | undefined;
      return state?.abbr ? String(state.abbr) : (state?.name ? String(state.name) : null);
    })(),
    companyCustomFields: company?.custom_fields as unknown[] | undefined,
    // Company phone: cascade (contact_phones → phones)
    companyPhone: (() => {
      const phones = company?.contact_phones as Array<{ number?: string }> | undefined;
      if (phones?.[0]?.number) return String(phones[0].number);
      const oldPhones = company?.phones as Array<{ phone?: string }> | undefined;
      return oldPhones?.[0]?.phone ? String(oldPhones[0].phone) : null;
    })(),
    // Company email: cascade (contact_emails → emails)
    companyEmail: (() => {
      const emails = company?.contact_emails as Array<{ address?: string }> | undefined;
      if (emails?.[0]?.address) return String(emails[0].address);
      const oldEmails = company?.emails as Array<{ email?: string }> | undefined;
      return oldEmails?.[0]?.email ? String(oldEmails[0].email) : null;
    })(),
    // Deal metadata
    dealHash: deal.hash ? String(deal.hash) : null,
    dealDescription: deal.description ? String(deal.description) : null,
    dealObservation: deal.observation ? String(deal.observation) : null,
    dealDeleted: deal.deleted === true,
    dealFreezed: deal.freezed === true,
    dealFrozenAt: deal.frozen_at ? String(deal.frozen_at) : null,
    dealProbability: deal.probability != null ? Number(deal.probability) : null,
    dealLeadTime: deal.lead_time != null ? Number(deal.lead_time) : null,
    dealValueMrr: deal.value_mrr != null ? Number(deal.value_mrr) : null,
    dealLastContact: deal.last_contact ? String(deal.last_contact) : null,
    dealStageChangedAt: deal.stage_changed_at ? String(deal.stage_changed_at) : null,
    dealCreatedAt: deal.created_at ? String(deal.created_at) : null,
    dealClosedAt: deal.closed_at ? String(deal.closed_at) : null,
    dealProbablyClosedAt: deal.probably_closed_at ? String(deal.probably_closed_at) : null,
    dealOriginId: Number((deal.origin as Record<string, unknown>)?.id) || undefined,
    dealOriginName: (deal.origin as Record<string, unknown>)?.name ? String((deal.origin as Record<string, unknown>).name) : null,
    dealOriginSubName: (() => {
      const originSub = (deal.origin as Record<string, unknown>)?.origin;
      if (!originSub) return null;
      if (typeof originSub === "object" && (originSub as Record<string, unknown>).name) return String((originSub as Record<string, unknown>).name);
      return String(originSub);
    })(),
    dealInvolvedUsers: deal.involved_users as unknown[] | undefined,
    dealProposals: deal.proposals as unknown[] | undefined,
    // NEW: Person extras
    personRdstation: person?.rdstation ? String(person.rdstation) : null,
    personManager: person?.manager as Record<string, unknown> | undefined,
    personLgpd: (() => {
      if (!person) return null;
      const basis = person.data_legal_basis_processing;
      const origin = person.data_legal_origin_id;
      const accepted = person.lgpd_declaration_accepted;
      if (!basis && !origin && !accepted) return null;
      return { basis, origin, accepted };
    })(),
    // NEW: Company extras
    companySize: company?.size ? String(company.size) : null,
    companyCountry: company?.country ? String(company.country) : null,
    companyEmailNf: company?.email_nf ? String(company.email_nf) : null,
    companyOpenAt: company?.open_at ? String(company.open_at) : null,
    companyCnaes: company?.cnaes as unknown[] | undefined,
  };
}

function extractWebhookCustomFields(deal: Record<string, unknown>) {
  const cfArray = deal.custom_fields as Array<{ custom_field_id: number; value?: string | number | null }> | undefined;

  if (cfArray && Array.isArray(cfArray) && cfArray.length > 0 && cfArray[0]?.custom_field_id) {
    return {
      produtoInteresse: getCustomFieldValue(cfArray, DEAL_CUSTOM_FIELDS.PRODUTO_INTERESSE),
      temScanner: getCustomFieldValue(cfArray, DEAL_CUSTOM_FIELDS.TEM_SCANNER),
      temImpressora: getCustomFieldValue(cfArray, DEAL_CUSTOM_FIELDS.TEM_IMPRESSORA),
      idCliente: getCustomFieldValue(cfArray, DEAL_CUSTOM_FIELDS.BANCO_DADOS_ID),
      especialidade: getCustomFieldValue(cfArray, DEAL_CUSTOM_FIELDS.ESPECIALIDADE),
      paisOrigem: getCustomFieldValue(cfArray, DEAL_CUSTOM_FIELDS.PAIS_ORIGEM),
    };
  }

  const extractByName = (fieldName: string): string | null => {
    const person = deal.person as Record<string, unknown> | undefined;
    const company = (deal.company || person?.company) as Record<string, unknown> | undefined;
    const customs = (
      person?.customFields || deal.customFields || deal.custom_fields || []
    ) as Array<{ name?: string; label?: string; value?: unknown; raw_value?: unknown }>;
    if (Array.isArray(customs)) {
      const field = customs.find((f) => {
        const name = (f.name || f.label || "").toLowerCase();
        return name.includes(fieldName.toLowerCase());
      });
      if (field) {
        const val = field.value ?? field.raw_value;
        if (val != null) return String(val);
      }
    }
    // PipeRun also exposes person.fields/company.fields with shape
    //   { id, nome, tipo, valor, valores }
    for (const block of [deal, person, company] as Array<Record<string, unknown> | undefined>) {
      const fields = block?.fields as
        | Array<{ nome?: string; name?: string; label?: string; valor?: unknown; value?: unknown }>
        | undefined;
      if (Array.isArray(fields)) {
        const field = fields.find((f) => {
          const name = (f.nome || f.name || f.label || "").toString().toLowerCase();
          return name.includes(fieldName.toLowerCase());
        });
        if (field) {
          const val = field.valor ?? field.value;
          if (val != null && String(val).trim().length > 0) return String(val);
        }
      }
    }
    return null;
  };

  return {
    produtoInteresse: extractByName("produto de interesse"),
    temScanner: extractByName("tem scanner"),
    temImpressora: extractByName("tem impressora"),
    idCliente: extractByName("banco de dados") || extractByName("id banco"),
    especialidade: extractByName("especialidade"),
    paisOrigem: extractByName("pais de origem") || extractByName("país de origem"),
  };
}

// ─── Identity Resolution ───

interface LeadRecord {
  id: string;
  nome: string;
  telefone_normalized: string | null;
  produto_interesse: string | null;
  lead_status: string;
  tags_crm: string[] | null;
  piperun_deals_history: unknown[] | null;
  piperun_id: string | null;
}

async function findLeadByCascade(
  supabase: ReturnType<typeof createClient>,
  dealId: string,
  personHash: string | null,
  personId: number | undefined,
  email: string | null,
  opts?: {
    companyId?: number | undefined;
    companyCnpj?: string | null;
    phoneNormalized?: string | null;
    dealHash?: string | null;
    personName?: string | null;
  },
): Promise<LeadRecord | null> {
  const selectCols = "id, nome, telefone_normalized, produto_interesse, lead_status, tags_crm, piperun_deals_history, piperun_id, tem_scanner, tem_impressora, scanner_marca, impressora_modelo";

  // 1. By piperun_id (current deal)
  const { data: byDeal } = await supabase
    .from("lia_attendances")
    .select(selectCols)
    .eq("piperun_id", dealId)
    .is("merged_into", null)
    .maybeSingle();
  if (byDeal) return byDeal as LeadRecord;

  // 2. By pessoa_hash
  if (personHash) {
    const { data: byHash } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .eq("pessoa_hash", personHash)
      .is("merged_into", null)
      .maybeSingle();
    if (byHash) return byHash as LeadRecord;
  }

  // 3. By pessoa_piperun_id
  if (personId) {
    const { data: byPersonId } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .eq("pessoa_piperun_id", personId)
      .is("merged_into", null)
      .maybeSingle();
    if (byPersonId) return byPersonId as LeadRecord;
  }

  // 4. By email
  if (email) {
    const { data: byEmail } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .eq("email", email.toLowerCase().trim())
      .is("merged_into", null)
      .maybeSingle();
    if (byEmail) return byEmail as LeadRecord;
    // 4b. By astron_email (Astron Academy users sem deal vinculado)
    const { data: byAstron } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .eq("astron_email", email.toLowerCase().trim())
      .is("merged_into", null)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (byAstron) return byAstron as LeadRecord;
    // 4c. By email_secundarios (lead já existe com esse e-mail como secundário)
    const { data: bySecondary } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .contains("email_secundarios", [email.toLowerCase().trim()])
      .is("merged_into", null)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (bySecondary) return bySecondary as LeadRecord;
  }

  // 5. By deal hash (deals never change hash, mesmo se piperun_id mudar)
  if (opts?.dealHash) {
    const { data: byDealHash } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .eq("piperun_hash", opts.dealHash)
      .is("merged_into", null)
      .maybeSingle();
    if (byDealHash) return byDealHash as LeadRecord;
  }

  // 6. By empresa_piperun_id (recupera leads cuja Person veio sem identidade)
  if (opts?.companyId) {
    const { data: byCompany } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .eq("empresa_piperun_id", opts.companyId)
      .is("merged_into", null)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (byCompany) return byCompany as LeadRecord;
  }

  // 7. By empresa_cnpj (normalizado)
  if (opts?.companyCnpj) {
    const cnpjDigits = String(opts.companyCnpj).replace(/\D/g, "");
    if (cnpjDigits.length >= 11) {
      const { data: byCnpj } = await supabase
        .from("lia_attendances")
        .select(selectCols)
        .eq("empresa_cnpj", opts.companyCnpj)
        .is("merged_into", null)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (byCnpj) return byCnpj as LeadRecord;
    }
  }

  // 8. By telefone_normalized
  if (opts?.phoneNormalized) {
    const { data: byPhone } = await supabase
      .from("lia_attendances")
      .select(selectCols)
      .eq("telefone_normalized", opts.phoneNormalized)
      .is("merged_into", null)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (byPhone) return byPhone as LeadRecord;
  }

  // 9. RACE FALLBACK: lead recém-criado pelo lia-assign (< 30 min) que ainda
  // não gravou piperun_id/pessoa_piperun_id quando o webhook chegou.
  // Só casa por nome EXATO e apenas se o lead ainda não tem deal canônico.
  if (opts?.personName) {
    const nameTrim = String(opts.personName).trim();
    if (nameTrim.length >= 5) {
      const since = new Date(Date.now() - 30 * 60_000).toISOString();
      const { data: byRecentName } = await supabase
        .from("lia_attendances")
        .select(selectCols)
        .ilike("nome", nameTrim)
        .is("merged_into", null)
        .is("piperun_id", null)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (byRecentName) {
        console.log(`[piperun-webhook] cascade hit=recent_name_race deal=${dealId} nome="${nameTrim}"`);
        return byRecentName as LeadRecord;
      }
    }
  }

  return null;
}

// ─── Deals History Helper (uses shared builder from piperun-field-map.ts) ───
// DealSnapshot type and upsertDealHistory are now imported from shared module

// ─── Proposals Aggregation ───

function aggregateProposals(proposals: unknown[] | undefined) {
  if (!proposals || !Array.isArray(proposals) || proposals.length === 0) return null;
  let totalValue = 0;
  let totalMrr = 0;
  let lastStatus: number | null = null;

  for (const p of proposals) {
    const prop = p as Record<string, unknown>;
    if (prop.value != null) totalValue += Number(prop.value) || 0;
    if (prop.value_mrr != null) totalMrr += Number(prop.value_mrr) || 0;
    if (prop.status != null) lastStatus = Number(prop.status);
  }

  return { data: proposals, totalValue, totalMrr, lastStatus };
}

// ─── Main Handler ───

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const MANYCHAT_API_KEY = Deno.env.get("MANYCHAT_API_KEY");
    const SELLFLUX_WEBHOOK_CAMPANHAS = Deno.env.get("SELLFLUX_WEBHOOK_CAMPANHAS");

    // ─── Secret Validation ───
    const WEBHOOK_SECRET = Deno.env.get("PIPERUN_WEBHOOK_SECRET");
    if (WEBHOOK_SECRET) {
      const incomingSecret = req.headers.get("X-Webhook-Secret");
      if (incomingSecret !== WEBHOOK_SECRET) {
        console.warn("[piperun-webhook] Invalid or missing X-Webhook-Secret");
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // ─── Resilient Parsing (Passo 2b) ───
    let payload: Record<string, unknown>;
    try {
      const rawText = await req.text();
      if (!rawText || rawText.trim().length === 0) {
        return new Response(JSON.stringify({ ok: true, message: "Webhook ativo — teste vazio recebido." }), {
          status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      payload = JSON.parse(rawText);
    } catch {
      return new Response(JSON.stringify({ ok: true, message: "Payload inválido ignorado." }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    console.log("[piperun-webhook] Payload:", JSON.stringify(payload).slice(0, 500));

    // ─── Deep Parse + Deal extraction (Passo 2c) ───
    let deal = deepParseStringifiedFields((payload.deal || payload) as Record<string, unknown>);
    const dealId = String(deal.id || payload.deal_id || "");
    const rawPayloadForAudit = payload;

    // ─── Handle null/template dealId (Passo 2c) ───
    if (!dealId || dealId === "null" || dealId === "undefined" || dealId.startsWith("{{")) {
      return new Response(JSON.stringify({ ok: true, message: "Teste recebido. Aguardando deal real." }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── Hidratação via GET /deals/{id} para evitar perda de dados em
    //     eventos parciais (stage-change, owner-change vêm sem person/company)
    const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY");
    const hydrationCheck = needsHydration(deal);
    let hydrated = false;
    if (hydrationCheck.needs && PIPERUN_API_KEY) {
      console.log(`[piperun-webhook] Hidratando deal ${dealId} — motivo: ${hydrationCheck.reason}`);
      const h = await hydrateDealPayload(PIPERUN_API_KEY, dealId, deal);
      if (h.hydrated) {
        deal = deepParseStringifiedFields(h.deal);
        hydrated = true;
      } else {
        console.warn(`[piperun-webhook] Hidratação falhou (${h.error}); seguindo com payload original`);
      }
    }

    const lossReason = (deal.lost_reason || deal.loss_reason) as Record<string, unknown> | undefined;
    const tags = deal.tags as Array<{ name?: string }> | undefined;
    const ids = extractIds(deal);
    const customFields = extractWebhookCustomFields(deal);

    // ─── TEST PIPELINE GUARD ───
    // Pipelines de teste no PipeRun (ex: "Tulip-Teste-Nv-Automação", id=83813)
    // não devem disparar criação de lead, notificação de vendedor, nem
    // qualquer side-effect produtivo. Skip com 200 antes de qualquer query.
    const TEST_PIPELINES = new Set<number>([PIPELINES.TULIP_TESTE]);
    if (ids.pipelineId && TEST_PIPELINES.has(ids.pipelineId)) {
      console.log(`[piperun-webhook] Skipping deal=${dealId} — test pipeline ${ids.pipelineId} (${PIPELINE_NAMES[ids.pipelineId] || "unknown"})`);
      try {
        await supabase.from("piperun_webhook_events").insert({
          deal_id: dealId,
          lead_id: null,
          event_action: (deal.action as string) || null,
          stage_id: ids.stageId || null,
          stage_name: ids.stageName,
          pipeline_id: ids.pipelineId,
          owner_id: ids.ownerId || null,
          raw_payload: rawPayloadForAudit,
          hydrated,
          outcome: "skipped_test_pipeline",
          error: null,
        });
      } catch (_) { /* audit best-effort */ }
      return new Response(
        JSON.stringify({ ok: true, skipped: true, reason: "test_pipeline", pipeline_id: ids.pipelineId, deal_id: dealId }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Fallback adicional: GET /deals/{id} muitas vezes NÃO retorna
    // company.contact_emails/contact_phones mesmo com `with[]`. Quando faltar
    // email/telefone do contato e tivermos companyId, buscamos diretamente
    // em /companies/{id}.
    if (
      PIPERUN_API_KEY &&
      ids.companyId &&
      !ids.personEmail &&
      !ids.companyEmail
    ) {
      const contacts = await fetchCompanyContacts(PIPERUN_API_KEY, ids.companyId);
      if (contacts?.contact_emails?.[0]?.address) {
        (ids as Record<string, unknown>).companyEmail = String(contacts.contact_emails[0].address);
      }
      if (contacts?.contact_phones?.[0]?.number && !ids.companyPhone) {
        (ids as Record<string, unknown>).companyPhone = String(contacts.contact_phones[0].number);
      }
      console.log(`[piperun-webhook] company-contacts fallback deal=${dealId} companyId=${ids.companyId} email=${ids.companyEmail || "null"} phone=${ids.companyPhone || "null"}`);
    }

    const resolvedStatus = ids.stageId ? (STAGE_TO_ETAPA[ids.stageId] || "sem_contato") : "sem_contato";

    // ─── Identity Resolution (cascading search expandido) ───
    // Fallback: quando a Pessoa do PipeRun não tem email/telefone, usa os
    // contatos cadastrados na Empresa (comum em deals CS Onboarding criados
    // direto a partir da company). Sem isso o auto-create aborta com
    // `deal_without_email_after_hydration`.
    const personEmailRaw = ids.personEmail || ((deal.person as Record<string, unknown>)?.email ? String((deal.person as Record<string, unknown>).email) : null);
    const emailSan = sanitizeEmailField(personEmailRaw || ids.companyEmail || null);
    const personEmail = emailSan.primary;
    const emailExtras = emailSan.extras;
    const emailInvalidRaw = emailSan.invalidRaw;
    if (emailInvalidRaw) {
      console.warn(`[piperun-webhook] email inválido preservado (deal=${dealId}): "${emailInvalidRaw}"`);
    }
    if (emailExtras.length > 0) {
      console.log(`[piperun-webhook] ${emailExtras.length} e-mail(s) secundário(s) preservado(s) (deal=${dealId})`);
    }
    const personPhoneEffective = ids.personPhone || ids.companyPhone || null;
    const identitySource = personEmailRaw ? "person" : (ids.companyEmail ? "company_fallback" : "none");
    const phoneNormalizedForCascade = normalizeBrazilianPhone(personPhoneEffective);
    const currentLead = await findLeadByCascade(
      supabase, dealId, ids.personHash, ids.personId, personEmail,
      {
        companyId: ids.companyId,
        companyCnpj: ids.companyCnpj,
        phoneNormalized: phoneNormalizedForCascade,
        dealHash: ids.dealHash,
        personName: ids.personName || (deal.title ? String(deal.title).split(" - ")[0] : null),
      },
    );

    // ─── Audit trail: registra TODO evento recebido (sucesso ou skip) ───
    const auditEvent = async (outcome: string, leadIdForAudit: string | null, errMsg?: string) => {
      try {
        await supabase.from("piperun_webhook_events").insert({
          deal_id: dealId,
          lead_id: leadIdForAudit,
          event_action: (deal.action as string) || null,
          stage_id: ids.stageId || null,
          stage_name: ids.stageName,
          pipeline_id: ids.pipelineId || null,
          owner_id: ids.ownerId || null,
          raw_payload: rawPayloadForAudit,
          hydrated,
          outcome,
          error: errMsg || null,
        });
      } catch (e) {
        console.warn("[piperun-webhook] audit insert failed:", e);
      }
    };

    let leadId: string;
    let leadNome: string;
    let leadTelefone: string | null;
    let leadProduto: string | null;
    let leadStatus: string;
    let currentTagsCrm: string[] | null;
    let currentDealsHistory: unknown[] | null;
    let isNewLead = false;

    if (!currentLead) {
      // AUTO-CREATE
      isNewLead = true;
      const personName = ids.personName || (deal.title ? String(deal.title).split(" - ")[0] : "Lead PipeRun");

      if (!personEmail) {
        console.warn(`[piperun-webhook] Deal sem email (person nem company) após hidratação (deal=${dealId}, hydrated=${hydrated}) — devolvendo 200 skipped`);
        await auditEvent("skipped_no_email", null, "deal_without_email_after_hydration");
        return new Response(
          JSON.stringify({ ok: true, skipped: true, reason: "no_email_after_hydration", deal_id: dealId }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const phoneNormalized: string | null = normalizeBrazilianPhone(personPhoneEffective);
      if (identitySource === "company_fallback") {
        console.log(`[piperun-webhook] identity_source=company_fallback deal=${dealId} email=${personEmail} phone=${personPhoneEffective}`);
      }

      // ── Identity guard: nunca cria lead sem nome+email+telefone reais ──
      const identity = validateLeadIdentity({
        nome: personName,
        email: personEmail,
        phoneNormalized,
        rawPhone: personPhoneEffective,
      });
      if (!identity.ok) {
        await logRejectedLead(supabase, {
          functionName: "smart-ops-piperun-webhook",
          source: "piperun_webhook",
          check: identity,
          email: personEmail,
          raw: { dealId, personName, personPhone: personPhoneEffective, identitySource },
        });
        console.log(
          `[piperun-webhook] Lead criação BLOQUEADA (deal ${dealId}) — identity incompleta: ${identity.missing.join(",")}`,
        );
        return new Response(
          JSON.stringify({
            success: true,
            skipped: true,
            reason: "missing_identity",
            missing: identity.missing,
          }),
          { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const { tags: initialTags } = computeTagsFromStage(resolvedStatus, [JOURNEY_TAGS.J01_CONSCIENCIA]);

      const initialDealSnapshot = buildRichDealSnapshot(
        deal as unknown as import("../_shared/piperun-field-map.ts").PipeRunDealData,
        {
          dealId,
          product: customFields.produtoInteresse || null,
          ownerName: ids.ownerName || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.name : null) || null,
          ownerEmail: ids.ownerEmail || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.email : null) || null,
        },
      );

      const newLeadData: Record<string, unknown> = {
        nome: personName,
        email: personEmail.toLowerCase().trim(),
        ...(emailExtras.length > 0 ? { email_secundarios: emailExtras } : {}),
        telefone_raw: personPhoneEffective,
        telefone_normalized: phoneNormalized,
        piperun_id: dealId,
        piperun_link: `https://app.pipe.run/#/deals/${dealId}`,
        source: "piperun_webhook",
        entrada_sistema: ids.dealCreatedAt || new Date().toISOString(),
        data_primeiro_contato: ids.dealCreatedAt || new Date().toISOString(),
        created_at: ids.dealCreatedAt || new Date().toISOString(),
        lead_status: resolvedStatus,
        produto_interesse: customFields.produtoInteresse || null,
        // Cargo/QSA só vira área de atuação se casar com a taxonomia canônica.
        area_atuacao: normalizeAreaAtuacao(ids.personJobTitle || undefined),
        proprietario_lead_crm: (() => {
          const cand = ids.ownerName || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.name : null) || null;
          // Guard: never persist a purely numeric owner name (PipeRun user ID leak)
          return cand && !/^\d+$/.test(String(cand).trim()) ? cand : null;
        })(),
        status_atual_lead_crm: ids.stageName || null,
        funil_entrada_crm: ids.pipelineName || (ids.pipelineId ? PIPELINE_NAMES[ids.pipelineId] : null) || null,
        cidade: ids.personCity || null,
        uf: ids.personState || null,
        tags_crm: initialTags,
        // Identity keys
        pessoa_hash: ids.personHash,
        pessoa_piperun_id: ids.personId || null,
        empresa_hash: ids.companyHash,
        empresa_piperun_id: ids.companyId || null,
        piperun_deals_history: [initialDealSnapshot],
        // Person fields
        pessoa_cpf: ids.personCpf,
        pessoa_cargo: ids.personJobTitle,
        pessoa_genero: ids.personGender,
        pessoa_linkedin: ids.personLinkedin,
        pessoa_facebook: ids.personFacebook,
        pessoa_observation: ids.personObservation,
        pessoa_website: ids.personWebsite,
        pessoa_nascimento: ids.personBirthDay || null,
        pessoa_endereco: ids.personAddress || null,
        // Company fields
        empresa_nome: ids.companyName,
        empresa_razao_social: ids.companyRazaoSocial,
        empresa_cnpj: ids.companyCnpj,
        empresa_ie: ids.companyIe,
        empresa_cnae: ids.companyCnae,
        empresa_website: ids.companyWebsite,
        empresa_situacao: ids.companySituacao,
        empresa_facebook: ids.companyFacebook,
        empresa_linkedin: ids.companyLinkedin,
        empresa_touch_model: ids.companyTouchModel,
        empresa_cidade: ids.companyCity,
        empresa_uf: ids.companyState,
        empresa_endereco: ids.companyAddress || null,
        empresa_segmento: ids.companySegment,
        empresa_custom_fields: ids.companyCustomFields || [],
        // Deal metadata
        piperun_pipeline_id: ids.pipelineId || null,
        piperun_pipeline_name: ids.pipelineName,
        piperun_stage_id: ids.stageId || null,
        piperun_stage_name: ids.stageName,
        piperun_origin_id: ids.dealOriginId || null,
        piperun_origin_name: ids.dealOriginName,
        piperun_origin_sub_name: ids.dealOriginSubName,
        piperun_owner_id: ids.ownerId || null,
        piperun_deleted: ids.dealDeleted,
        piperun_frozen: ids.dealFreezed,
        piperun_frozen_at: ids.dealFrozenAt,
        piperun_probability: ids.dealProbability,
        piperun_lead_time: ids.dealLeadTime,
        piperun_value_mrr: ids.dealValueMrr,
        piperun_last_contact_at: ids.dealLastContact,
        piperun_stage_changed_at: ids.dealStageChangedAt,
        piperun_created_at: ids.dealCreatedAt,
        piperun_closed_at: ids.dealClosedAt,
        piperun_probably_closed_at: ids.dealProbablyClosedAt,
        piperun_custom_fields: deal.custom_fields || [],
        piperun_tags_raw: tags || null,
        piperun_involved_users: ids.dealInvolvedUsers || null,
        // ─── NEW: 4 campos bugados corrigidos (Passo 3b) ───
        piperun_hash: ids.dealHash,
        piperun_description: ids.dealDescription,
        piperun_observation: ids.dealObservation,
        piperun_title: deal.title ? String(deal.title) : null,
        // ─── NEW: Campos JSONB e metadados (Passo 3c) ───
        piperun_updated_at: deal.updated_at ? String(deal.updated_at) : null,
        piperun_activities: deal.activities || null,
        piperun_files: deal.files || null,
        piperun_forms: deal.forms || null,
        piperun_action: deal.action || null,
        piperun_deal_order: deal.order != null ? Number(deal.order) : null,
        piperun_deal_city: (deal.city as Record<string, unknown>)?.name ? String((deal.city as Record<string, unknown>).name) : null,
        pessoa_rdstation: ids.personRdstation,
        pessoa_manager: ids.personManager || null,
        pessoa_lgpd: ids.personLgpd || null,
        empresa_porte: ids.companySize,
        empresa_pais: ids.companyCountry,
        empresa_email_nf: ids.companyEmailNf,
        empresa_data_abertura: ids.companyOpenAt,
        empresa_cnaes: ids.companyCnaes || null,
        empresa_telefone: ids.companyPhone,
        empresa_email: ids.companyEmail,
        piperun_raw_payload: deal,
      };

      // Deal status
      const dealStatus = deal.status;
      if (dealStatus !== undefined) {
        const norm = normalizePipeRunDealStatus(dealStatus);
        const numStatus = norm === "won" ? 1 : norm === "lost" ? 2 : 0;
        newLeadData.status_oportunidade = DEAL_STATUS_MAP[numStatus] || "aberta";
        newLeadData.piperun_status = numStatus;
      }
      if (deal.value != null) newLeadData.valor_oportunidade = Number(deal.value) || null;

      // Proposals
      const proposalAgg = aggregateProposals(ids.dealProposals);
      if (proposalAgg) {
        newLeadData.proposals_data = proposalAgg.data;
        newLeadData.proposals_total_value = proposalAgg.totalValue;
        newLeadData.proposals_total_mrr = proposalAgg.totalMrr;
        if (proposalAgg.lastStatus != null) newLeadData.proposals_last_status = proposalAgg.lastStatus;
      }

      // Stratify proposal items for searchability
      if (ids.dealProposals?.length) {
        const itemTexts: string[] = [];
        for (const p of ids.dealProposals) {
          const items = (p as Record<string, unknown>).items as Array<Record<string, unknown>> | undefined;
          if (items) {
            for (const item of items) {
              const name = item.name || item.description || "";
              const qty = item.quantity || 1;
              if (name) itemTexts.push(`[${qty}] ${name}`);
            }
          }
        }
        if (itemTexts.length) {
          const rawText = itemTexts.join(", ");
          newLeadData.itens_proposta_crm = rawText;
          const parsed = parseProposalItems(rawText);
          newLeadData.itens_proposta_parsed = parsed.parsed;
        }
      }

      const { data: newLead, error: insertError } = await supabase
        .from("lia_attendances")
        .upsert(newLeadData, { onConflict: "email" })
        .select("id, nome, telefone_normalized, produto_interesse, lead_status, tags_crm, piperun_deals_history")
        .single();

      if (insertError || !newLead) {
        console.error("[piperun-webhook] Erro ao criar lead:", insertError);
        await auditEvent("error_insert", null, insertError?.message || "insert_failed");
        return new Response(JSON.stringify({ error: insertError?.message || "Erro ao criar lead" }), {
          status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      console.log("[piperun-webhook] Lead CRIADO:", newLead.id, "| deal:", dealId);
      leadId = newLead.id;
      leadNome = newLead.nome;
      leadTelefone = newLead.telefone_normalized;
      leadProduto = newLead.produto_interesse;
      leadStatus = newLead.lead_status;
      currentTagsCrm = newLead.tags_crm;
      currentDealsHistory = newLead.piperun_deals_history;
    } else {
      leadId = currentLead.id;
      leadNome = currentLead.nome;
      leadTelefone = currentLead.telefone_normalized;
      leadProduto = currentLead.produto_interesse;
      leadStatus = currentLead.lead_status;
      currentTagsCrm = currentLead.tags_crm;
      currentDealsHistory = currentLead.piperun_deals_history;
    }

    // Gate 2.2.3 — canonical shadow probe (log only, no control-flow change).
    if (leadId) {
      const { assertCanonicalLead } = await import("../_shared/assert-canonical-lead.ts");
      await assertCanonicalLead(supabase, leadId, {
        source: "smart-ops-piperun-webhook",
        op: "entry:after_lead_resolve",
        extra: { deal_id: dealId ?? null },
      });
    }

    // ─── Build update payload ───
    const updateData: Record<string, unknown> = {};

    // ── GOLDEN RULE GUARD (deal canônico protegido) ──
    // Se o lead já tem um `piperun_id` apontando para um deal ABERTO em
    // pipeline protegido (VENDAS/CS) e o webhook está chegando para um deal
    // DIFERENTE (tipicamente uma duplicata criada por automação externa do
    // PipeRun em "Sem contato"), NÃO sobrescrever o snapshot CRM do lead.
    // Apenas persistimos o snapshot do deal novo dentro de
    // `piperun_deals_history` e auditamos o evento.
    const PROTECTED_PIPELINES = new Set<number>([
      PIPELINES.VENDAS,
      PIPELINES.CS_ONBOARDING,
      PIPELINES.GANHOS_ALEATORIOS_CS,
    ]);
    const canonicalPid = String(currentLead?.piperun_id ?? "").trim();
    let preserveCanonical = false;
    if (!isNewLead && canonicalPid && canonicalPid !== dealId) {
      const histArr = Array.isArray(currentDealsHistory) ? currentDealsHistory : [];
      const canonical = histArr.find(
        (d: any) => String(d?.deal_id ?? "") === canonicalPid,
      ) as Record<string, unknown> | undefined;
      const canonicalOpen = canonical
        ? String((canonical as any).status ?? "").toLowerCase() === "aberta"
        : false;
      const canonicalProtected = canonical
        ? PROTECTED_PIPELINES.has(Number((canonical as any).pipeline_id))
        : false;
      if (canonicalOpen && canonicalProtected) {
        preserveCanonical = true;
        console.log(
          `[piperun-webhook] DUPLICATE_DEAL_QUARANTINE: incoming deal ${dealId} ignored — canonical ${canonicalPid} ainda aberto em pipeline protegido`,
        );
        try {
          await supabase.from("system_health_logs").insert({
            function_name: "smart-ops-piperun-webhook",
            severity: "warning",
            error_type: "duplicate_deal_external_auto",
            lead_email: personEmail,
            details: {
              lead_id: leadId,
              canonical_deal_id: canonicalPid,
              incoming_deal_id: dealId,
              incoming_pipeline_id: ids.pipelineId,
              incoming_stage_id: ids.stageId,
              incoming_owner_id: ids.ownerId,
              event_action: deal.action ?? null,
            },
          });
        } catch {}
        try {
          await supabase.from("lead_activity_log").insert({
            lead_id: leadId,
            event_type: "duplicate_deal_quarantined",
            entity_type: "deal",
            entity_id: String(dealId),
            entity_name: ids.pipelineName || ids.stageName || null,
            event_data: {
              canonical_deal_id: canonicalPid,
              incoming_deal_id: String(dealId),
              incoming_pipeline_id: ids.pipelineId,
              incoming_stage_id: ids.stageId,
              incoming_owner_name: ids.ownerName,
              reason: "canonical_open_in_protected_pipeline",
            },
            source_channel: "crm",
            event_timestamp: new Date().toISOString(),
          });
        } catch {}
      }
    }

    // Um contato novo da mesma empresa não tem canonicalPid próprio, então a
    // guarda acima não enxerga o atendimento já aberto de outro contato. O
    // PipeRun já criou esse deal; aqui apenas auditamos, sem mudar owner, etapa,
    // status ou o vínculo histórico recebido.
    if (leadId && ids.companyId && Number(ids.pipelineId) === PIPELINES.VENDAS && Number(deal.status) === 0) {
      const organization = await loadOrganizationOpenVendasDeal(supabase, {
        companyId: ids.companyId,
        excludeLeadId: leadId,
        excludeDealId: dealId,
      });
      if (!organization.fetched_ok) {
        console.warn(`[piperun-webhook] Organization Golden Rule: falha na consulta company=${ids.companyId}, deal=${dealId}`);
      } else if (organization.deal) {
        const preserved = organization.deal;
        const dedupeHash = `golden-rule:organization:${dealId}:${preserved.piperun_deal_id}`;
        try {
          const { data: existing } = await supabase
            .from("lead_activity_log")
            .select("id")
            .eq("dedupe_hash", dedupeHash)
            .maybeSingle();
          if (!existing) {
            await supabase.from("lead_activity_log").insert({
              lead_id: leadId,
              event_type: "golden_rule_organization_duplicate",
              entity_type: "deal",
              entity_id: String(dealId),
              entity_name: "Negócio paralelo detectado na mesma organização",
              event_data: {
                reason: "organization_open_vendas_deal_exists",
                canonical_deal_id: String(preserved.piperun_deal_id),
                canonical_owner_id: preserved.owner_id,
                canonical_owner_name: preserved.owner_name,
                incoming_deal_id: String(dealId),
                incoming_owner_id: ids.ownerId ?? null,
                incoming_owner_name: ids.ownerName ?? null,
                company_id: ids.companyId,
              },
              source_channel: "crm",
              event_timestamp: ids.dealCreatedAt ?? new Date().toISOString(),
              dedupe_hash: dedupeHash,
            });
            await supabase.from("system_health_logs").insert({
              function_name: "smart-ops-piperun-webhook",
              severity: "warning",
              error_type: "golden_rule_organization_duplicate",
              lead_id: leadId,
              lead_email: personEmail,
              details: {
                company_id: ids.companyId,
                canonical_deal_id: String(preserved.piperun_deal_id),
                incoming_deal_id: String(dealId),
                incoming_owner_id: ids.ownerId ?? null,
              },
            });
          }
        } catch (e) {
          console.warn("[piperun-webhook] Organization Golden Rule audit failed:", e);
        }
      }
    }

    // Promove o deal recebido para canônico apenas quando NÃO estamos
    // preservando um deal protegido pré-existente.
    if (!preserveCanonical) {
      // ── Guarda de unicidade: `lia_attendances.piperun_id` é UNIQUE. Se outro
      // lead já detém este deal_id, promover aqui explodiria com 23505 e
      // abortaria TODO o update (perda silenciosa do evento). Nesse caso
      // mantemos o piperun_id atual e apenas registramos o conflito.
      const { data: pidHolder } = await supabase
        .from("lia_attendances")
        .select("id")
        .eq("piperun_id", dealId)
        .is("merged_into", null)
        .maybeSingle();
      const holderId = (pidHolder as { id?: string } | null)?.id ?? null;
      if (holderId && holderId !== leadId) {
        console.warn(
          `[piperun-webhook] PIPERUN_ID_CONFLICT deal=${dealId} já pertence ao lead ${holderId}; mantendo piperun_id do lead ${leadId}`,
        );
        try {
          await supabase.from("system_health_logs").insert({
            function_name: "smart-ops-piperun-webhook",
            severity: "warning",
            error_type: "piperun_id_conflict",
            lead_email: personEmail,
            details: { deal_id: dealId, holder_lead_id: holderId, matched_lead_id: leadId },
          });
        } catch {}
      } else {
        updateData.piperun_id = dealId;
        updateData.piperun_link = `https://app.pipe.run/#/deals/${dealId}`;
      }
    }

    // Update nome from PipeRun (source of truth) — but only if it's a valid name
    if (ids.personName && cleanPersonName(ids.personName)) updateData.nome = cleanPersonName(ids.personName)!;
    if (ids.personPhone) {
      updateData.telefone_raw = ids.personPhone;
      const norm = normalizeBrazilianPhone(ids.personPhone);
      if (norm) updateData.telefone_normalized = norm;
    }

    // Identity keys (always persist, never overwrite with null)
    if (ids.personHash) updateData.pessoa_hash = ids.personHash;
    if (ids.personId) updateData.pessoa_piperun_id = ids.personId;
    if (ids.companyHash) updateData.empresa_hash = ids.companyHash;
    if (ids.companyId) updateData.empresa_piperun_id = ids.companyId;

    // Owner — only overwrite when the webhook fires for the lead's PRIMARY deal
    // (lead.piperun_id === dealId). Sibling deals keep their owner only inside
    // piperun_deals_history; without this guard the lead.proprietario_lead_crm
    // flaps every time a cron touches a non-primary deal with a different owner.
    // Also reject purely numeric owner names (PipeRun user-ID leaks like "102594").
    {
      const isPrimaryDeal = String(currentLead?.piperun_id ?? "") === String(dealId);
      const candidateOwner = ids.ownerName ?? (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.name : null);
      if (
        isPrimaryDeal &&
        candidateOwner &&
        !/^\d+$/.test(String(candidateOwner).trim())
      ) {
        updateData.proprietario_lead_crm = candidateOwner;
      }
    }
    if (ids.stageName) updateData.status_atual_lead_crm = ids.stageName;
    if (ids.pipelineName) updateData.funil_entrada_crm = ids.pipelineName;
    else if (ids.pipelineId && PIPELINE_NAMES[ids.pipelineId]) updateData.funil_entrada_crm = PIPELINE_NAMES[ids.pipelineId];

    // Deal metadata
    if (ids.pipelineId) updateData.piperun_pipeline_id = ids.pipelineId;
    if (ids.pipelineName) updateData.piperun_pipeline_name = ids.pipelineName;
    if (ids.stageId) updateData.piperun_stage_id = ids.stageId;
    if (ids.stageName) updateData.piperun_stage_name = ids.stageName;
    if (ids.dealOriginId) updateData.piperun_origin_id = ids.dealOriginId;
    if (ids.dealOriginName) updateData.piperun_origin_name = ids.dealOriginName;
    if (ids.dealOriginSubName) updateData.piperun_origin_sub_name = ids.dealOriginSubName;
    if (ids.ownerId) updateData.piperun_owner_id = ids.ownerId;
    updateData.piperun_deleted = ids.dealDeleted;
    updateData.piperun_frozen = ids.dealFreezed;
    if (ids.dealFrozenAt) updateData.piperun_frozen_at = ids.dealFrozenAt;
    if (ids.dealProbability != null) updateData.piperun_probability = ids.dealProbability;
    if (ids.dealLeadTime != null) updateData.piperun_lead_time = ids.dealLeadTime;
    if (ids.dealValueMrr != null) updateData.piperun_value_mrr = ids.dealValueMrr;
    if (ids.dealLastContact) updateData.piperun_last_contact_at = ids.dealLastContact;
    if (ids.dealStageChangedAt) updateData.piperun_stage_changed_at = ids.dealStageChangedAt;
    if (ids.dealCreatedAt) {
      updateData.piperun_created_at = ids.dealCreatedAt;
      updateData.data_primeiro_contato = ids.dealCreatedAt;
      updateData.entrada_sistema = ids.dealCreatedAt;
      updateData.created_at = ids.dealCreatedAt;
    }
    if (ids.dealClosedAt) updateData.piperun_closed_at = ids.dealClosedAt;
    if (ids.dealProbablyClosedAt) updateData.piperun_probably_closed_at = ids.dealProbablyClosedAt;
    // JSONB no-overwrite-with-empty: só grava se chegou array com itens.
    if (Array.isArray(deal.custom_fields) && (deal.custom_fields as unknown[]).length > 0) {
      updateData.piperun_custom_fields = deal.custom_fields;
    }
    if (Array.isArray(ids.dealInvolvedUsers) && ids.dealInvolvedUsers.length > 0) {
      updateData.piperun_involved_users = ids.dealInvolvedUsers;
    }

    // ─── NEW: 4 campos bugados corrigidos (Passo 3b) ───
    if (ids.dealHash) updateData.piperun_hash = ids.dealHash;
    if (ids.dealDescription) updateData.piperun_description = ids.dealDescription;
    if (ids.dealObservation) updateData.piperun_observation = ids.dealObservation;
    if (deal.title) updateData.piperun_title = String(deal.title);

    // ─── NEW: Campos JSONB e metadados (Passo 3c) ───
    // Deal-level extras
    if (deal.updated_at) updateData.piperun_updated_at = String(deal.updated_at);
    if (Array.isArray(deal.activities) && (deal.activities as unknown[]).length > 0) {
      updateData.piperun_activities = deal.activities;
    }
    if (Array.isArray(deal.files) && (deal.files as unknown[]).length > 0) {
      updateData.piperun_files = deal.files;
    }
    if (Array.isArray(deal.forms) && (deal.forms as unknown[]).length > 0) {
      updateData.piperun_forms = deal.forms;
    }
    if (deal.action) updateData.piperun_action = deal.action;
    if (deal.order != null) updateData.piperun_deal_order = Number(deal.order);
    const dealCity = deal.city as Record<string, unknown> | undefined;
    if (dealCity?.name) updateData.piperun_deal_city = String(dealCity.name);
    // Person extras
    if (ids.personRdstation) updateData.pessoa_rdstation = ids.personRdstation;
    if (ids.personManager) updateData.pessoa_manager = ids.personManager;
    if (ids.personLgpd) updateData.pessoa_lgpd = ids.personLgpd;
    // Company extras
    if (ids.companySize) updateData.empresa_porte = ids.companySize;
    if (ids.companyCountry) updateData.empresa_pais = ids.companyCountry;
    if (ids.companyEmailNf) updateData.empresa_email_nf = ids.companyEmailNf;
    if (ids.companyOpenAt) updateData.empresa_data_abertura = ids.companyOpenAt;
    if (ids.companyCnaes) updateData.empresa_cnaes = ids.companyCnaes;
    if (ids.companyPhone) updateData.empresa_telefone = ids.companyPhone;
    if (ids.companyEmail) updateData.empresa_email = ids.companyEmail;
    // Raw payload (auditoria)
    updateData.piperun_raw_payload = deal;
    // E-mails: nunca perder dados — secundários e valor bruto inválido
    // ficam preservados em colunas dedicadas.
    if (emailExtras.length > 0) updateData.email_secundarios = emailExtras;
    if (emailInvalidRaw) updateData.email_invalido_raw = emailInvalidRaw;

    // Deal status
    const dealStatus = deal.status;
    if (dealStatus !== undefined) {
      const norm = normalizePipeRunDealStatus(dealStatus);
      const numStatus = norm === "won" ? 1 : norm === "lost" ? 2 : 0;
      updateData.status_oportunidade = DEAL_STATUS_MAP[numStatus] || "aberta";
      updateData.piperun_status = numStatus;
    }
    if (deal.value != null) updateData.valor_oportunidade = Number(deal.value) || null;
    if (deal.temperature) updateData.temperatura_lead = String(deal.temperature);
    if (lossReason?.name) updateData.motivo_perda = String(lossReason.name);
    if (lossReason?.description) updateData.comentario_perda = String(lossReason.description);
    else if (lossReason?.comment) updateData.comentario_perda = String(lossReason.comment);
    if (deal.lead_timing != null) updateData.lead_timing_dias = Number(deal.lead_timing) || null;
    if (deal.closed_at) updateData.data_fechamento_crm = String(deal.closed_at);

    // Person fields (smart merge: only set if value exists)
    if (ids.personCity) updateData.cidade = ids.personCity;
    if (ids.personState) updateData.uf = ids.personState;
    if (ids.personCpf) updateData.pessoa_cpf = ids.personCpf;
    if (ids.personJobTitle) {
      updateData.pessoa_cargo = ids.personJobTitle;
      const areaCanon = normalizeAreaAtuacao(ids.personJobTitle);
      if (areaCanon) updateData.area_atuacao = areaCanon;
    }
    if (ids.personGender) updateData.pessoa_genero = ids.personGender;
    if (ids.personLinkedin) updateData.pessoa_linkedin = ids.personLinkedin;
    if (ids.personFacebook) updateData.pessoa_facebook = ids.personFacebook;
    if (ids.personObservation) updateData.pessoa_observation = ids.personObservation;
    if (ids.personWebsite) updateData.pessoa_website = ids.personWebsite;
    if (ids.personBirthDay) updateData.pessoa_nascimento = ids.personBirthDay;
    if (ids.personAddress) updateData.pessoa_endereco = ids.personAddress;

    // Company fields
    if (ids.companyName) updateData.empresa_nome = ids.companyName;
    if (ids.companyRazaoSocial) updateData.empresa_razao_social = ids.companyRazaoSocial;
    if (ids.companyCnpj) updateData.empresa_cnpj = ids.companyCnpj;
    if (ids.companyIe) updateData.empresa_ie = ids.companyIe;
    if (ids.companyCnae) updateData.empresa_cnae = ids.companyCnae;
    if (ids.companyWebsite) updateData.empresa_website = ids.companyWebsite;
    if (ids.companySituacao) updateData.empresa_situacao = ids.companySituacao;
    if (ids.companyFacebook) updateData.empresa_facebook = ids.companyFacebook;
    if (ids.companyLinkedin) updateData.empresa_linkedin = ids.companyLinkedin;
    if (ids.companyTouchModel) updateData.empresa_touch_model = ids.companyTouchModel;
    if (ids.companyCity) updateData.empresa_cidade = ids.companyCity;
    if (ids.companyState) updateData.empresa_uf = ids.companyState;
    if (ids.companyAddress) updateData.empresa_endereco = ids.companyAddress;
    if (Array.isArray(ids.companyCustomFields) && ids.companyCustomFields.length > 0) {
      updateData.empresa_custom_fields = ids.companyCustomFields;
    }
    if (ids.companySegment) updateData.empresa_segmento = ids.companySegment;

    // Custom fields from shared mapping
    if (customFields.produtoInteresse) updateData.produto_interesse = customFields.produtoInteresse;
    Object.assign(updateData, equipmentAnswerFields("tem_scanner", customFields.temScanner, currentLead));
    Object.assign(updateData, equipmentAnswerFields("tem_impressora", customFields.temImpressora, currentLead));
    if (customFields.idCliente) updateData.id_cliente_smart = customFields.idCliente;
    if (customFields.especialidade) updateData.especialidade = customFields.especialidade;
    if (customFields.paisOrigem) updateData.pais_origem = customFields.paisOrigem;

    // Proposals aggregation
    const proposalAgg = aggregateProposals(ids.dealProposals);
    if (proposalAgg) {
      updateData.proposals_data = proposalAgg.data;
      updateData.proposals_total_value = proposalAgg.totalValue;
      updateData.proposals_total_mrr = proposalAgg.totalMrr;
      if (proposalAgg.lastStatus != null) updateData.proposals_last_status = proposalAgg.lastStatus;
    }

    // Stratify proposal items for searchability
    if (ids.dealProposals?.length) {
      const itemTexts: string[] = [];
      for (const p of ids.dealProposals) {
        const items = (p as Record<string, unknown>).items as Array<Record<string, unknown>> | undefined;
        if (items) {
          for (const item of items) {
            const name = item.name || item.description || "";
            const qty = item.quantity || 1;
            if (name) itemTexts.push(`[${qty}] ${name}`);
          }
        }
      }
      if (itemTexts.length) {
        const rawText = itemTexts.join(", ");
        updateData.itens_proposta_crm = rawText;
        const parsed = parseProposalItems(rawText);
        updateData.itens_proposta_parsed = parsed.parsed;
      }
    }

    // ─── Deals History (upsert current deal snapshot) ───
    const currentDealStatus = (() => {
      if (dealStatus === undefined) return "aberta";
      const norm = normalizePipeRunDealStatus(dealStatus);
      if (norm === "won") return "ganha";
      if (norm === "lost") return "perdida";
      if (norm === "open") return "aberta";
      // Valor desconhecido: preserva o original como string para auditoria
      return typeof dealStatus === "number" ? "aberta" : String(dealStatus);
    })();

    let dealSnapshot = buildRichDealSnapshot(
      deal as unknown as import("../_shared/piperun-field-map.ts").PipeRunDealData,
      {
        dealId,
        product: customFields.produtoInteresse || leadProduto || null,
        ownerName: ids.ownerName || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.name : null) || null,
        ownerEmail: ids.ownerEmail || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.email : null) || null,
      },
    );

    // ─── Re-fetch proposals if webhook payload was missing them ───
    if (dealSnapshot.proposals.length === 0 && (dealSnapshot.value ?? 0) > 0) {
      const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY");
      if (PIPERUN_API_KEY) {
        try {
          const { piperunGet } = await import("../_shared/piperun-field-map.ts");
          const enriched = await piperunGet(PIPERUN_API_KEY, `deals/${dealId}`, {}, {
            "with[]": ["proposals", "proposals.items"],
          });
          if (enriched.success && enriched.data) {
            const enrichedDeal = (enriched.data as Record<string, unknown>).data as Record<string, unknown> | undefined;
            if (enrichedDeal && Array.isArray(enrichedDeal.proposals) && enrichedDeal.proposals.length > 0) {
              // Merge proposals into the original deal object and rebuild
              const mergedDeal = { ...deal, proposals: enrichedDeal.proposals };
              dealSnapshot = buildRichDealSnapshot(
                mergedDeal as unknown as import("../_shared/piperun-field-map.ts").PipeRunDealData,
                {
                  dealId,
                  product: customFields.produtoInteresse || leadProduto || null,
                  ownerName: ids.ownerName || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.name : null) || null,
                  ownerEmail: ids.ownerEmail || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.email : null) || null,
                },
              );
              console.log(`[piperun-webhook] Enriched deal ${dealId} with ${dealSnapshot.proposals.length} proposals`);
            }
          }
        } catch (e) {
          console.warn(`[piperun-webhook] Failed to enrich proposals for deal ${dealId}:`, e);
        }
      }
    }

    updateData.piperun_deals_history = upsertDealHistory(currentDealsHistory, dealSnapshot);

    // ─── Primary deal snapshot (overrides row-level CRM fields with the
    // currently-relevant deal: open > newest closed > newest created). ───
    try {
      const { applyPrimarySnapshotProtected } = await import("../_shared/piperun-primary-deal.ts");
      // Preserva o deal canônico atual quando ele ainda está aberto em
      // pipeline protegido (VENDAS/CS) — bloqueia o "open mais recente vence"
      // que permitia que duplicatas externas roubassem o snapshot CRM.
      applyPrimarySnapshotProtected(
        updateData,
        updateData.piperun_deals_history as unknown[] | null,
        canonicalPid || null,
      );
    } catch (e) {
      console.warn("[piperun-webhook] applyPrimarySnapshot failed:", e);
    }

    // ── Quarentena: se estamos preservando o canônico protegido, remover
    // QUALQUER campo do snapshot CRM que tenha sido escrito acima por
    // outros trechos (TAGs, journey, won/lost). O history continua sendo
    // atualizado com o snapshot do deal duplicado para auditoria.
    if (preserveCanonical) {
      const PRIMARY_SNAPSHOT_KEYS = [
        "piperun_id",
        "piperun_link",
        "proprietario_lead_crm",
        "status_atual_lead_crm",
        "funil_entrada_crm",
        "piperun_pipeline_id",
        "piperun_pipeline_name",
        "piperun_stage_id",
        "piperun_stage_name",
        "piperun_owner_id",
        "piperun_status",
        "status_oportunidade",
        "valor_oportunidade",
        "data_fechamento_crm",
        "piperun_origin_id",
        "piperun_origin_name",
        "piperun_origin_sub_name",
        "piperun_created_at",
        "piperun_stage_changed_at",
        "piperun_closed_at",
        "piperun_probably_closed_at",
        "piperun_title",
        "piperun_hash",
        "data_primeiro_contato",
        "entrada_sistema",
        "created_at",
        "ultima_etapa_comercial",
        "lead_status",
        "tags_crm",
        "motivo_perda",
        "comentario_perda",
        "temperatura_lead",
      ];
      for (const k of PRIMARY_SNAPSHOT_KEYS) delete (updateData as Record<string, unknown>)[k];
    }

    // ─── Journey TAG logic ───
    let journeyTagsAdded: string[] = [];
    let newStatus: string | null = null;

    if (ids.stageId) {
      const mappedStatus = STAGE_TO_ETAPA[ids.stageId] || "sem_contato";

      if (isStagnantPipeline(ids.pipelineId) && !isInStagnantStatus(leadStatus) && leadStatus !== "estagnado_final") {
        updateData.ultima_etapa_comercial = leadStatus;
        updateData.lead_status = mappedStatus;
        newStatus = mappedStatus;
        updateData.updated_at = new Date().toISOString();
        console.log("[piperun-webhook] Iniciando funil estagnação:", leadId);
      } else if (!isStagnantPipeline(ids.pipelineId) && (isInStagnantStatus(leadStatus) || leadStatus === "estagnado_final")) {
        updateData.lead_status = mappedStatus;
        newStatus = mappedStatus;
        updateData.updated_at = new Date().toISOString();
        const { tags: recoveredTags } = computeTagsFromStage(mappedStatus, currentTagsCrm);
        const finalTags = mergeTagsCrm(recoveredTags, ["C_RECUPERADO"], ALL_STAGNATION_TAGS);
        updateData.tags_crm = finalTags;
        journeyTagsAdded = ["C_RECUPERADO"];
        console.log("[piperun-webhook] Resgatando lead:", leadId, "→", mappedStatus, "+C_RECUPERADO");
      } else {
        if (mappedStatus !== leadStatus) {
          updateData.lead_status = mappedStatus;
          newStatus = mappedStatus;

          {
            const p = fetch(`${SUPABASE_URL}/functions/v1/cognitive-lead-analysis`, {
              method: "POST",
              headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
              body: JSON.stringify({ leadId }),
            }).catch(e => console.warn("[piperun-webhook] cognitive re-analysis error:", e));
            // @ts-ignore
            if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(p);
          }
        }
        const { tags: updatedTags, add } = computeTagsFromStage(mappedStatus, currentTagsCrm);
        updateData.tags_crm = updatedTags;
        journeyTagsAdded = add;
      }
    }

    // ─── Oportunidade Encerrada (won/lost) → Cross-sell/Upsell ───
    const _normClose = normalizePipeRunDealStatus(deal.status);
    const isWon = _normClose === "won";
    const isLost = _normClose === "lost";
    const produtoEncerrado = (updateData.produto_interesse as string) || leadProduto || null;

    if (isWon || isLost) {
      const closedType = isWon ? "COMPRA" : "NAO_COMPROU";
      const baseTags = (updateData.tags_crm as string[]) || currentTagsCrm || [];

      const addTags: string[] = [
        `C_OPP_ENCERRADA_${closedType}`,
        "C_REENTRADA_NUTRICAO",
      ];
      if (isWon) {
        addTags.push(JOURNEY_TAGS.J04_COMPRA, "C_CONTRATO_FECHADO", "C_PQL_RECOMPRA");
        if (produtoEncerrado) addTags.push(`COMPROU_${produtoEncerrado.toUpperCase().replace(/\s+/g, "_")}`);
      } else {
        if (produtoEncerrado) addTags.push(`NAO_COMPROU_${produtoEncerrado.toUpperCase().replace(/\s+/g, "_")}`);
      }

      const removeTags = [JOURNEY_TAGS.J03_NEGOCIACAO, "C_PERDIDO"];
      updateData.tags_crm = mergeTagsCrm(baseTags, addTags, removeTags);
      updateData.status_oportunidade = isWon ? "ganha" : "perdida_renutrir";
      if (isWon) updateData.lead_status = "CLIENTE_ativo";

      // ─── AUTO-MOVE: Perdido em VENDAS → Estagnados / Etapa 00 — Novos (reabre) ───
      // Regra: quando o vendedor marca como Perdido no Funil de Vendas, o mesmo deal
      // é movido para Estagnados/Etapa 00 e reaberto (status=0). Sem criar deal novo.
      // Não aplicar em outros funis (CS, Estagnados, Reativação).
      if (
        isLost &&
        dealId &&
        ids.pipelineId === PIPELINES.VENDAS
      ) {
        const PIPERUN_API_KEY_MOVE =
          Deno.env.get("PIPERUN_API_KEY") || Deno.env.get("PIPERUN_API_TOKEN");
        if (PIPERUN_API_KEY_MOVE) {
          try {
            const movePayload: Record<string, unknown> = {
              pipeline_id: PIPELINES.ESTAGNADOS,
              stage_id: STAGES_ESTAGNADOS.ETAPA_00_NOVOS,
              status: 0, // reabre o deal
              freezed: 0,
            };
            const moveRes = await piperunPut(
              PIPERUN_API_KEY_MOVE,
              `deals/${dealId}`,
              movePayload,
            );

            if (moveRes.success) {
              // Snapshot do lead reflete o novo funil/etapa/status
              updateData.piperun_pipeline_id = PIPELINES.ESTAGNADOS;
              updateData.piperun_pipeline_name = PIPELINE_NAMES[PIPELINES.ESTAGNADOS] || "Estagnados";
              updateData.piperun_stage_id = STAGES_ESTAGNADOS.ETAPA_00_NOVOS;
              updateData.piperun_stage_name = "Etapa 00 - Novos";
              updateData.piperun_status = 0;
              updateData.status_oportunidade = "aberta";
              updateData.lead_status = "est_etapa1";

              // Recalcula tags para o novo stage (adiciona tags de estagnação)
              const { tags: tagsAfterMove } = computeTagsFromStage(
                "est_etapa1",
                (updateData.tags_crm as string[]) || currentTagsCrm || [],
              );
              updateData.tags_crm = tagsAfterMove;

              // Nota auditiva no deal
              await addDealNote(
                PIPERUN_API_KEY_MOVE,
                Number(dealId),
                "🔄 [Dra. L.I.A.] Deal marcado como Perdido no Funil de Vendas → movido automaticamente para Estagnados / Etapa 00 - Novos e reaberto para nova régua de reativação.",
              ).catch((e) => console.warn("[piperun-webhook] note after auto-move error:", e));

              await supabase.from("lead_activity_log").insert({
                lead_id: leadId,
                event_type: "vendas_lost_moved_to_estagnados",
                entity_type: "deal",
                entity_id: String(dealId),
                entity_name: "Estagnados / Etapa 00 - Novos",
                event_data: {
                  deal_id: dealId,
                  from_pipeline_id: PIPELINES.VENDAS,
                  from_stage_id: ids.stageId,
                  to_pipeline_id: PIPELINES.ESTAGNADOS,
                  to_stage_id: STAGES_ESTAGNADOS.ETAPA_00_NOVOS,
                  loss_reason: (deal as Record<string, unknown>).loss_reason || null,
                },
                source_channel: "crm",
              }).then(({ error }) => {
                if (error) console.warn("[piperun-webhook] vendas_lost_moved log error:", error.message);
              });

              await supabase.from("system_health_logs").insert({
                event_type: "vendas_lost_auto_move_to_estagnados",
                severity: "info",
                source: "smart-ops-piperun-webhook",
                message: `Deal ${dealId} movido de Vendas (perdido) → Estagnados/Etapa 00`,
                metadata: { dealId, leadId, fromStageId: ids.stageId },
              }).then(() => {}, () => {});

              console.log(`[piperun-webhook] AUTO-MOVE: deal ${dealId} Vendas/lost → Estagnados/Etapa00 (reaberto)`);
            } else {
              await supabase.from("system_health_logs").insert({
                event_type: "vendas_lost_move_failed",
                severity: "error",
                source: "smart-ops-piperun-webhook",
                message: `Falha ao mover deal ${dealId} para Estagnados após perda`,
                metadata: { dealId, leadId, http_status: moveRes.status, response: moveRes.data },
              }).then(() => {}, () => {});
              console.warn(`[piperun-webhook] AUTO-MOVE FAILED deal=${dealId} status=${moveRes.status}`);
            }
          } catch (moveErr) {
            await supabase.from("system_health_logs").insert({
              event_type: "vendas_lost_move_failed",
              severity: "error",
              source: "smart-ops-piperun-webhook",
              message: `Exceção ao mover deal ${dealId} para Estagnados`,
              metadata: { dealId, leadId, error: String(moveErr) },
            }).then(() => {}, () => {});
            console.warn("[piperun-webhook] AUTO-MOVE exception:", moveErr);
          }
        }
      }

      if (isWon) {
        const { data: leadData } = await supabase
          .from("lia_attendances")
          .select("itens_proposta_crm")
          .eq("id", leadId)
          .maybeSingle();
        const rawItems = leadData?.itens_proposta_crm;
        if (rawItems) {
          const parsed = parseProposalItems(rawItems);
          updateData.itens_proposta_parsed = parsed.parsed;
          const setEquip = (col: string, raw: unknown) => {
            const clean = sanitizeEquipmentLabel(raw);
            if (clean) (updateData as Record<string, unknown>)[col] = clean;
          };
          setEquip("equip_scanner", parsed.equipments.scanner);
          setEquip("equip_impressora", parsed.equipments.impressora);
          setEquip("equip_cad", parsed.equipments.cad);
          setEquip("equip_pos_impressao", parsed.equipments.pos_impressao);
          setEquip("equip_notebook", parsed.equipments.notebook);
          if (parsed.equipments.insumos) updateData.insumos_adquiridos = parsed.equipments.insumos;
          console.log(`[piperun-webhook] Parsed ${parsed.parsed.length} proposal items for won deal ${dealId}`);
        }
      }

      {
        const p = fetch(`${SUPABASE_URL}/functions/v1/cognitive-lead-analysis`, {
          method: "POST",
          headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ leadId, trigger: "opp_closed", closedType, produtoEncerrado }),
        }).catch(e => console.warn("[piperun-webhook] cross-sell cognitive error:", e));
        // @ts-ignore
        if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(p);
      }

      if (isWon) {
        try {
          const { data: cogLead } = await supabase
            .from("lia_attendances")
            .select("cognitive_analysis, lead_stage_detected")
            .eq("id", leadId)
            .maybeSingle();

          if (cogLead?.cognitive_analysis) {
            const predicted = cogLead.lead_stage_detected;
            const accuracy = predicted === "SQL_decisor" ? 1.0 : predicted === "SAL_comparador" ? 0.6 : predicted === "PQL_recompra" ? 0.8 : predicted === "MQL_pesquisador" ? 0.3 : 0.5;
            await supabase.from("lia_attendances").update({ prediction_accuracy: accuracy }).eq("id", leadId);
            console.log(`[piperun-webhook] prediction_accuracy: ${accuracy} (predicted: ${predicted})`);
          }
        } catch (e) {
          console.warn("[piperun-webhook] prediction_accuracy error:", e);
        }
      }

      console.log(`[piperun-webhook] Opp encerrada (${closedType}): lead=${leadId}, produto=${produtoEncerrado} → reentrada nutrição cross-sell`);
    }

    // PipeRun tags merge
    if (tags && Array.isArray(tags)) {
      const piperunTags = tags.map((t) => t.name).filter(Boolean) as string[];
      if (piperunTags.length > 0) {
        const base = (updateData.tags_crm as string[]) || currentTagsCrm || [];
        updateData.tags_crm = mergeTagsCrm(base, piperunTags);
      }
      updateData.piperun_tags_raw = tags;
    }

    // Update lead
    const { error: updateError } = await supabase
      .from("lia_attendances")
      .update(updateData)
      .eq("id", leadId);

    if (updateError) {
      console.error("[piperun-webhook] Update error:", updateError);
      await auditEvent("error_update", leadId, updateError.message);
      return new Response(JSON.stringify({ error: updateError.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Sucesso: registra audit do evento processado
    await auditEvent(isNewLead ? "created" : "updated", leadId);

    // Normalize to relational tables (people/companies/deals)
    callNormalizeFromLead(supabase, leadId).catch(() => {});

    // ─── Mesh Stripe ↔ CDP ───
    // O cadastro acabou de ser criado/atualizado com CNPJ/e-mail/telefone reais:
    // reaponta pagamentos Stripe que ficaram em lead-stub para este lead.
    try {
      const { reconcileStripeToLead } = await import("../_shared/stripe-lead-reconcile.ts");
      await reconcileStripeToLead(supabase, leadId, { source: "smart-ops-piperun-webhook" });
    } catch (stripeMeshErr) {
      console.error("[piperun-webhook] stripe mesh error:", (stripeMeshErr as Error).message);
    }

    // Find team member
    let teamMember = null;
    const resolvedOwnerEmail = ids.ownerEmail || (ids.ownerId ? PIPERUN_USERS[ids.ownerId]?.email : null);
    if (resolvedOwnerEmail) {
      const { data } = await supabase
        .from("team_members")
        .select("id, whatsapp_number, nome_completo")
        .eq("email", resolvedOwnerEmail)
        .eq("ativo", true)
        .single();
      teamMember = data;
    }

    // ─── SellFlux welcome (preferred) ───
    let messageStatus = "skipped";
    let errorDetails: string | null = null;

    // GATE: respeita o switch "Boas-vindas ao Lead" (lia_automations.slug=boas_vindas_lead).
    // Se estiver desativado, NENHUMA mensagem de boas-vindas é enviada por este webhook.
    let welcomeEnabled = false;
    try {
      const { data: wcfg } = await supabase
        .from("lia_automations")
        .select("ativo")
        .eq("slug", "boas_vindas_lead")
        .maybeSingle();
      welcomeEnabled = !!wcfg?.ativo;
    } catch (_e) {
      welcomeEnabled = false;
    }

    if (!welcomeEnabled) {
      messageStatus = "skipped";
      errorDetails = "boas_vindas_desativada";
    } else if (SELLFLUX_WEBHOOK_CAMPANHAS && leadTelefone && isNewLead) {
      const { data: fullLead } = await supabase
        .from("lia_attendances")
        .select("*")
        .eq("id", leadId)
        .single();

      if (fullLead) {
        const result = await sendCampaignViaSellFlux(SELLFLUX_WEBHOOK_CAMPANHAS, fullLead as Record<string, unknown>, "BOAS_VINDAS_NOVO_LEAD");
        messageStatus = result.success ? "enviado" : "erro";
        if (!result.success) errorDetails = result.response;
      }
    } else if (MANYCHAT_API_KEY && leadTelefone) {
      try {
        const mcRes = await fetch("https://api.manychat.com/fb/sending/sendFlow", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${MANYCHAT_API_KEY}`,
          },
          body: JSON.stringify({
            subscriber_id: leadTelefone,
            flow_ns: "boas_vindas_lead",
          }),
        });
        const mcData = await mcRes.json();
        messageStatus = mcRes.ok ? "enviado" : "erro";
        if (!mcRes.ok) errorDetails = JSON.stringify(mcData).slice(0, 500);
      } catch (mcErr) {
        messageStatus = "erro";
        errorDetails = String(mcErr);
      }
    }

    // Log message — só quando houve tentativa de envio; atribuição sem mensagem já fica na timeline do lead.
    if (messageStatus !== "skipped") await supabase.from("message_logs").insert({
      lead_id: leadId,
      team_member_id: teamMember?.id || null,
      whatsapp_number: teamMember?.whatsapp_number || null,
      // Quando nada é enviado, este log é apenas o registro da atribuição no CRM.
      tipo: messageStatus === "skipped" ? "atribuicao_crm" : "boas_vindas",
      mensagem_preview: `Atribuição de ${ids.ownerName || "vendedor"} para ${leadNome}${journeyTagsAdded.length ? ` +TAGs: ${journeyTagsAdded.join(",")}` : ""}`,
      status: messageStatus,
      error_details: errorDetails,
    });

    // ─── Record timeline event in lead_activity_log (append-only) ───
    const timelineEventType = isWon ? "crm_deal_won" : isLost ? "crm_deal_lost" : isNewLead ? "crm_deal_created" : "crm_deal_updated";
    // Data REAL do acontecimento no CRM (nunca now()):
    //  - criação  → deal.created_at
    //  - ganha/perdida → deal.closed_at (fallback updated_at)
    //  - atualização → deal.updated_at
    const parseRealTs = (v: unknown): string | null => {
      const s = v == null ? "" : String(v).trim();
      if (!s) return null;
      const d = new Date(s.includes("T") ? s : s.replace(" ", "T") + "Z");
      return isNaN(d.getTime()) ? null : d.toISOString();
    };
    const dealUpdatedAtIso = parseRealTs(deal.updated_at);
    const timelineEventTs =
      (timelineEventType === "crm_deal_created"
        ? parseRealTs(ids.dealCreatedAt)
        : timelineEventType === "crm_deal_won" || timelineEventType === "crm_deal_lost"
          ? parseRealTs(ids.dealClosedAt) ?? dealUpdatedAtIso
          : dealUpdatedAtIso ?? parseRealTs(ids.dealCreatedAt)) ?? new Date().toISOString();
    // ─── Chave de idempotência de negócio ───
    // event_timestamp NÃO serve como versão: o PipeRun mantém `updated_at`
    // congelado enquanto o deal muda de etapa. Usamos snapshot de negócio:
    // deal + etapa + status + valor + owner + timestamp real.
    const dealEventSig = [
      dealId ?? "",
      dealSnapshot?.stage_id ?? "",
      ids.stageName ?? "",
      currentDealStatus ?? "",
      deal.value != null ? String(Number(deal.value)) : "",
      ids.ownerName ?? "",
      timelineEventTs,
    ].join("|");
    await supabase.from("lead_activity_log").insert({
      lead_id: leadId,
      event_type: timelineEventType,
      entity_type: "deal",
      entity_id: dealId ? String(dealId) : null,
      entity_name: ids.pipelineName || ids.stageName || null,
      event_timestamp: timelineEventTs,
      event_data: {
        deal_id: dealId,
        pipeline: ids.pipelineName,
        stage: ids.stageName,
        owner: ids.ownerName,
        value: deal.value != null ? Number(deal.value) : null,
        status: currentDealStatus,
        tags_added: journeyTagsAdded,
        is_new: isNewLead,
        deal_created_at: ids.dealCreatedAt,
        deal_closed_at: ids.dealClosedAt,
        deal_updated_at: dealUpdatedAtIso,
        fonte: "piperun",
        // ─── Payload completo do PipeRun (consultável pela timeline/dashboards) ───
        deal_title: dealSnapshot?.deal_title ?? null,
        stage_id: dealSnapshot?.stage_id ?? null,
        last_stage_updated_at: dealSnapshot?.last_stage_updated_at ?? null,
        origin_name: dealSnapshot?.origin_name ?? null,
        origin_group: dealSnapshot?.origin_group ?? null,
        temperature: dealSnapshot?.temperature ?? null,
        probability: dealSnapshot?.probability ?? null,
        loss_reason: dealSnapshot?.loss_reason ?? null,
        loss_comment: dealSnapshot?.loss_comment ?? null,
        forecast_close_at: dealSnapshot?.forecast_close_at ?? null,
        last_contact_at: dealSnapshot?.last_contact_at ?? null,
        value_products: dealSnapshot?.value_products ?? null,
        value_freight: dealSnapshot?.value_freight ?? null,
        freight_type: dealSnapshot?.freight_type ?? null,
        payment_method: dealSnapshot?.payment_method ?? null,
        payment_installments: dealSnapshot?.payment_installments ?? null,
        product: dealSnapshot?.product ?? null,
        items_text: dealSnapshot?.items_text ?? null,
        items: (dealSnapshot?.proposals ?? []).flatMap((p) => p.items ?? []).slice(0, 40),
        tags: dealSnapshot?.tags ?? [],
        custom_fields: dealSnapshot?.custom_fields ?? {},
        dedupe_key: dealEventSig,
      },
      source_channel: "crm",
      value_numeric: deal.value != null ? Number(deal.value) : null,
    }).then(({ error }) => {
      if (error) console.warn("[piperun-webhook] timeline insert error:", error.message);
    });

    // ─── Atividades do CRM → Timeline Unificada (dedupe por activity.id) ───
    // ─── Lead time (Vendas → CS) calculado no momento em que um deal GANHO
    //     entra em um funil de CS. Vai para a timeline do lead como evento
    //     próprio, para ser localizado facilmente.
    try {
      const isCsPipeline =
        ids.pipelineId === PIPELINES.CS_ONBOARDING ||
        ids.pipelineId === PIPELINES.GANHOS_ALEATORIOS_CS ||
        /\bcs\b|onboarding/i.test(String(ids.pipelineName ?? ""));
      if (isWon && isCsPipeline) {
        const { data: vendasDeals } = await supabase
          .from("deals")
          .select("piperun_created_at, created_at, pipeline_id, pipeline_name")
          .eq("lead_id", leadId)
          .order("piperun_created_at", { ascending: true })
          .limit(200);
        const vendasStart = (vendasDeals ?? [])
          .filter(
            (d: Record<string, unknown>) =>
              Number(d.pipeline_id) === PIPELINES.VENDAS ||
              /vendas/i.test(String(d.pipeline_name ?? "")),
          )
          .map((d: Record<string, unknown>) =>
            parseRealTs(d.piperun_created_at) ?? parseRealTs(d.created_at),
          )
          .filter((v): v is string => !!v)
          .sort()[0];
        const csEntry = parseRealTs(ids.dealClosedAt) ?? timelineEventTs;
        if (vendasStart) {
          const days =
            Math.round(
              ((new Date(csEntry).getTime() - new Date(vendasStart).getTime()) / 86400000) * 10,
            ) / 10;
          if (days >= 0) {
            await supabase.from("lead_activity_log").insert({
              lead_id: leadId,
              event_type: "crm_lead_time_vendas_cs",
              entity_type: "deal",
              entity_id: dealId ? String(dealId) : null,
              entity_name: `Lead time ${days} d (Vendas → CS)`,
              event_timestamp: csEntry,
              event_data: {
                kind: "lead_time",
                kind_label: `Lead time ${days} d (Vendas → CS)`,
                icon: "⏱️",
                lead_time_days: days,
                vendas_at: vendasStart,
                cs_at: csEntry,
                cs_pipeline: ids.pipelineName ?? null,
                deal_id: dealId,
                fonte: "piperun",
                dedupe_key: `lead_time|${dealId ?? ""}|${vendasStart}|${csEntry}`,
              },
              source_channel: "crm",
              value_numeric: days,
            });
            console.log(`[piperun-webhook] lead_time ${days}d lead=${leadId} deal=${dealId}`);
          }
        }
      }
    } catch (e) {
      console.warn("[piperun-webhook] lead_time calc exception:", (e as Error).message);
    }

    try {
      if (Array.isArray(deal.activities) && (deal.activities as unknown[]).length > 0) {
        const res = await syncPiperunActivitiesToTimeline(supabase, leadId, deal.activities);
        if (res.error) console.warn("[piperun-webhook] crm_activity sync error:", res.error);
        else if (res.inserted > 0) console.log(`[piperun-webhook] crm_activity +${res.inserted} lead=${leadId}`);
      }
    } catch (e) {
      console.warn("[piperun-webhook] crm_activity sync exception:", (e as Error).message);
    }

    // ─── Propostas + Snapshot de etapa → Timeline (paridade com o ingest XLSX) ───
    try {
      const crmCtx: DealContext = {
        dealId: dealId ?? null,
        pipelineName: ids.pipelineName ?? null,
        stageName: ids.stageName ?? null,
        stageId: dealSnapshot?.stage_id ?? null,
        status: currentDealStatus ?? null,
        ownerName: ids.ownerName ?? null,
        originName: dealSnapshot?.origin_name ?? null,
        value: deal.value != null ? Number(deal.value) : null,
        createdAt: ids.dealCreatedAt ?? null,
        closedAt: ids.dealClosedAt ?? null,
        lossReason: dealSnapshot?.loss_reason ?? null,
      };

      const proposalRows = buildProposalEvents(leadId, crmCtx, deal.proposals);
      const stageRow = buildStageSnapshotEvent(
        leadId,
        crmCtx,
        dealSnapshot?.last_stage_updated_at ??
          (deal as Record<string, unknown>).stage_updated_at ??
          ids.dealCreatedAt,
      );
      const crmRows = stageRow ? [...proposalRows, stageRow] : proposalRows;
      if (crmRows.length > 0) {
        const res = await insertTimelineEvents(supabase, crmRows);
        if (res.error) console.warn("[piperun-webhook] crm timeline insert error:", res.error);
        if (res.inserted > 0) {
          console.log(
            `[piperun-webhook] crm_proposal/crm_deal_snapshot +${res.inserted} (dup ${res.duplicates}) lead=${leadId}`,
          );
        }
      }
    } catch (e) {
      console.warn("[piperun-webhook] crm proposal/snapshot exception:", (e as Error).message);
    }

    // ─── Seller Summary Note → PipeRun (idempotent via hash) ───
    try {
      const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY") || Deno.env.get("PIPERUN_API_TOKEN");
      // Gate: only post seller briefing when the deal is in Funil de Vendas (Comercial) → "Sem contato".
      // Em qualquer outra etapa/funil, NÃO postar (regra do produto).
      const briefingAllowed =
        ids.pipelineId === PIPELINES.VENDAS && ids.stageId === STAGES_VENDAS.SEM_CONTATO;
      if (preserveCanonical) {
        console.log(
          `[piperun-webhook] Skip seller note — duplicate_deal_quarantined deal=${dealId} canonical=${canonicalPid}`,
        );
      } else if (!briefingAllowed) {
        console.log(
          `[piperun-webhook] Skip seller note — pipeline=${ids.pipelineId} stage=${ids.stageId} (only VENDAS/SEM_CONTATO allowed)`
        );
      }
      if (PIPERUN_API_KEY && dealId && briefingAllowed && !preserveCanonical) {
        const { data: fullLead } = await supabase
          .from("lia_attendances")
          .select("*")
          .eq("id", leadId)
          .single();
        if (fullLead) {
          const { html, hash } = await buildSellerDealSummaryHTML(supabase, fullLead as Record<string, unknown>);
          // Unified atomic claim — same lock as lia-assign and deal-form-note.
          // Prevents the previous split-brain (lia_attendances columns vs.
          // smartops_deal_note_locks) that caused duplicate notes whenever a
          // deal was created by lia-assign and PipeRun fired this webhook
          // moments later.
          const claim = await claimSellerNoteSlot(supabase, {
            dealId: Number(dealId),
            leadId,
            contentHash: hash,
          });
          if (!claim.ok) {
            console.log(`[piperun-webhook] Seller note slot busy (${claim.reason}) — skip deal ${dealId}`);
          } else {
            const noteRes = await addDealNote(PIPERUN_API_KEY, Number(dealId), html);
            if (noteRes.success) {
              console.log(`[piperun-webhook] Seller summary posted to deal ${dealId}`);
            } else {
              console.warn(`[piperun-webhook] addDealNote failed (${noteRes.status})`);
              await releaseSellerNoteSlot(supabase, { dealId: Number(dealId), contentHash: hash });
            }
          }
        }
      }
    } catch (sumErr) {
      console.warn("[piperun-webhook] seller summary error:", sumErr);
    }

    // ─── Post-update Consolidation Verification (inline, no AI cost) ───
    try {
      const { data: check } = await supabase
        .from("lia_attendances")
        .select("pessoa_hash, empresa_hash, nome, email, telefone_normalized, piperun_stage_name, piperun_deals_history, empresa_nome, empresa_piperun_id, proposals_data, proposals_total_value, piperun_id, pessoa_piperun_id, cidade, produto_interesse, proprietario_lead_crm")
        .eq("id", leadId)
        .single();

      if (check) {
        const missing: string[] = [];
        const totalFields = 15;

        if (!check.pessoa_hash) missing.push("pessoa_hash");
        if (!check.empresa_hash) missing.push("empresa_hash");
        if (!check.telefone_normalized) missing.push("telefone");
        if (!check.piperun_stage_name) missing.push("piperun_stage_name");
        if (!check.cidade) missing.push("cidade");
        if (!check.produto_interesse) missing.push("produto_interesse");
        if (!check.proprietario_lead_crm) missing.push("proprietario_lead_crm");
        if (!check.pessoa_piperun_id) missing.push("pessoa_piperun_id");
        // Consistency checks
        if (check.empresa_piperun_id && !check.empresa_nome) missing.push("empresa_nome (has empresa_id)");
        if (check.piperun_id && (!Array.isArray(check.piperun_deals_history) || check.piperun_deals_history.length === 0)) missing.push("deals_history_empty");
        if (check.proposals_data && (!check.proposals_total_value || check.proposals_total_value <= 0)) missing.push("proposals_value_zero");

        const completeness = Math.round(((totalFields - missing.length) / totalFields) * 100);

        if (missing.length > 3) {
          await supabase.from("system_health_logs").insert({
            function_name: "piperun-webhook-consolidation",
            severity: missing.length > 6 ? "error" : "warning",
            error_type: "incomplete_consolidation",
            lead_email: personEmail,
            details: {
              lead_id: leadId,
              deal_id: dealId,
              is_new: isNewLead,
              missing_fields: missing,
              missing_count: missing.length,
              completeness_pct: completeness,
              timestamp: new Date().toISOString(),
            },
          });
          console.log(`[piperun-webhook] Consolidation check: ${completeness}% complete, missing: ${missing.join(", ")}`);
        }
      }
    } catch (verifyErr) {
      console.warn("[piperun-webhook] Consolidation verify error (non-blocking):", verifyErr);
    }

    // ─── Trigger refresh do Cérebro do Copilot (debounceado a 60s pela própria função) ───
    // Fire-and-forget: não bloqueia a resposta ao PipeRun.
    supabase.rpc("refresh_copilot_brain", { p_force: false })
      .then(({ error }) => {
        if (error) console.warn("[piperun-webhook] brain refresh failed:", error.message);
      });

    // ─── Blueprint Intelligence: Meet + preparação ao entrar em Apresentação/Visita
    //     ou quando uma atividade é criada no Funil de vendas (Reunião agendada move a etapa) ───
    // Fire-and-forget; a função própria decide, é idempotente e guarda estado/novas tentativas.
    const bpTrigger = String((deal.action as Record<string, unknown> | undefined)?.trigger_type ?? "");
    if (Number(ids.pipelineId) === 18784 && dealId && (Number(ids.stageId) === 99295 || /atividade/i.test(bpTrigger))) {
      const bp = fetch(`${SUPABASE_URL}/functions/v1/blueprint-meeting-scheduler`, {
        method: "POST",
        headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ deal_id: Number(dealId), source: "piperun_webhook" }),
      }).catch((e) => console.warn("[piperun-webhook] blueprint meeting trigger error:", e));
      // @ts-ignore
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(bp);
    }

    // ─── Automações SmartOps: disparo por evento do CRM (não por cron) ───
    // Cada alteração de deal avalia as regras ativas (funil + etapa) na hora.
    {
      const p = fetch(`${SUPABASE_URL}/functions/v1/smart-ops-automations-run`, {
        method: "POST",
        headers: { Authorization: `Bearer ${SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          lead_id: leadId,
          trigger: "etapa_alterada",
          deal_id: dealId ?? null,
          pipeline_id: ids.pipelineId ?? null,
          pipeline_name: ids.pipelineName ?? null,
          stage_id: ids.stageId ?? null,
          stage_name: ids.stageName ?? null,
          source: "piperun_webhook",
        }),
      }).catch((e) => console.warn("[piperun-webhook] automations trigger error:", e));
      // @ts-ignore
      if (typeof EdgeRuntime !== "undefined" && EdgeRuntime.waitUntil) EdgeRuntime.waitUntil(p);
    }

    return new Response(JSON.stringify({
      success: true,
      lead_id: leadId,
      is_new: isNewLead,
      message_status: messageStatus,
      tags_added: journeyTagsAdded,
      deals_history_count: (updateData.piperun_deals_history as unknown[])?.length || 0,
      stagnant_funnel: newStatus?.startsWith("est") ? newStatus : null,
    }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[piperun-webhook] Error:", err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
