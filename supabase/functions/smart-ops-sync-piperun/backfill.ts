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
  if (i < 0) return [...rows, snapshot];
  const before = rows[i];
  const oldTime = Date.parse(String(before.updated_at ?? ""));
  const newTime = Date.parse(String(snapshot.updated_at ?? ""));
  // An older/unversioned snapshot can enrich missing fields, but cannot regress saved status.
  const older = Number.isFinite(oldTime) && (!Number.isFinite(newTime) || newTime < oldTime);
  rows[i] = older ? mergeHistoryValue(snapshot, before) : mergeHistoryValue(before, snapshot);
  return rows;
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
