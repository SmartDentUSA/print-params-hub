// redeployed 2026-03-31T14:30Z — fix merge collision + email normalization
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireStaffOrService } from "../_shared/require-staff.ts";
import {
  PIPELINES,
  PIPELINE_NAMES,
  STAGE_TO_ETAPA,
  DEAL_STATUS_MAP,
  PIPERUN_USERS,
  mapDealToAttendance,
  deepParseStringifiedFields,
  piperunGet,
  buildRichDealSnapshot,
  upsertDealHistory as sharedUpsertDealHistory,
  callNormalizeFromLead,
  type PipeRunDealData,
  type RichDealSnapshot,
  type RichProposalSnapshot,
  type RichProposalItem,
} from "../_shared/piperun-field-map.ts";
import { checkedPhone, findLeadByCodes, findLeadByContact, RateLimitedError, saveBackfill } from "./backfill.ts";
import { computeTagsFromStage, mergeTagsCrm, ALL_STAGNATION_TAGS, JOURNEY_TAGS } from "../_shared/sellflux-field-map.ts";
// logEnrichmentAudit no longer used here — primary snapshot is applied inline.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function isStagnantPipeline(pipelineId: number | undefined): boolean {
  return pipelineId === PIPELINES.ESTAGNADOS;
}

function isInStagnantStatus(leadStatus: string): boolean {
  return leadStatus.startsWith("est_") || leadStatus === "estagnado_final";
}

// ─── Most Relevant Deal Logic ───
// Prioriza: deal aberto com maior valor → deal aberto mais recente → último processado
function getMostRelevantDeal(deals: DealSnapshot[]): DealSnapshot | null {
  if (!deals?.length) return null;

  const OPEN_STATUSES = ["aberta", "negociacao", "em_andamento", "open"];

  // 1. Deals abertos ordenados por maior valor
  const openDeals = deals
    .filter(d => OPEN_STATUSES.includes((d.status || "").toLowerCase()))
    .sort((a, b) => ((b.value ?? 0) - (a.value ?? 0)));

  if (openDeals.length > 0) return openDeals[0];

  // 2. Fallback: deal mais recente (independente do status)
  const sorted = [...deals].sort((a, b) => {
    const da = a.created_at ? new Date(a.created_at).getTime() : 0;
    const db = b.created_at ? new Date(b.created_at).getTime() : 0;
    return db - da;
  });
  return sorted[0];
}

// Pipelines to sync in full mode (all relevant ones)
const SYNC_PIPELINES = [
  PIPELINES.VENDAS,
  PIPELINES.ATOS,
  PIPELINES.EXPORTACAO,
  PIPELINES.DISTRIBUIDOR_LEADS,
  PIPELINES.ESTAGNADOS,
  PIPELINES.CS_ONBOARDING,
  PIPELINES.INSUMOS,
  PIPELINES.INTERESSE_CURSOS,
  PIPELINES.EBOOK,
  PIPELINES.ECOMMERCE,
  PIPELINES.TULIP_TESTE,
  PIPELINES.GANHOS_ALEATORIOS,
];

// ─── HTML Sanitization ───
function stripHtml(str: string | null | undefined): string {
  if (!str || typeof str !== "string") return "";
  return str.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();
}

// ProposalItem, ProposalSnapshot, DealSnapshot now use shared Rich* types from piperun-field-map.ts
// Local aliases for backwards compatibility within this file
type ProposalItem = RichProposalItem;
type ProposalSnapshot = RichProposalSnapshot;
type DealSnapshot = RichDealSnapshot;

function upsertDealHistory(
  currentHistory: unknown[] | null,
  snapshot: DealSnapshot,
): DealSnapshot[] {
  return sharedUpsertDealHistory(currentHistory, snapshot);
}

// ─── Identity Resolution (4-level cascade, matching webhook) ───

interface LeadRecord {
  id: string;
  lead_status: string;
  email: string | null;
  tags_crm: string[] | null;
  piperun_deals_history: unknown[] | null;
  produto_interesse: string | null;
  merged_into: string | null;
}

// Fetch full row to enable column-level diff (skips no-op UPDATEs that
// otherwise cause write amplification: realtime fanout, trigger storms,
// pg_wal bloat and 504/546 timeouts on full syncs).
const SELECT_COLS = "*";

// Columns that must NEVER block an UPDATE (always volatile, derived, or
// internal bookkeeping). They are also stripped from the diff comparison
// to avoid spurious writes.
const DIFF_IGNORE_KEYS = new Set<string>([
  "id",
  "updated_at",
  "created_at",
  "crm_lock_until",
  "last_synced_at",
]);

function signatureOf(deal: PipeRunDealData): string {
  return [
    deal.id ?? "",
    deal.stage_id ?? "",
    deal.status ?? "",
    (deal as any).value ?? "",
    (deal as any).updated_at ?? "",
    deal.pipeline_id ?? "",
    (deal as any).owner_id ?? "",
  ].join("|");
}

function lastSnapshotSignature(history: unknown[] | null | undefined, dealId: string): string | null {
  if (!Array.isArray(history)) return null;
  for (let i = history.length - 1; i >= 0; i--) {
    const snap = history[i] as Record<string, unknown> | null;
    if (!snap || typeof snap !== "object") continue;
    if (String((snap as any).deal_id ?? (snap as any).id ?? "") !== dealId) continue;
    return [
      (snap as any).deal_id ?? (snap as any).id ?? "",
      (snap as any).stage_id ?? "",
      (snap as any).status ?? "",
      (snap as any).value ?? "",
      (snap as any).updated_at ?? "",
      (snap as any).pipeline_id ?? "",
      (snap as any).owner_id ?? "",
    ].join("|");
  }
  return null;
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  if (typeof a !== typeof b) {
    // Allow numeric/string equivalence (Piperun mixes types frequently).
    if ((typeof a === "number" || typeof a === "string") &&
        (typeof b === "number" || typeof b === "string")) {
      return String(a) === String(b);
    }
    return false;
  }
  if (typeof a === "object") {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}

function diffPayload(
  next: Record<string, unknown>,
  current: Record<string, unknown>,
): Record<string, unknown> {
  const diff: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    if (DIFF_IGNORE_KEYS.has(k)) continue;
    if (!shallowEqual(v, current[k])) {
      diff[k] = v;
    }
  }
  return diff;
}

async function findLeadByCascade(
  supabase: ReturnType<typeof createClient>,
  dealId: string,
  pessoaHash: string | null,
  pessoaPiperunId: number | null,
  email: string | null,
): Promise<LeadRecord | null> {
  // 1. By piperun_id
  const { data: byDeal } = await supabase
    .from("lia_attendances")
    .select(SELECT_COLS)
    .eq("piperun_id", dealId)
    .is("merged_into", null)
    .maybeSingle();
  if (byDeal) return byDeal as LeadRecord;

  // 2. By pessoa_hash
  if (pessoaHash) {
    const { data: byHash } = await supabase
      .from("lia_attendances")
      .select(SELECT_COLS)
      .eq("pessoa_hash", pessoaHash)
      .is("merged_into", null)
      .maybeSingle();
    if (byHash) return byHash as LeadRecord;
  }

  // 3. By pessoa_piperun_id
  if (pessoaPiperunId) {
    const { data: byPersonId } = await supabase
      .from("lia_attendances")
      .select(SELECT_COLS)
      .eq("pessoa_piperun_id", pessoaPiperunId)
      .is("merged_into", null)
      .maybeSingle();
    if (byPersonId) return byPersonId as LeadRecord;
  }

  // 4. By email
  if (email) {
    const { data: byEmail } = await supabase
      .from("lia_attendances")
      .select(SELECT_COLS)
      .eq("email", email.toLowerCase().trim())
      .is("merged_into", null)
      .maybeSingle();
    if (byEmail) return byEmail as LeadRecord;
    const ciMatch = await findLeadByEmail(supabase, email);
    if (ciMatch) return ciMatch;
  }

  return null;
}

async function findLeadByEmail(
  supabase: ReturnType<typeof createClient>,
  email: string,
  excludeId?: string,
): Promise<LeadRecord | null> {
  // Case-insensitive lookup aligned with the unique index lower(email)
  // (lia_attendances_email_ci_key). PostgREST cannot express lower(col),
  // so we resolve the id via RPC (index scan) and then fetch the columns.
  const { data: matchId } = await supabase.rpc("find_lead_id_by_email_ci", {
    p_email: email,
    p_exclude_id: excludeId ?? null,
  });
  if (!matchId) return null;

  const { data } = await supabase
    .from("lia_attendances")
    .select(SELECT_COLS)
    .eq("id", matchId as string)
    .maybeSingle();
  return (data as LeadRecord | null) ?? null;
}

function mergeTagLists(...lists: Array<string[] | null | undefined>): string[] | null {
  const merged = [...new Set(lists.flatMap((list) => list ?? []).filter(Boolean))];
  return merged.length ? merged : null;
}

function mergeDealHistorySets(...histories: Array<unknown[] | null | undefined>): DealSnapshot[] {
  let merged: DealSnapshot[] = [];

  for (const history of histories) {
    if (!Array.isArray(history)) continue;

    for (const snapshot of history) {
      if (!snapshot || typeof snapshot !== "object") continue;
      merged = upsertDealHistory(merged, snapshot as DealSnapshot);
    }
  }

  return merged;
}

async function clearMergedLeadUniqueKeys(
  supabase: ReturnType<typeof createClient>,
  leadId: string,
): Promise<void> {
  await supabase
    .from("lia_attendances")
    .update({
      piperun_id: null,
      piperun_link: null,
      email: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", leadId);
  console.log(`[sync-piperun] Cleared unique keys from merged lead ${leadId}`);
}

async function resolveDuplicateEmailConflict(
  supabase: ReturnType<typeof createClient>,
  email: string,
  payload: Record<string, unknown>,
  currentLead: LeadRecord | null,
  dealId: string,
): Promise<boolean> {
  const canonicalLead = await findLeadByEmail(supabase, email, currentLead?.id);
  if (!canonicalLead) {
    console.error(`[sync-piperun] Email conflict without canonical lead for deal ${dealId}: ${email}`);
    return false;
  }

  // Step 1: Clear unique keys from the lead being merged BEFORE updating canonical
  if (currentLead && currentLead.id !== canonicalLead.id) {
    await clearMergedLeadUniqueKeys(supabase, currentLead.id);
  }

  const payloadHistory = Array.isArray(payload.piperun_deals_history)
    ? (payload.piperun_deals_history as unknown[])
    : null;

  // Remove email from payload to avoid setting it again on canonical (it already has it)
  const { email: _email, ...payloadWithoutEmail } = payload;

  const canonicalPayload: Record<string, unknown> = {
    ...payloadWithoutEmail,
    piperun_deals_history: mergeDealHistorySets(
      canonicalLead.piperun_deals_history,
      currentLead?.piperun_deals_history,
      payloadHistory,
    ),
  };

  const mergedTags = mergeTagLists(
    canonicalLead.tags_crm,
    currentLead?.tags_crm,
    Array.isArray(payload.tags_crm) ? (payload.tags_crm as string[]) : null,
  );
  if (mergedTags) {
    canonicalPayload.tags_crm = mergedTags;
  }

  const { error: canonicalError } = await supabase
    .from("lia_attendances")
    .update(canonicalPayload)
    .eq("id", canonicalLead.id);

  if (canonicalError) {
    console.error(`[sync-piperun] Canonical update error deal ${dealId}:`, canonicalError.message);
    return false;
  }

  if (currentLead && currentLead.id !== canonicalLead.id) {
    const mergedAt = new Date().toISOString();
    await supabase
      .from("lia_attendances")
      .update({
        merged_into: canonicalLead.id,
        merged_at: mergedAt,
        merge_history: {
          source: "smart-ops-sync-piperun",
          reason: "email_conflict",
          conflicting_email: email,
          conflicting_deal_id: dealId,
          canonical_id: canonicalLead.id,
          merged_at: mergedAt,
        },
        updated_at: mergedAt,
      })
      .eq("id", currentLead.id);
  }

  console.log(`[sync-piperun] Email conflict merged deal ${dealId} into lead ${canonicalLead.id}`);
  return true;
}

// ─── Fetch deals from PipeRun API ───

async function fetchDealsForPipeline(
  apiKey: string,
  pipelineId: number,
  since: string | null,
  maxPages: number,
  offset: number = 0,
  chunkSize: number = 0,
): Promise<PipeRunDealData[]> {
  let allDeals: PipeRunDealData[] = [];
  let page = 1;
  let totalFetched = 0;

  // If offset is set, calculate the starting page (100 per page from API)
  if (offset > 0) {
    page = Math.floor(offset / 100) + 1;
  }

  while (page <= maxPages) {
    const params: Record<string, string | number> = {
      show: 100,
      page,
      pipeline_id: pipelineId,
    };
    const arrayParams = { "with[]": ["person", "person.phones", "person.emails", "person.company", "company", "company.phones", "company.emails", "origin", "stage", "proposals", "activities", "tags"] };
    if (since) params.updated_since = since;

    const result = await piperunGet(apiKey, "deals", params, arrayParams);

    if (!result.success) {
      console.error(`[sync-piperun] API error pipeline=${pipelineId} page=${page}:`, result.status);
      break;
    }

    const piperunData = result.data as { data?: PipeRunDealData[]; meta?: { current_page: number; last_page: number } };
    const deals = piperunData?.data || [];
    if (deals.length === 0) break;

    // Handle offset within the first page
    let startIdx = 0;
    if (offset > 0 && page === Math.floor(offset / 100) + 1) {
      startIdx = offset % 100;
    }

    const slicedDeals = startIdx > 0 ? deals.slice(startIdx) : deals;
    
    for (const deal of slicedDeals) {
      if (chunkSize > 0 && totalFetched >= chunkSize) break;
      allDeals.push(deal);
      totalFetched++;
    }

    if (chunkSize > 0 && totalFetched >= chunkSize) break;
    if (piperunData?.meta && piperunData.meta.current_page >= piperunData.meta.last_page) break;
    page++;
  }

  return allDeals;
}

// Count total deals in a pipeline (lightweight call)
async function countDealsForPipeline(
  apiKey: string,
  pipelineId: number,
  since: string | null,
): Promise<number> {
  const params: Record<string, string | number> = {
    show: 1,
    page: 1,
    pipeline_id: pipelineId,
  };
  if (since) params.updated_since = since;

  const result = await piperunGet(apiKey, "deals", params);
  if (!result.success) return 0;

  const piperunData = result.data as { meta?: { total: number; last_page: number } };
  if (piperunData?.meta?.total) return piperunData.meta.total;
  if (piperunData?.meta?.last_page) return piperunData.meta.last_page * 100; // estimate
  return 0;
}

// ─── Process a single deal (shared between single and full sync) ───

async function processDeal(
  supabase: ReturnType<typeof createClient>,
  rawDeal: PipeRunDealData,
  counters: { updated: number; created: number; skippedNoData: number; stagnantStarted: number; stagnantRescued: number; skippedUnchanged: number },
  // Carga histórica (espelho dos funis): negócios antigos entram no histórico e na
  // tabela de negócios, mas só o negócio principal do lead mexe no cadastro.
  opts: { backfill?: boolean } = {},
) {
  const backfill = opts.backfill === true;
  // GAP 1 FIX: Deep parse stringified fields before mapping
  const deal = deepParseStringifiedFields(rawDeal as unknown as Record<string, unknown>) as unknown as PipeRunDealData;

  const dealId = String(deal.id);

  // Historical load: a deal already tied to a record by code needs no contact lookup
  // (two PipeRun reads saved) and never competes with another record's e-mail.
  const codes = {
    dealId,
    personId: deal.person_id ? Number(deal.person_id) : null,
    companyId: (deal as any).company_id ? Number((deal as any).company_id) : null,
    hash: deal.person?.hash ? String(deal.person.hash) : null,
  };
  const known = backfill ? await findLeadByCodes(supabase, codes) : null;

  // Extract identity keys for cascade BEFORE mapping (so we can pass currentLead
  // to mapDealToAttendance and trigger the person-mismatch guard).
  // Hydrate person contacts: the deal include often returns `emails: []` and no
  // phones, so deals typed directly into PipeRun were skipped. Read-only GET.
  {
    const p0: any = (deal as any).person;
    const hasEmail = !!(p0?.contact_emails?.[0]?.address || p0?.emails?.[0]?.email || p0?.email);
    const hasPhone = !!(p0?.contact_phones?.[0]?.number || p0?.phones?.[0]?.phone || p0?.phone || p0?.mobile);
    const key = Deno.env.get("PIPERUN_API_KEY");
    if (!known && deal.person_id && key && (!hasEmail || !hasPhone)) {
      try {
        const r = await piperunGet(key, `persons/${deal.person_id}`, undefined, { "with[]": ["contactEmails", "contactPhones", "emails", "phones"] });
        if (backfill && r.status === 429) throw new RateLimitedError();
        const full: any = (r.data as any)?.data;
        const fp: any = Array.isArray(full) ? full[0] : full;
        if (fp) {
          const emails = [fp.contact_emails, fp.contactEmails, fp.emails].flatMap((items) => Array.isArray(items) ? items : []);
          const phones = [fp.contact_phones, fp.contactPhones, fp.phones].flatMap((items) => Array.isArray(items) ? items : []);
          (deal as any).person = {
            ...(p0 || {}),
            ...fp,
            contact_emails: (emails as any[]).map((e) => ({ address: e?.address || e?.email })).filter((e) => e.address),
            contact_phones: (phones as any[]).map((ph) => ({ number: ph?.number || ph?.phone })).filter((ph) => ph.number),
          };
        }
      } catch (e) { if (e instanceof RateLimitedError) throw e; /* else keep original payload */ }
    }
  }
  // Company contacts belong to the company, not necessarily to the person.
  // Hydrate them independently without merging different people by company ID.
  {
    const company: any = deal.company;
    const companyId = (deal as any).company_id || company?.id;
    const key = Deno.env.get("PIPERUN_API_KEY");
    const hasEmail = company?.contact_emails?.[0]?.address || company?.emails?.[0]?.email || company?.email;
    if (!known && companyId && key && !hasEmail) {
      try {
        const response = await piperunGet(key, `companies/${companyId}`, undefined, { "with[]": ["emails", "phones"] });
        if (backfill && response.status === 429) throw new RateLimitedError();
        const full: any = (response.data as any)?.data;
        const hydrated: any = Array.isArray(full) ? full[0] : full;
        if (response.success && hydrated) {
          const emails = [company?.contact_emails, company?.emails, hydrated.contact_emails, hydrated.contactEmails, hydrated.emails]
            .flatMap((items) => Array.isArray(items) ? items : []);
          (deal as any).company = { ...company, ...hydrated,
            contact_emails: emails.map((item) => ({ address: item?.address || item?.email })).filter((item) => item.address),
          };
        }
      } catch (e) { if (e instanceof RateLimitedError) throw e; /* else keep the original company contact */ }
    }
  }
  const person = deal.person;
  const pessoaHash = person?.hash ? String(person.hash) : null;
  const pessoaPiperunId = deal.person_id ? Number(deal.person_id) : null;
  const remoteEmailRaw = (
    person?.contact_emails?.[0]?.address ||
    person?.emails?.[0]?.email ||
    person?.email ||
    deal.reference ||
    deal.rdstation_reference ||
    null
  );
  const remoteEmail = remoteEmailRaw ? String(remoteEmailRaw).trim().toLowerCase() : null;
  const initialEmail = remoteEmail?.includes(",") ? remoteEmail.split(",")[0].trim() : remoteEmail;

  const rawPhoneForMatch = (person as any)?.contact_phones?.[0]?.number || (person as any)?.phones?.[0]?.phone || (person as any)?.phone || (person as any)?.mobile || null;
  let currentLead: LeadRecord | null = null;
  if (backfill) {
    const own = person?.contact_emails?.[0]?.address || person?.emails?.[0]?.email || person?.email;
    const co: any = deal.company;
    const mail = (v: unknown) => v ? String(v).split(",")[0].trim().toLowerCase() : null;
    currentLead = (known ?? await findLeadByContact(supabase, {
      ...codes, personName: person?.name ?? null, personEmail: mail(own),
      companyEmail: mail(co?.contact_emails?.[0]?.address || co?.emails?.[0]?.email || co?.email),
      phone: checkedPhone(rawPhoneForMatch),
    })) as LeadRecord | null;
  } else {
    currentLead = await findLeadByCascade(supabase, dealId, pessoaHash, pessoaPiperunId, initialEmail);
  }

  // Phone fallback (identity cascade piperun_id > email > phone): deals created
  // directly in PipeRun without e-mail would otherwise never reach the system.
  let phoneDigits = backfill ? (checkedPhone(rawPhoneForMatch)?.replace(/\D/g, "") ?? "") : rawPhoneForMatch ? String(rawPhoneForMatch).replace(/\D/g, "") : "";
  if (!backfill && phoneDigits && !phoneDigits.startsWith("55") && phoneDigits.length <= 11) phoneDigits = `55${phoneDigits}`;
  if (!backfill && !currentLead && phoneDigits.length >= 12) {
    const { data: byPhone } = await supabase
      .from("lia_attendances")
      .select("*")
      .is("merged_into", null)
      .eq("telefone_normalized", `+${phoneDigits}`)
      .order("created_at", { ascending: true })
      .limit(1);
    if (byPhone && byPhone.length) {
      currentLead = byPhone[0] as any;
    }
  }

  // ── EARLY EXIT: skip if PipeRun's deal signature matches the last
  // snapshot we already stored. Avoids re-running the whole map+merge
  // pipeline for deals that haven't moved — the dominant case in cron
  // syncs and the root cause of write-amplification timeouts.
  if (currentLead && !backfill) {
    const remoteSig = signatureOf(deal);
    const localSig = lastSnapshotSignature((currentLead as any).piperun_deals_history, dealId);
    const company: any = deal.company;
    const companyEmail = company?.contact_emails?.[0]?.address || company?.emails?.[0]?.email || company?.email;
    const missingContactAvailable = (!currentLead.email && initialEmail)
      || (!(currentLead as any).empresa_email && companyEmail)
      || (!(currentLead as any).telefone_raw && rawPhoneForMatch);
    if (localSig && remoteSig === localSig && !missingContactAvailable) {
      counters.skippedUnchanged++;
      return;
    }
  }

  const updatePayload = mapDealToAttendance(deal, currentLead as any);
  // Diagnostic-only flag from the mapper; not a lia_attendances column.
  delete (updatePayload as Record<string, unknown>).piperun_person_mismatch;

  if (deal.stage_id) {
    const mappedStatus = STAGE_TO_ETAPA[deal.stage_id];
    if (mappedStatus) {
      updatePayload.lead_status = mappedStatus;
    }
    updatePayload.updated_at = new Date().toISOString();
  }

  const rawEmail = updatePayload.email ? String(updatePayload.email).trim().toLowerCase() : null;
  const email = rawEmail?.includes(",") ? rawEmail.split(",")[0].trim() : rawEmail;
  if (email && email !== rawEmail) {
    updatePayload.email = email;
  }

  // Build deal snapshot using shared builder
  const dealSnapshot = buildRichDealSnapshot(deal, {
    dealId,
    product: updatePayload.produto_interesse ? String(updatePayload.produto_interesse) : null,
    ownerName: updatePayload.proprietario_lead_crm ? String(updatePayload.proprietario_lead_crm) : null,
  });

  if (backfill) {
    // Full raw archive retains notes, activities, attachments and original proposals.
    Object.assign(dealSnapshot, { backfill_archive_v1: true, notes: (deal as any).notes ?? [], activities: deal.activities ?? [],
      files: (deal as any).files ?? [], proposals_raw: (deal as any).proposals ?? [] });
  }
  if (currentLead && backfill) {
    // Historical loading never changes the contact, seller or current lead state.
    await saveBackfill(supabase, currentLead.id, dealSnapshot, deal as any);
    counters.updated++;
    return;
  }

  if (currentLead) {
    // Smart merge: remove null/undefined values but PRESERVE falsy values (0, false, "")
    const smartPayload: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(updatePayload)) {
      if (value != null) {
        smartPayload[key] = value;
      }
    }

    smartPayload.piperun_id = dealId;
    smartPayload.piperun_deals_history = upsertDealHistory(currentLead.piperun_deals_history, dealSnapshot);

    // Recompute row-level CRM snapshot from the merged history (open > newest closed).
    try {
      const { applyPrimarySnapshot } = await import("../_shared/piperun-primary-deal.ts");
      applyPrimarySnapshot(smartPayload, smartPayload.piperun_deals_history as unknown[]);
    } catch (e) {
      console.warn("[sync-piperun] applyPrimarySnapshot failed:", e);
    }

    if (deal.stage_id) {
      const newIsStagnant = isStagnantPipeline(deal.pipeline_id);
      const wasStagnant = isInStagnantStatus(currentLead.lead_status);

      if (newIsStagnant && !wasStagnant && currentLead.lead_status !== "estagnado_final") {
        smartPayload.ultima_etapa_comercial = currentLead.lead_status;
        counters.stagnantStarted++;
      } else if (!newIsStagnant && wasStagnant) {
        counters.stagnantRescued++;
        const mappedStatus = STAGE_TO_ETAPA[deal.stage_id] || "sem_contato";
        const { tags: recoveredTags } = computeTagsFromStage(mappedStatus, currentLead.tags_crm);
        smartPayload.tags_crm = mergeTagsCrm(recoveredTags, ["C_RECUPERADO"], ALL_STAGNATION_TAGS);
      } else {
        const mappedStatus = STAGE_TO_ETAPA[deal.stage_id] || "sem_contato";
        const { tags: updatedTags } = computeTagsFromStage(mappedStatus, currentLead.tags_crm);
        smartPayload.tags_crm = updatedTags;
      }
    }

    // ─── Won/Lost processing (mirrors webhook logic) ───
    const isWon = deal.status === "won" || deal.status === 1 || String(deal.status) === "1";
    const isLost = deal.status === "lost" || deal.status === 2 || String(deal.status) === "2";

    if (isWon || isLost) {
      const produtoEncerrado = smartPayload.produto_interesse
        ? String(smartPayload.produto_interesse)
        : currentLead.produto_interesse || null;
      const closedType = isWon ? "COMPRA" : "NAO_COMPROU";
      const baseTags = (smartPayload.tags_crm as string[]) || currentLead.tags_crm || [];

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
      smartPayload.tags_crm = mergeTagsCrm(baseTags, addTags, removeTags);
      smartPayload.status_oportunidade = isWon ? "ganha" : "perdida_renutrir";
      if (isWon) smartPayload.lead_status = "CLIENTE_ativo";
      console.log(`[sync-piperun] Deal ${dealId} status=${isWon ? "WON" : "LOST"} → lead_status=${isWon ? "CLIENTE_ativo" : "kept"}, tags updated`);
    }

    // ── Column-level diff: only send fields that actually changed.
    // Always preserve piperun_deals_history (we just merged) and any
    // tags_crm/lead_status mutations from the won/lost/stagnant branches.
    const diff = diffPayload(smartPayload, currentLead as unknown as Record<string, unknown>);
    if (Object.keys(diff).length === 0) {
      counters.skippedUnchanged++;
      return;
    }
    diff.updated_at = new Date().toISOString();

    const { error } = await supabase
      .from("lia_attendances")
      .update(diff)
      .eq("id", currentLead.id);

    if (!error) {
      counters.updated++;
      callNormalizeFromLead(supabase, currentLead.id).catch(() => {});

      // Row-level snapshot already aligned via applyPrimarySnapshot above.
    } else if (error.code === "23505" && email) {
      const resolved = await resolveDuplicateEmailConflict(supabase, email, smartPayload, currentLead, dealId);
      if (resolved) {
        counters.updated++;
      } else {
        console.error(`[sync-piperun] Update error deal ${dealId}:`, error.message);
      }
    } else {
      console.error(`[sync-piperun] Update error deal ${dealId}:`, error.message);
    }
  } else {
    // Every PipeRun deal has a person or company: keep it in the system even
    // without contact data (identity = piperun_id, so no duplicate risk).
    // Deals without person/company are still kept (matched later by piperun_id).
    if (!email && phoneDigits.length < 12 && !updatePayload.telefone_raw && !deal.person_id && !(deal as any).company_id && !(deal as any).title) {
      counters.skippedNoData++;
      return;
    }

    const nome = updatePayload.nome ? String(updatePayload.nome) : (deal as any).title || `Deal #${dealId}`;
    const resolvedStatus = deal.stage_id ? (STAGE_TO_ETAPA[deal.stage_id] || "sem_contato") : "sem_contato";
    const { tags: initialTags } = computeTagsFromStage(resolvedStatus, [JOURNEY_TAGS.J01_CONSCIENCIA]);

    const insertPayload: Record<string, unknown> = {
      ...updatePayload,
      nome,
      piperun_id: dealId,
      source: "piperun",
      lead_status: resolvedStatus,
      piperun_created_at: deal.created_at || null,
      piperun_deals_history: [dealSnapshot],
      tags_crm: initialTags,
    };
    // Data real do PipeRun: um negócio antigo não pode aparecer como lead criado hoje.
    if (backfill && deal.created_at) insertPayload.created_at = deal.created_at;
    if (backfill) {
      const phone = checkedPhone(rawPhoneForMatch);
      if (phone) insertPayload.telefone_normalized = phone;
      else delete insertPayload.telefone_normalized;
    }

    let { data: newLead, error } = await supabase.from("lia_attendances").insert(insertPayload).select("id").maybeSingle();
    if (backfill && error?.code === "23505" && insertPayload.email) {
      // The e-mail belongs to someone else's record and nothing proves it is the same person:
      // keep both apart. The address stays in piperun_raw_payload.
      ({ data: newLead, error } = await supabase.from("lia_attendances").insert({ ...insertPayload, email: null }).select("id").maybeSingle());
    }
    if (!error && newLead) {
      counters.created++;
      if (backfill) await saveBackfill(supabase, newLead.id, dealSnapshot, deal as any);
      else callNormalizeFromLead(supabase, newLead.id).catch(() => {});
    } else if (error?.code === "23505") {
      if (backfill) throw new Error(`conflito_identidade_preservado: ${error.message}`);
      const resolved = await resolveDuplicateEmailConflict(supabase, email, insertPayload, null, dealId);
      if (resolved) {
        counters.updated++;
      } else {
        console.error(`[sync-piperun] Insert error deal ${dealId}:`, error.message);
      }
    } else {
      if (backfill) throw new Error(`ficha_nao_criada: ${error?.message ?? "sem retorno"}`);
      console.error(`[sync-piperun] Insert error deal ${dealId}:`, error.message);
    }
  }
}

// ─── Main Handler ───

Deno.serve(async (req) => {
  { const __denied = await requireStaffOrService(req); if (__denied) return __denied; }
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY");

    if (!PIPERUN_API_KEY) {
      return new Response(JSON.stringify({ error: "PIPERUN_API_KEY não configurada" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    const url = new URL(req.url);
    const fullSync = url.searchParams.get("full") === "true";
    const singlePipeline = url.searchParams.get("pipeline_id");
    const orchestrate = url.searchParams.get("orchestrate") === "true";
    // `deal_ids` (CSV) lets us do a surgical pull of specific deals by ID,
    // bypassing pipeline pagination and updated_since windows. Used by the
    // reconciler and manual backfills for deals older than 168h.
    const dealIdsParam = url.searchParams.get("deal_ids");
    // `since_hours` override lets the reconciler / manual backfill widen the
    // updated_since window beyond the default 35min incremental sweep without
    // doing a full pipeline pull.
    const sinceHoursParam = url.searchParams.get("since_hours");
    const sinceHours = sinceHoursParam ? Math.max(1, Math.min(168, Number(sinceHoursParam))) : null;
    const since = fullSync
      ? null
      : sinceHours
        ? new Date(Date.now() - sinceHours * 60 * 60 * 1000).toISOString()
        : new Date(Date.now() - 35 * 60 * 1000).toISOString();

    // ── Targeted pull by deal_ids (surgical backfill) ──
    if (dealIdsParam) {
      const dealIds = dealIdsParam
        .split(",")
        .map((s) => s.trim())
        .filter((s) => /^\d+$/.test(s))
        .slice(0, 50); // hard cap to avoid abuse
      const startedAt = Date.now();
      const arrayParams = { "with[]": ["person", "person.phones", "person.emails", "person.company", "company", "company.phones", "company.emails", "origin", "stage", "proposals", "activities", "tags"] };
      const counters = { updated: 0, created: 0, skippedNoData: 0, stagnantStarted: 0, stagnantRescued: 0, skippedUnchanged: 0 };
      const perDeal: Array<{ deal_id: string; ok: boolean; status?: number; error?: string; deleted?: boolean; pipeline_id?: number; stage_id?: number; deal_status?: string }> = [];
      const backfill = url.searchParams.get("backfill") === "1";
      if (backfill) arrayParams["with[]"].push("proposals.items", "notes", "files");
      let throttled = false;
      for (const id of dealIds) {
        // Historical load yields the shared quota to production on the first refusal.
        if (backfill && throttled) { perDeal.push({ deal_id: id, ok: false, status: 429 }); continue; }
        try {
          const res = await piperunGet(PIPERUN_API_KEY, `deals/${id}`, undefined, arrayParams);
          if (!res.success) {
            throttled = res.status === 429;
            perDeal.push({ deal_id: id, ok: false, status: res.status });
            continue;
          }
          const payload = res.data as { data?: PipeRunDealData | PipeRunDealData[] };
          const deal = Array.isArray(payload?.data) ? payload?.data?.[0] : payload?.data;
          if (!deal) {
            perDeal.push({ deal_id: id, ok: false, error: "no_data" });
            continue;
          }
          const before = counters.skippedNoData;
          await processDeal(supabase, deal as PipeRunDealData, counters, { backfill });
          const p: any = (deal as any).person;
          const removed = (deal as any).deleted;
          perDeal.push({ deal_id: id, ok: true, pipeline_id: deal.pipeline_id, stage_id: deal.stage_id, deal_status: DEAL_STATUS_MAP[Number(deal.status)] ?? "aberta", deleted: removed === 1 || removed === true || removed === "1", ...(counters.skippedNoData > before && url.searchParams.get("debug") === "1" ? { error: JSON.stringify({ person_id: (deal as any).person_id, keys: p ? Object.keys(p) : null, phones: p?.phones ?? p?.contact_phones ?? p?.cellphone ?? null, emails: p?.emails ?? p?.contact_emails ?? null }).slice(0, 600) } : {}) });
        } catch (e) {
          throttled = e instanceof RateLimitedError;
          perDeal.push({ deal_id: id, ok: false, ...(throttled ? { status: 429 } : {}), error: String(e) });
        }
      }
      await supabase.from("system_health_logs").insert({
        function_name: "piperun_sync_targeted",
        severity: perDeal.some((d) => !d.ok) ? "warning" : "info",
        error_type: "targeted_pull",
        details: {
          requested: dealIds.length,
          ok: perDeal.filter((d) => d.ok).length,
          failed: perDeal.filter((d) => !d.ok).length,
          counters,
          per_deal: perDeal,
          elapsed_ms: Date.now() - startedAt,
        },
      });
      return new Response(JSON.stringify({
        success: true,
        mode: "targeted",
        requested: dealIds.length,
        updated: counters.updated,
        created: counters.created,
        skipped_unchanged: counters.skippedUnchanged,
        skipped_no_identifier: counters.skippedNoData,
        per_deal: perDeal,
        elapsed_ms: Date.now() - startedAt,
      }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── Orchestrator mode: call self once per pipeline sequentially ──
    if (orchestrate) {
      const CHUNK_SIZE = 500;
      const pipelinesToSync = singlePipeline
        ? [Number(singlePipeline)]
        : [...SYNC_PIPELINES];

      const allResults: Record<string, unknown> = {};
      let totalUpdated = 0, totalCreated = 0, totalDeals = 0;

      for (const pid of pipelinesToSync) {
        try {
          // Step 1: Count total deals
          const totalCount = await countDealsForPipeline(PIPERUN_API_KEY, pid, since);
          console.log(`[sync-piperun] Pipeline ${pid}: ~${totalCount} deals total`);

          if (totalCount === 0) {
            allResults[`pipeline_${pid}`] = { total_deals: 0, skipped: true };
            continue;
          }

          // Step 2: Chunk if needed
          const chunks: number[] = [];
          if (fullSync && totalCount > CHUNK_SIZE) {
            for (let off = 0; off < totalCount; off += CHUNK_SIZE) {
              chunks.push(off);
            }
          } else {
            chunks.push(0); // single chunk
          }

          const pipelineResults: unknown[] = [];
          for (const chunkOffset of chunks) {
            const chunkParams = `pipeline_id=${pid}${fullSync ? "&full=true" : ""}${sinceHours ? `&since_hours=${sinceHours}` : ""}&offset=${chunkOffset}&chunk_size=${CHUNK_SIZE}`;
            const fnUrl = `${SUPABASE_URL}/functions/v1/smart-ops-sync-piperun?${chunkParams}`;
            try {
              const res = await fetch(fnUrl, {
                headers: {
                  "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
                  "Content-Type": "application/json",
                },
              });
              const ct = res.headers.get("content-type") || "";
              if (!ct.includes("application/json")) {
                const txt = await res.text();
                console.error(`[sync-piperun] Pipeline ${pid} offset=${chunkOffset} non-JSON (${res.status}):`, txt.substring(0, 200));
                pipelineResults.push({ error: `Non-JSON (${res.status})`, offset: chunkOffset });
                continue;
              }
              const data = await res.json();
              pipelineResults.push(data);
              if (data.synced) totalUpdated += data.synced;
              if (data.created) totalCreated += data.created;
              if (data.total_deals) totalDeals += data.total_deals;
            } catch (e) {
              pipelineResults.push({ error: String(e), offset: chunkOffset });
            }
          }

          allResults[`pipeline_${pid}`] = chunks.length === 1 ? pipelineResults[0] : { chunks: pipelineResults, total_chunks: chunks.length };
        } catch (e) {
          allResults[`pipeline_${pid}`] = { error: String(e) };
        }
      }

      return new Response(JSON.stringify({
        success: true,
        mode: "orchestrated",
        total_updated: totalUpdated,
        total_created: totalCreated,
        total_deals: totalDeals,
        pipeline_details: allResults,
      }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ── Single pipeline mode (default) ──
    if (!singlePipeline) {
      // If no pipeline specified and not orchestrating, default to orchestrate
      const fnUrl = `${SUPABASE_URL}/functions/v1/smart-ops-sync-piperun?orchestrate=true${fullSync ? "&full=true" : ""}`;
      const res = await fetch(fnUrl, {
        headers: {
          "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json",
        },
      });
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("application/json")) {
        const txt = await res.text();
        return new Response(JSON.stringify({ error: "Orchestrator returned non-JSON", status: res.status, preview: txt.substring(0, 200) }), {
          status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const data = await res.json();
      return new Response(JSON.stringify(data), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const pipelineId = Number(singlePipeline);
    const maxPages = fullSync ? 50 : 5;
    const offset = Number(url.searchParams.get("offset") || "0");
    const chunkSize = Number(url.searchParams.get("chunk_size") || "0");

    const allDeals = await fetchDealsForPipeline(PIPERUN_API_KEY, pipelineId, since, maxPages, offset, chunkSize);
    console.log(`[sync-piperun] Pipeline ${pipelineId} offset=${offset} chunk=${chunkSize}: ${allDeals.length} deals fetched`);

    const counters = { updated: 0, created: 0, skippedNoData: 0, stagnantStarted: 0, stagnantRescued: 0, skippedUnchanged: 0 };

    for (const deal of allDeals) {
      try {
        await processDeal(supabase, deal, counters);
      } catch (e) {
        console.error(`[sync-piperun] Deal error:`, e);
      }
    }

    console.log(`[sync-piperun] Pipeline ${pipelineId}: updated=${counters.updated}, created=${counters.created}, skipped_no_email=${counters.skippedNoData}, skipped_unchanged=${counters.skippedUnchanged}`);
    return new Response(JSON.stringify({
      success: true,
      synced: counters.updated,
      created: counters.created,
      skipped_no_email: counters.skippedNoData,
      skipped_unchanged: counters.skippedUnchanged,
      total_deals: allDeals.length,
      pipeline_id: pipelineId,
      stagnant_started: counters.stagnantStarted,
      stagnant_rescued: counters.stagnantRescued,
    }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[sync-piperun] Error:", err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
