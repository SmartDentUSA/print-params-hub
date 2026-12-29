import { normalizeBrazilianPhone } from "../_shared/phone-normalize.ts";
import { normalizePiperunActivities, activityTimestamp } from "../_shared/piperun-activity-normalizer.ts";

type Row = Record<string, any>;
const key = (v: any) => v && typeof v === "object" ? String(v.id ?? v.deal_id ?? v.item_id ?? "") : "";

/** Missing/empty provider fields never erase saved history. Keyed arrays are additive. */
export function mergeHistoryValue(old: any, incoming: any): any {
  if (incoming == null || incoming === "") return old ?? incoming;
  if (Array.isArray(incoming)) {
    const out = Array.isArray(old) ? [...old] : [];
    for (const value of incoming) {
      const k = key(value);
      const i = k ? out.findIndex((v) => key(v) === k) : out.findIndex((v) => JSON.stringify(v) === JSON.stringify(value));
      if (i < 0) out.push(value);
      else out[i] = mergeHistoryValue(out[i], value);
    }
    return out;
  }
  if (typeof incoming === "object") {
    const out = old && typeof old === "object" && !Array.isArray(old) ? { ...old } : {};
    for (const [k, v] of Object.entries(incoming)) out[k] = mergeHistoryValue(out[k], v);
    return out;
  }
  return incoming;
}

export function appendHistory(history: unknown, snapshot: Row): Row[] {
  const rows: Row[] = Array.isArray(history) ? [...history] : [];
  const i = rows.findIndex((r) => String(r?.deal_id) === String(snapshot.deal_id));
  // In front: triggers and readers treat the last element as the lead's latest movement.
  if (i < 0) return [snapshot, ...rows];
  const before = rows[i];
  const oldTime = Date.parse(String(before.updated_at ?? ""));
  const newTime = Date.parse(String(snapshot.updated_at ?? ""));
  // An older/unversioned snapshot can enrich missing fields, but cannot regress saved status.
  const older = Number.isFinite(oldTime) && (!Number.isFinite(newTime) || newTime < oldTime);
  rows[i] = older ? mergeHistoryValue(snapshot, before) : mergeHistoryValue(before, snapshot);
  return rows;
}

/** PipeRun throttled a read: the deal goes back to the queue without losing an attempt. */
export class RateLimitedError extends Error {
  constructor() { super("piperun_429"); }
}

const plainName = (v: unknown) =>
  String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();

/** Full names only: a single shared first name never identifies a person. */
export function samePersonName(a: unknown, b: unknown): boolean {
  const x = plainName(a);
  return x.includes(" ") && x === plainName(b);
}

export type DealIdentity = {
  dealId: string; personId: number | null; companyId: number | null; hash: string | null;
  personName?: string | null; personEmail?: string | null; companyEmail?: string | null; phone?: string | null;
};

const LEAD_COLS = "id,nome,email,source,pessoa_piperun_id,empresa_piperun_id,merged_into";

async function rows(q: any): Promise<Row[]> {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data ?? [];
}

/** Follows merged_into up to the current record. */
async function canonical(db: any, id: string | null | undefined): Promise<Row | null> {
  for (let hop = 0; id && hop < 6; hop++) {
    const [lead] = await rows(db.from("lia_attendances").select(LEAD_COLS).eq("id", id).limit(1));
    if (!lead) return null;
    if (!lead.merged_into) return lead;
    id = lead.merged_into;
  }
  return null;
}

/** Proof by code: existing deal link, deal ID, PipeRun person ID/hash. Needs no contact data. */
export async function findLeadByCodes(db: any, who: DealIdentity): Promise<Row | null> {
  const [deal] = await rows(db.from("deals").select("lead_id").eq("piperun_deal_id", who.dealId).limit(1));
  const linked = await canonical(db, deal?.lead_id);
  if (linked) return linked;
  // Includes merged records: they may still hold the unique deal code.
  const [byDeal] = await rows(db.from("lia_attendances").select("id").eq("piperun_id", who.dealId).limit(1));
  const owner = await canonical(db, byDeal?.id);
  if (owner) return owner;
  for (const [column, value] of [["pessoa_piperun_id", who.personId], ["pessoa_hash", who.hash]] as const) {
    if (!value) continue;
    const [lead] = await rows(db.from("lia_attendances").select(LEAD_COLS).eq(column, value).is("merged_into", null)
      .order("created_at", { ascending: true }).limit(1));
    if (lead) return lead;
  }
  return null;
}

/** Contact evidence. Sharing a company, phone or company e-mail alone never joins people. */
export async function findLeadByContact(db: any, who: DealIdentity): Promise<Row | null> {
  const open = (column: string, value: unknown) =>
    rows(db.from("lia_attendances").select(LEAD_COLS).eq(column, value).is("merged_into", null).order("created_at", { ascending: true }).limit(20));
  const compatible = (l: Row) => !l.pessoa_piperun_id || !who.personId || Number(l.pessoa_piperun_id) === who.personId;
  if (who.personId) {
    if (who.personEmail) {
      const { data: id, error } = await db.rpc("find_lead_id_by_email_ci", { p_email: who.personEmail, p_exclude_id: null });
      if (error) throw new Error(error.message);
      const lead = await canonical(db, id);
      // PipeRun has duplicate person records: same personal e-mail and full name is the same person.
      if (lead && (compatible(lead) || samePersonName(lead.nome, who.personName))) return lead;
    }
    if (who.phone) return (await open("telefone_normalized", who.phone)).find((l) => compatible(l) && samePersonName(l.nome, who.personName)) ?? null;
    return null;
  }
  if (!who.companyId) return null;
  const sameCompany = (await open("empresa_piperun_id", who.companyId)) as Row[];
  const mail = who.companyEmail?.toLowerCase();
  return sameCompany.find((l) => mail && String(l.email ?? "").toLowerCase() === mail)
    ?? sameCompany.find((l) => !l.pessoa_piperun_id && !l.email && l.source === "piperun") // record opened by another person-less deal
    ?? null;
}

/** Audit only: no letters, concatenated numbers, or assumed Brazilian prefix for explicit foreign numbers. */
export function checkedPhone(raw: unknown): string | null {
  const value = String(raw ?? "").trim();
  if (!value || /[a-zA-Z/@;,]|\s(?:e|ou)\s/i.test(value)) return null;
  if ((value.match(/\+/g) ?? []).length > 1 || /\d\s*\/\s*\d/.test(value)) return null;
  if (value.startsWith("+") && !value.startsWith("+55")) return /^\+[1-9]\d{7,14}$/.test(value.replace(/[\s().-]/g, "")) ? value.replace(/[\s().-]/g, "") : null;
  const normalized = normalizeBrazilianPhone(value);
  if (normalized?.startsWith("+55") && !/^\+55[1-9]\d(?:[2-5]\d{7}|9\d{8})$/.test(normalized)) return null;
  return normalized && /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : null;
}

export function historyTimeline(leadId: string, deal: Row): Row[] {
  const rows: Row[] = normalizePiperunActivities(leadId, deal.activities);
  for (const note of Array.isArray(deal.notes) ? deal.notes : []) {
    const timestamp = activityTimestamp({ created_at: note.created_at });
    if (!note.id || !timestamp) continue; // Never fabricate a historical event date.
    rows.push({ lead_id: leadId, event_type: "crm_activity", entity_type: "piperun_note", entity_id: String(note.id),
      entity_name: "Nota do PipeRun", event_timestamp: timestamp, source_channel: "crm",
      event_data: { kind: "nota", kind_label: "Nota", title: "Nota do PipeRun", comment: String(note.text ?? "").replace(/<[^>]*>/g, " "),
        original_html: note.text, owner: note.user_name, deal_id: deal.id, fonte: "piperun", dedupe_key: `note:${note.id}` } });
  }
  return rows;
}

/** Attachments and proposal PDFs to copy before PipeRun goes away. Only PipeRun hosts. */
export function dealFiles(deal: Row): Row[] {
  const files: Row[] = Array.isArray(deal.files) ? deal.files : [];
  const list = files.map((f) => ({ key: `file:${f.id}`, name: f.name, url: f.url_resource || f.url, at: f.created_at }));
  for (const p of Array.isArray(deal.proposals) ? deal.proposals : []) {
    if (p?.url && !list.some((f) => String(f.url).includes(`/proposal-document/${p.id}/`)))
      list.push({ key: `proposal:${p.id}`, name: `${p.name || p.id}.pdf`, url: p.url, at: p.created_at });
  }
  return list.filter((f) => /^https:\/\/([a-z0-9-]+\.)*pipe\.run\//i.test(String(f.url ?? ""))).map((f) => ({
    file_key: f.key, piperun_deal_id: String(deal.id), file_name: String(f.name || f.key).slice(0, 200), url: f.url,
    source_created_at: activityTimestamp({ created_at: f.at }) ?? null,
  }));
}

/** Optimistic compare-and-set: concurrent updates cannot lose another deal's history. */
export async function saveBackfill(db: any, leadId: string, snapshot: Row, deal: Row): Promise<void> {
  // Some old proposals exist only in deals, not yet in the lead history.
  const { data: stored, error: storedError } = await db.from("deals").select("proposals,notes_text").eq("piperun_deal_id", String(snapshot.deal_id)).maybeSingle();
  if (storedError) throw new Error(storedError.message);
  const complete = mergeHistoryValue(stored ?? {}, snapshot);
  let saved = false;
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: lead, error: readError } = await db.from("lia_attendances").select("id,piperun_deals_history,updated_at").eq("id", leadId).is("merged_into", null).single();
    if (readError || !lead) throw new Error(readError?.message ?? "lead_nao_canonico");
    const history = appendHistory(lead.piperun_deals_history, complete);
    // Compare the row version, not the entire history (large JSON would exceed URL limits).
    const q = db.from("lia_attendances").update({ piperun_deals_history: history }).eq("id", leadId).is("merged_into", null).eq("updated_at", lead.updated_at);
    const { data, error } = await q.select("id");
    if (error) throw new Error(error.message);
    if (data?.length) { saved = true; break; }
  }
  if (!saved) throw new Error("historico_concorrente_tente_novamente");
  const { error } = await db.rpc("fn_sync_normalized_from_lead", { p_lead_id: leadId });
  if (error) throw new Error(error.message);
  const files = dealFiles(deal);
  if (files.length) {
    const { error: fileError } = await db.from("piperun_file_archive").upsert(files, { onConflict: "file_key", ignoreDuplicates: true });
    if (fileError) throw new Error(fileError.message);
  }
  const rows = historyTimeline(leadId, deal);
  // Entity type + ID prevents a note and an activity with the same numeric ID colliding.
  for (const type of ["piperun_activity", "piperun_note"]) {
    const subset = rows.filter((r) => r.entity_type === type);
    if (!subset.length) continue;
    const { data, error: e } = await db.from("lead_activity_log").select("entity_id").eq("lead_id", leadId)
      .eq("entity_type", type).eq("event_type", "crm_activity").in("entity_id", subset.map((r) => r.entity_id));
    if (e) throw new Error(e.message);
    const have = new Set((data ?? []).map((r: Row) => String(r.entity_id)));
    const missing = subset.filter((r) => !have.has(r.entity_id));
    if (missing.length) {
      const { error: insertError } = await db.from("lead_activity_log").insert(missing);
      if (insertError) throw new Error(insertError.message);
    }
  }
}
