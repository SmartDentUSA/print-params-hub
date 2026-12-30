import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  activityDedupeKey, chargeType, customerIdOf, decideLeadFromIds, decideMensalidade, familyOfName, invoiceFields, lineProducts, paymentNoticeKind,
  shouldApplySubscriptionState, subscriptionIdOf, type PriceMapRow,
} from "./logic.ts";

const MAP: PriceMapRow[] = [
  { price_id: "price_dcm", product_id: "prod_dcm", family: "dentalcad", offer: "mensalidade" },
  { price_id: "price_dca", product_id: "prod_dca", family: "dentalcad", offer: "ativacao" },
  { price_id: "price_exm", product_id: "prod_exm", family: "exoplan", offer: "mensalidade" },
];
const modern = (price: string, product: string, over: Record<string, unknown> = {}) => ({
  id: "in_1", customer: "cus_1", billing_reason: "subscription_cycle", amount_paid: 119900, subtotal: 119900, total_discount_amounts: [],
  status_transitions: { paid_at: 1796000000 }, parent: { subscription_details: { subscription: "sub_1" } },
  lines: { data: [{ description: "linha", quantity: 1, amount: 119900, pricing: { price_details: { price, product } } }] }, ...over,
});

Deno.test("IDs modernos de preço e produto são lidos da linha", () => {
  assertEquals(lineProducts(modern("price_dcm", "prod_dcm")), [{ name: "linha", price_id: "price_dcm", product_id: "prod_dcm", qty: 1, amount: 1199 }]);
});

Deno.test("caminho legado (price/plan) continua aceito", () => {
  const obj = { lines: { data: [{ price: { id: "price_exm", product: "prod_exm", unit_amount: 34900 }, quantity: 1 }] }, subscription: "sub_9" };
  assertEquals(lineProducts(obj)[0].price_id, "price_exm");
  assertEquals(lineProducts({ lines: { data: [{ plan: { id: "price_exm", product: { id: "prod_exm" } } }] } })[0].product_id, "prod_exm");
  assertEquals(subscriptionIdOf("invoice.paid", obj), "sub_9");
});

Deno.test("campos ausentes não quebram", () => {
  assertEquals(lineProducts({}), []);
  assertEquals(lineProducts(null), []);
  assertEquals(lineProducts({ lines: { data: null } }), []);
  assertEquals(subscriptionIdOf("invoice.paid", {}), null);
  assertEquals(customerIdOf({ customer: { id: "cus_x" } }), "cus_x");
  assertEquals(customerIdOf({}), null);
  const f = invoiceFields("invoice.paid", {}, MAP);
  assertEquals([f.stripe_invoice_id, f.product_family, f.charge_type, f.paid_at, f.discount], [null, null, "desconhecido", null, 0]);
});

Deno.test("classifica ativação, primeira mensalidade, renovação, trial zero e desconhecido", () => {
  assertEquals(chargeType("ativacao", "manual", 2577), "ativacao");
  assertEquals(chargeType("mensalidade", "subscription_create", 1199), "primeira_mensalidade");
  assertEquals(chargeType("mensalidade", "subscription_cycle", 349), "renovacao");
  assertEquals(chargeType("mensalidade", "subscription_create", 0), "trial_zero");
  assertEquals(chargeType("mensalidade", "subscription_update", 10), "desconhecido");
  assertEquals(chargeType(null, "subscription_cycle", 1199), "desconhecido");
});

Deno.test("cobrança normalizada: família, oferta, desconto real e data do pagamento", () => {
  const f = invoiceFields("invoice.paid", modern("price_dca", "prod_dca", { billing_reason: "manual", amount_paid: 257700, subtotal: 370000, total_discount_amounts: [{ amount: 112300 }] }), MAP);
  assertEquals([f.product_family, f.offer, f.charge_type, f.nominal_amount, f.discount], ["dentalcad", "ativacao", "ativacao", 3700, 1123]);
  assertEquals(f.paid_at, new Date(1796000000 * 1000).toISOString());
});

Deno.test("preço novo, produto trocado ou linhas mistas ficam como desconhecido", () => {
  assertEquals(invoiceFields("invoice.paid", modern("price_novo", "prod_dcm"), MAP).charge_type, "desconhecido");
  assertEquals(invoiceFields("invoice.paid", modern("price_dcm", "prod_exm"), MAP).product_family, null);
  const mixed = modern("price_dcm", "prod_dcm");
  mixed.lines.data.push({ description: "outra", quantity: 1, amount: 1, pricing: { price_details: { price: "price_exm", product: "prod_exm" } } });
  assertEquals(invoiceFields("invoice.paid", mixed, MAP).offer, null);
});

Deno.test("falha de cobrança não recebe tipo de pagamento; outros eventos não recebem campos de cobrança", () => {
  const f = invoiceFields("invoice.payment_failed", modern("price_dcm", "prod_dcm"), MAP);
  assertEquals("charge_type" in f, false);
  assertEquals(f.product_family, "dentalcad");
  assertEquals(invoiceFields("customer.subscription.updated", modern("price_dcm", "prod_dcm"), MAP), {});
});

Deno.test("mesma cobrança tem a mesma chave mesmo em eventos diferentes; demais usam o evento", () => {
  assertEquals(activityDedupeKey("invoice.paid", "evt_1", { id: "in_1" }), activityDedupeKey("invoice.paid", "evt_2", { id: "in_1" }));
  assertEquals(activityDedupeKey("invoice.paid", "evt_1", {}), "event:evt_1");
  assertEquals(activityDedupeKey("customer.subscription.updated", "evt_3", { id: "sub_1" }), "event:evt_3");
  assertEquals(activityDedupeKey("checkout.session.completed", "evt_4", { id: "cs_1", invoice: "in_1" }), "event:evt_4");
});

Deno.test("evento fora de ordem não altera o estado da assinatura", () => {
  assertEquals(shouldApplySubscriptionState(1796000000, null), true);
  assertEquals(shouldApplySubscriptionState(1796000000, new Date(1796000000 * 1000).toISOString()), true);
  assertEquals(shouldApplySubscriptionState(1796000000, new Date(1796000001 * 1000).toISOString()), false);
  assertEquals(shouldApplySubscriptionState(1796000100, new Date(1796000001 * 1000).toISOString()), true);
});

Deno.test("lead por ID: só único é usado; conflito e revisão não criam nem escolhem lead", () => {
  const id = "00000000-0000-0000-0000-000000000001";
  assertEquals(decideLeadFromIds({ status: "unique", lead_id: id }), { action: "use", leadId: id });
  assertEquals(decideLeadFromIds({ status: "conflict", reason: "leads_divergentes", lead_id: null }), { action: "review", reason: "leads_divergentes" });
  assertEquals(decideLeadFromIds({ status: "review", reason: "candidato_invalido" }), { action: "review", reason: "candidato_invalido" });
  assertEquals(decideLeadFromIds({ status: "none" }), { action: "none" });
  assertEquals(decideLeadFromIds({ status: "unique", lead_id: "x" }), { action: "none" });
  assertEquals(decideLeadFromIds(null), { action: "none" });
});

Deno.test("avisos: só checkout concluído e mensalidade paga; ciclo de vida e falha nunca", () => {
  assertEquals(paymentNoticeKind("checkout.session.completed", {}), "ativacao");
  assertEquals(paymentNoticeKind("invoice.paid", modern("price_dcm", "prod_dcm")), "mensalidade");
  assertEquals(paymentNoticeKind("invoice.paid", { id: "in_2" }), null);
  for (const t of ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted", "invoice.payment_failed"]) {
    assertEquals(paymentNoticeKind(t, modern("price_dcm", "prod_dcm")), null);
  }
});

Deno.test("família pelo nome: vazio ou outro produto nunca vira família", () => {
  assertEquals(familyOfName("Ativação e Implantação exoplan RMS + Guide Creator"), "exoplan");
  assertEquals(familyOfName("Exocad Ultimate Bundle (RMS) BRAZIL - Ativação e Implantação Inicial"), "dentalcad");
  assertEquals(familyOfName("assinatura_mensal_dentalcad_ultimate_lab_bundle_rms"), "dentalcad");
  assertEquals(familyOfName("RAYSHAPE Edge Mini"), null);
  assertEquals(familyOfName(""), null);
  assertEquals(familyOfName(null), null);
});

const U = (id: string, kind: string, product: string | null, cus: string | null) => ({ id, charge_kind: kind, product_name: product, stripe_customer_id: cus });
const DC = "Exocad Ultimate Bundle (RMS) BRAZIL - Ativação e Implantação Inicial";
const EX = "Ativação e Implantação exoplan RMS + Guide Creator";

Deno.test("trial a zero nunca marca mensalidade paga", () => {
  assertEquals(decideMensalidade([U("a", "ativacao", DC, "cus_1")], { family: "dentalcad", customerId: "cus_1", amountPaid: 0 }), { action: "skip", reason: "sem_valor_pago" });
  assertEquals(decideMensalidade([U("a", "ativacao", DC, "cus_1")], { family: "dentalcad", customerId: "cus_1", amountPaid: null }), { action: "skip", reason: "sem_valor_pago" });
});

Deno.test("mensalidade de uma família não marca unidade da outra", () => {
  const units = [U("dc", "ativacao", DC, "cus_1"), U("ex", "ativacao", EX, "cus_2")];
  assertEquals(decideMensalidade(units, { family: "exoplan", customerId: "cus_9", amountPaid: 349 }), { action: "mark", ids: ["ex"] });
  assertEquals(decideMensalidade(units, { family: "dentalcad", customerId: "cus_9", amountPaid: 1199 }), { action: "mark", ids: ["dc"] });
  assertEquals(decideMensalidade(units, { family: null, customerId: "cus_1", amountPaid: 1199 }), { action: "skip", reason: "familia_desconhecida" });
});

Deno.test("várias unidades da mesma família: só a do mesmo cliente Stripe; sem prova, nenhuma", () => {
  const units = [U("a", "ativacao", DC, "cus_1"), U("b", "ativacao", DC, "cus_2")];
  assertEquals(decideMensalidade(units, { family: "dentalcad", customerId: "cus_2", amountPaid: 1199 }), { action: "mark", ids: ["b"] });
  assertEquals(decideMensalidade(units, { family: "dentalcad", customerId: "cus_9", amountPaid: 1199 }), { action: "skip", reason: "unidade_indeterminada" });
});

Deno.test("sem unidade de ativação da família: um único marcador de mensalidade por cliente", () => {
  assertEquals(decideMensalidade([], { family: "dentalcad", customerId: "cus_1", amountPaid: 1199 }), { action: "placeholder", existingId: null });
  assertEquals(decideMensalidade([U("m", "mensalidade", null, "cus_1"), U("ex", "ativacao", EX, "cus_2")], { family: "dentalcad", customerId: "cus_1", amountPaid: 1199 }),
    { action: "placeholder", existingId: "m" });
  assertEquals(decideMensalidade([U("m", "mensalidade", null, "cus_7")], { family: "dentalcad", customerId: "cus_1", amountPaid: 1199 }), { action: "placeholder", existingId: null });
});
