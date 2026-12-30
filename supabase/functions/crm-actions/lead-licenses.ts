// Licenças RMS (exocad DentalCAD e exoplan) de um lead, para a ficha do lead.
// Administrador vê qualquer lead; vendedor só o lead que tem negócio na carteira dele.
// Os dados vêm da leitura única `stripe_lead_licenses` (mesma base do BI Stripe); nada é gravado aqui.
import { z } from "npm:zod@3.23.8";
import { canAccessDeal, type Actor, type DealOwner } from "./rules.ts";

// deno-lint-ignore no-explicit-any
type Deps = { sb: any; HttpError: new (msg: string, status?: number) => Error; parse: <T>(s: z.ZodType<T>, d: unknown) => T;
  canonicalLeadId: (id: string | null) => Promise<string | null> };

const Input = z.object({ lead_id: z.string().uuid() });

/** O vendedor vê as licenças quando algum negócio (não excluído) do lead é dele; administrador sempre. */
export function canSeeLeadLicenses(actor: Actor, deals: Array<DealOwner & { is_deleted?: boolean | null }>): boolean {
  if (actor.isAdmin) return true;
  return deals.some((d) => d.is_deleted !== true && canAccessDeal(actor, d));
}

const ADMIN_ONLY_KEYS = ["customer_id", "checkout_id", "invoice_id", "assinatura_id", "lead_id", "canonical_lead"] as const;

/** Identificadores internos da Stripe e do cadastro ficam só para administrador. */
export function redactLicenses<T extends { units?: unknown; payments?: unknown }>(out: T, isAdmin: boolean): T {
  if (isAdmin) return out;
  const strip = (rows: unknown) => (Array.isArray(rows) ? rows : []).map((r) => {
    const c: Record<string, unknown> = { ...(r as Record<string, unknown>) };
    for (const k of [...ADMIN_ONLY_KEYS, "subscription_id"]) delete c[k];
    return c;
  });
  return { ...out, units: strip(out.units), payments: strip(out.payments) };
}

export function leadLicensesActions({ sb, HttpError, parse, canonicalLeadId }: Deps) {
  // deno-lint-ignore no-explicit-any
  return async function actionLeadLicenses(ctx: any, data: unknown) {
    const { lead_id } = parse(Input, data);
    const canonical = await canonicalLeadId(lead_id);
    // mesma resposta para lead inexistente e lead fora da carteira
    const notFound = new HttpError("Lead não encontrado.", 404);
    if (!canonical) throw notFound;
    if (!ctx.actor.isAdmin) {
      const { data: deals, error } = await sb.from("deals").select("owner_id, owner_name, is_deleted").in("lead_id", [...new Set([canonical, lead_id])]);
      if (error) throw new HttpError("Não foi possível conferir a carteira agora. Tente novamente.", 503);
      if (!canSeeLeadLicenses(ctx.actor, deals ?? [])) throw notFound;
    }
    const { data: lic, error } = await sb.rpc("stripe_lead_licenses", { p_lead: canonical });
    if (error) {
      console.error("[crm-actions] licenças RMS", error.message);
      throw new HttpError("Não foi possível ler as licenças agora. Tente novamente.", 503);
    }
    // nomes dos vendedores definidos na ferramenta Stripe (código → nome)
    const units = Array.isArray(lic?.units) ? lic.units : [];
    const codes = [...new Set(units.map((u: { stripe_seller_id?: string | null }) => u.stripe_seller_id).filter(Boolean))];
    if (codes.length) {
      const { data: vend } = await sb.from("omie_vendedores").select("codigo, nome_omie, nome_piperun").in("codigo", codes);
      const names = new Map((vend ?? []).map((v: { codigo: string; nome_omie: string | null; nome_piperun: string | null }) => [String(v.codigo), v.nome_omie || v.nome_piperun || null]));
      for (const u of units) u.vendedor_nome = u.stripe_seller_id ? names.get(String(u.stripe_seller_id)) ?? null : null;
    }
    return { licenses: redactLicenses({ units, payments: Array.isArray(lic?.payments) ? lic.payments : [] }, ctx.actor.isAdmin) };
  };
}
