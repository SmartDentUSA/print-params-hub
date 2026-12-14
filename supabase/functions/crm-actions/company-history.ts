import { canAccessDeal, type Actor } from "./rules.ts";

type Deal = { id: string; lead_id: string | null; company_id: string | null; owner_id: number | null; owner_name: string | null; is_deleted?: boolean | null; [key: string]: unknown };
/** Company membership never merges people or grants access to another seller's deal. */
export function companyHistoryScope(actor: Actor, companyId: string, rows: Deal[]) {
  const members = rows.filter((d) => d.company_id === companyId);
  const deals = members.filter((d) => !d.is_deleted && canAccessDeal(actor, d));
  const blockedLeads = new Set(members.filter((d) => !canAccessDeal(actor, d)).map((d) => d.lead_id));
  const leadIds = [...new Set(deals.map((d) => d.lead_id).filter((id): id is string => !!id && !blockedLeads.has(id)))];
  return { deals, leadIds };
}

export async function loadCompanyHistory(sb: any, actor: Actor, deal: { company_id: string | null }) {
  if (!deal.company_id) return null;
  const companyId = deal.company_id;
  const [companyResult, dealsResult] = await Promise.all([
    sb.from("companies").select("id, nome, cnpj").eq("id", companyId).maybeSingle(),
    sb.from("deals").select("id, piperun_deal_id, lead_id, company_id, owner_id, owner_name, deal_title, pipeline_name, stage_name, status, value, piperun_created_at, created_at, closed_at, is_deleted")
      .eq("company_id", companyId).order("piperun_created_at", { ascending: false, nullsFirst: false }).limit(501),
  ]);
  if (companyResult.error || dealsResult.error) throw new Error("Não foi possível carregar o histórico da organização.");
  const scope = companyHistoryScope(actor, companyId, dealsResult.data ?? []);
  const [contactsResult, eventsResult] = scope.leadIds.length ? await Promise.all([
    sb.from("lia_attendances").select("id, nome, email, telefone_normalized").in("id", scope.leadIds).is("merged_into", null),
    sb.from("lead_activity_log").select("id, lead_id, event_type, entity_name, event_timestamp, source_channel, event_data")
      .in("lead_id", scope.leadIds).not("event_type", "in", "(crm_deal_snapshot,field_enriched,lead_ingested,duplicate_deal_quarantined)")
      .order("event_timestamp", { ascending: false }).limit(201),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  if (contactsResult.error || eventsResult.error) throw new Error("Não foi possível carregar as interações da organização.");
  const canonicalIds = new Set((contactsResult.data ?? []).map((c: any) => c.id));
  return {
    company: companyResult.data,
    deals: scope.deals.slice(0, 500), contacts: contactsResult.data ?? [],
    events: (eventsResult.data ?? []).filter((e: any) => canonicalIds.has(e.lead_id)).slice(0, 200),
    limited: (dealsResult.data?.length ?? 0) > 500 || (eventsResult.data?.length ?? 0) > 200,
  };
}
