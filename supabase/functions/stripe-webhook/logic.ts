// Regras puras do webhook da Stripe (sem rede nem banco), para serem testadas isoladamente.
// deno-lint-ignore-file no-explicit-any

export interface PriceMapRow { price_id: string; product_id: string; family: string; offer: string }
export interface LineProduct { name: string | null; price_id: string | null; product_id: string | null; qty: number | null; amount: number | null }
export type ChargeType = "ativacao" | "primeira_mensalidade" | "renovacao" | "trial_zero" | "desconhecido";

function refId(v: any): string | null {
  if (typeof v === "string") return v || null;
  if (v && typeof v === "object" && typeof v.id === "string") return v.id || null;
  return null;
}

function money(cents: unknown): number | null {
  return typeof cents === "number" && Number.isFinite(cents) ? Number((cents / 100).toFixed(2)) : null;
}

function linesOf(obj: any): any[] {
  for (const c of [obj?.line_items?.data, obj?.lines?.data, obj?.items?.data]) if (Array.isArray(c)) return c;
  return [];
}

/** Linhas do evento com preço e produto: caminho moderno (pricing.price_details) primeiro, legado (price/plan) aceito. */
export function lineProducts(obj: any): LineProduct[] {
  return linesOf(obj).map((li: any) => ({
    name: li?.description ?? li?.price?.nickname ?? li?.price?.product?.name ?? null,
    price_id: li?.pricing?.price_details?.price || refId(li?.price) || refId(li?.plan),
    product_id: li?.pricing?.price_details?.product || refId(li?.price?.product) || refId(li?.plan?.product),
    qty: typeof li?.quantity === "number" ? li.quantity : null,
    amount: money(li?.amount_total) ?? money(li?.amount) ?? money(li?.price?.unit_amount),
  }));
}

export function subscriptionIdOf(eventType: string, obj: any): string | null {
  if (eventType.startsWith("customer.subscription")) return refId(obj?.id);
  return refId(obj?.parent?.subscription_details?.subscription) ?? refId(obj?.subscription);
}

export function customerIdOf(obj: any): string | null {
  return refId(obj?.customer);
}

export function chargeType(offer: string | null | undefined, billingReason: string | null | undefined, amountPaid: number | null | undefined): ChargeType {
  if (!offer || amountPaid == null) return "desconhecido";
  if (offer === "ativacao") return "ativacao";
  if (offer !== "mensalidade") return "desconhecido";
  if (amountPaid === 0) return "trial_zero";
  if (billingReason === "subscription_create") return "primeira_mensalidade";
  if (billingReason === "subscription_cycle") return "renovacao";
  return "desconhecido";
}

/** Campos normalizados de uma cobrança (invoice.*). Preço fora do mapa, ou linhas com preços diferentes, ficam como desconhecido. */
export function invoiceFields(eventType: string, obj: any, map: PriceMapRow[]): Record<string, unknown> {
  if (!eventType.startsWith("invoice.")) return {};
  const lines = lineProducts(obj);
  const prices = [...new Set(lines.map((l) => l.price_id))];
  const products = [...new Set(lines.map((l) => l.product_id))];
  const priceId = prices.length === 1 ? prices[0] : null;
  const productId = products.length === 1 ? products[0] : null;
  const hit = priceId && productId ? map.find((m) => m.price_id === priceId && m.product_id === productId) ?? null : null;
  const out: Record<string, unknown> = {
    stripe_invoice_id: refId(obj?.id),
    billing_reason: obj?.billing_reason ?? null,
    price_id: priceId,
    product_id: productId,
    product_family: hit?.family ?? null,
    offer: hit?.offer ?? null,
  };
  if (eventType !== "invoice.paid") return out;
  const paid = money(obj?.amount_paid);
  const discounts: any[] = Array.isArray(obj?.total_discount_amounts) ? obj.total_discount_amounts : [];
  const paidAt = obj?.status_transitions?.paid_at;
  return {
    ...out,
    charge_type: chargeType(hit?.offer, obj?.billing_reason, paid),
    nominal_amount: money(obj?.subtotal),
    discount: Number(discounts.reduce((s, d) => s + (money(d?.amount) ?? 0), 0).toFixed(2)),
    paid_at: typeof paidAt === "number" ? new Date(paidAt * 1000).toISOString() : null,
  };
}

/** Chave do registro no histórico: a cobrança (invoice.id) para pagamento de fatura; o próprio evento para os demais. */
export function activityDedupeKey(eventType: string, eventId: string, obj: any): string {
  const invoiceId = eventType === "invoice.paid" ? refId(obj?.id) : null;
  return invoiceId ? `invoice:${invoiceId}` : `event:${eventId}`;
}

/** Evento mais antigo que o último aplicado não altera o estado atual da assinatura. */
export function shouldApplySubscriptionState(eventCreatedSec: number | null | undefined, lastEventAt: string | null | undefined): boolean {
  if (!lastEventAt) return true;
  const last = Date.parse(lastEventAt);
  if (!Number.isFinite(last) || typeof eventCreatedSec !== "number") return true;
  return eventCreatedSec * 1000 >= last;
}

export type LeadDecision =
  | { action: "use"; leadId: string }
  | { action: "review"; reason: string }
  | { action: "none" };

/** Resultado da busca por ID exato da Stripe: usa só lead único; conflito ou candidato inválido vai para revisão. */
export function decideLeadFromIds(res: any): LeadDecision {
  const status = res?.status;
  if (status === "unique" && typeof res?.lead_id === "string" && /^[0-9a-f-]{36}$/i.test(res.lead_id)) return { action: "use", leadId: res.lead_id };
  if (status === "conflict" || status === "review") return { action: "review", reason: String(res?.reason ?? status) };
  return { action: "none" };
}

/** Só checkout concluído e mensalidade paga geram aviso; ciclo de vida e falha nunca avisam. */
export function paymentNoticeKind(eventType: string, obj: any): "ativacao" | "mensalidade" | null {
  if (eventType === "checkout.session.completed") return "ativacao";
  if (eventType === "invoice.paid" && (obj?.subscription || obj?.parent?.subscription_details)) return "mensalidade";
  return null;
}

export type RmsFamily = "dentalcad" | "exoplan";

/** Família pelo nome do produto (mesma regra do banco, `stripe_family_of`): vazio ou outro produto nunca vira família. */
export function familyOfName(raw: string | null | undefined): RmsFamily | null {
  const t = (raw ?? "").trim().toLowerCase();
  if (!t) return null;
  if (/exoplan|guide[ _]creator/.test(t)) return "exoplan";
  if (/dentalcad|exocad|ultimate (lab )?bundle/.test(t)) return "dentalcad";
  return null;
}

export interface UnitLite { id: string; charge_kind: string | null; product_name: string | null; stripe_customer_id: string | null }
export type MensalidadeDecision =
  | { action: "mark"; ids: string[] }
  | { action: "placeholder"; existingId: string | null }
  | { action: "skip"; reason: "sem_valor_pago" | "familia_desconhecida" | "unidade_indeterminada" };

/**
 * Quais unidades recebem a marca de mensalidade paga. Cobrança a zero (trial) nunca marca; só unidades da mesma família;
 * com mais de uma unidade da família, só a do mesmo cliente Stripe. Sem unidade de ativação da família, usa um único
 * marcador de mensalidade por cliente (reaproveita o existente em vez de criar outro a cada cobrança).
 */
export function decideMensalidade(units: UnitLite[], charge: { family: RmsFamily | null; customerId: string | null; amountPaid: number | null }): MensalidadeDecision {
  if (charge.amountPaid == null || !(charge.amountPaid > 0)) return { action: "skip", reason: "sem_valor_pago" };
  if (!charge.family) return { action: "skip", reason: "familia_desconhecida" };
  const sameFamily = units.filter((u) => familyOfName(u.product_name) === charge.family);
  const activations = sameFamily.filter((u) => (u.charge_kind ?? "ativacao") !== "mensalidade");
  if (activations.length) {
    const exact = charge.customerId ? activations.filter((u) => u.stripe_customer_id === charge.customerId) : [];
    if (exact.length) return { action: "mark", ids: exact.map((u) => u.id) };
    if (activations.length === 1) return { action: "mark", ids: [activations[0].id] };
    return { action: "skip", reason: "unidade_indeterminada" };
  }
  const markers = units.filter((u) => u.charge_kind === "mensalidade" && !!charge.customerId && u.stripe_customer_id === charge.customerId);
  return { action: "placeholder", existingId: markers[0]?.id ?? null };
}
