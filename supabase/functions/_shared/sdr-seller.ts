/** Quem atende o contato depois do cadastro oficial: sempre o dono do negócio aberto no Funil de vendas, nunca um dono antigo do cadastro. */
export const VENDAS_PIPELINE = 18784;
export type AssignedSeller = { id: string; nome_completo: string; email: string | null; whatsapp_number: string | null; piperun_owner_id: string | number | null };
// deno-lint-ignore no-explicit-any
export type AssignedDeal = any;
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Membro ativo da equipe que é dono do negócio: pelo código do dono; pelo nome só quando o negócio não tem código. Distribuidor de leads não é vendedor. */
export function sellerForDeal(deal: { owner_id?: unknown; owner_name?: unknown } | null, members: AssignedSeller[]): AssignedSeller | null {
  if (!deal) return null;
  const code = String(deal.owner_id ?? "").trim();
  const hit = code ? members.find((m) => String(m.piperun_owner_id ?? "") === code) : members.find((m) => norm(m.nome_completo) === norm(deal.owner_name));
  return hit && !/distribuidor/i.test(hit.nome_completo) ? hit : null;
}

/**
 * Espera o CRM terminar a distribuição (Regra de Ouro) e devolve o negócio aberto do Funil de vendas com o seu dono.
 * O negócio só vale quando aparece igual em duas leituras seguidas: logo após o cadastro o lead ainda pode mostrar o dono e o negócio anteriores.
 */
// deno-lint-ignore no-explicit-any
export async function assignedSeller(sb: any, leadId: string, opts: { tries?: number; waitMs?: number } = {}): Promise<{ seller: AssignedSeller | null; deal: AssignedDeal | null }> {
  const tries = opts.tries ?? 8, waitMs = opts.waitMs ?? 3000;
  const cols = "id, nome_completo, email, whatsapp_number, piperun_owner_id";
  const { data: members } = await sb.from("team_members").select(cols).eq("ativo", true);
  let prev: string | null = null, last: AssignedDeal | null = null;
  for (let i = 0; i < tries; i++) {
    await new Promise((r) => setTimeout(r, waitMs));
    const { data: deals } = await sb.from("deals").select("id, piperun_deal_id, lead_id, owner_id, owner_name, deal_title, status, pipeline_id, product").eq("lead_id", leadId).eq("status", "aberta").eq("pipeline_id", VENDAS_PIPELINE).order("created_at", { ascending: false }).limit(1);
    const top = deals?.[0] ?? null;
    const key = top ? `${top.piperun_deal_id}:${top.owner_id ?? top.owner_name}` : null;
    if (top && key === prev) {
      const seller = sellerForDeal(top, (members ?? []) as AssignedSeller[]);
      if (seller) return { seller, deal: top };
    }
    prev = key; last = top;
  }
  // Sem negócio no Funil de vendas (ou dono fora da equipe): cai no dono do cadastro, sem negócio — quem chama encaminha sem prometer reunião.
  const { data: lead } = await sb.from("lia_attendances").select("proprietario_lead_crm, piperun_owner_id").eq("id", leadId).is("merged_into", null).maybeSingle();
  const seller = sellerForDeal(last, (members ?? []) as AssignedSeller[]) ?? sellerForDeal({ owner_id: lead?.piperun_owner_id, owner_name: lead?.proprietario_lead_crm }, (members ?? []) as AssignedSeller[]);
  return { seller, deal: seller && last && sellerForDeal(last, [seller]) ? last : null };
}
