import { PIPELINES } from "./piperun-field-map.ts";

// A Regra de Ouro da organização não mescla contatos: ela apenas impede que
// outro contato da mesma empresa abra um atendimento paralelo em Vendas.
export type OrganizationVendasDeal = {
  piperun_deal_id: string;
  lead_id: string | null;
  company_id: string;
  owner_id: number | null;
  owner_name: string | null;
  stage_id: number | null;
  stage_name: string | null;
  status: string;
  pipeline_id: number;
  is_deleted: boolean | null;
  piperun_created_at: string | null;
  created_at: string;
};

type SelectionOptions = {
  excludeLeadId?: string | null;
  excludeDealId?: string | number | null;
};

export function selectOrganizationOpenVendasDeal<T extends OrganizationVendasDeal>(
  rows: T[],
  opts: SelectionOptions = {},
): T | null {
  const excludedLead = String(opts.excludeLeadId ?? "").trim();
  const excludedDeal = String(opts.excludeDealId ?? "").trim();
  return rows
    .filter((d) => Number(d.pipeline_id) === PIPELINES.VENDAS)
    .filter((d) => String(d.status).toLowerCase() === "aberta")
    .filter((d) => d.is_deleted !== true)
    .filter((d) => !excludedLead || String(d.lead_id ?? "") !== excludedLead)
    .filter((d) => !excludedDeal || String(d.piperun_deal_id) !== excludedDeal)
    .sort((a, b) => String(a.piperun_created_at ?? a.created_at).localeCompare(String(b.piperun_created_at ?? b.created_at)))[0] ?? null;
}

// deno-lint-ignore no-explicit-any
type SupabaseLike = any;

export async function loadOrganizationOpenVendasDeal(
  supabase: SupabaseLike,
  opts: SelectionOptions & { companyId?: number | null; companyUuid?: string | null; leadIdForCompany?: string | null },
): Promise<{ deal: OrganizationVendasDeal | null; fetched_ok: boolean }> {
  let companyId = Number(opts.companyId);
  const companyUuid = String(opts.companyUuid ?? "").trim();
  try {
    if ((!Number.isInteger(companyId) || companyId <= 0) && !companyUuid && opts.leadIdForCompany) {
      const leadResult = await supabase
        .from("lia_attendances")
        .select("empresa_piperun_id")
        .eq("id", opts.leadIdForCompany)
        .is("merged_into", null)
        .maybeSingle();
      if (leadResult.error) return { deal: null, fetched_ok: false };
      companyId = Number(leadResult.data?.empresa_piperun_id);
    }
    if ((!Number.isInteger(companyId) || companyId <= 0) && !companyUuid) return { deal: null, fetched_ok: true };
    let companiesQuery = supabase
      .from("companies")
      .select("id")
      .is("merged_into", null);
    companiesQuery = companyUuid
      ? companiesQuery.eq("id", companyUuid)
      : companiesQuery.eq("piperun_company_id", companyId);
    const companiesResult = await companiesQuery;
    if (companiesResult.error) return { deal: null, fetched_ok: false };
    const companyIds = (companiesResult.data ?? []).map((c: { id: string }) => c.id).filter(Boolean);
    if (companyIds.length === 0) return { deal: null, fetched_ok: true };

    const dealsResult = await supabase
      .from("deals")
      .select("piperun_deal_id, lead_id, company_id, owner_id, owner_name, stage_id, stage_name, status, pipeline_id, is_deleted, piperun_created_at, created_at")
      .in("company_id", companyIds)
      .eq("pipeline_id", PIPELINES.VENDAS)
      .eq("status", "aberta")
      .order("piperun_created_at", { ascending: true, nullsFirst: false })
      .limit(200);
    if (dealsResult.error) return { deal: null, fetched_ok: false };
    return { deal: selectOrganizationOpenVendasDeal(dealsResult.data ?? [], opts), fetched_ok: true };
  } catch {
    return { deal: null, fetched_ok: false };
  }
}
