import { test } from "node:test";
import assert from "node:assert/strict";
import { familyTotals, isRealStripePurchase, monthRange, sourceLabel, subscriptionCounts, timelineDedupeKey, type BiOverview, type BiTypeRow } from "./stripeBi";

const row = (family: string, charge_type: string, invoices: number, amount_paid: number, nominal = amount_paid, discount = 0): BiTypeRow =>
  ({ family, charge_type, invoices, amount_paid, nominal_amount: nominal, discount_amount: discount, with_checkout: 0 });

  // números de dezembro/2026 informados pelo dono
  const dez = [
    row("dentalcad", "ativacao", 7, 18038.98, 25900, 7861.02), row("dentalcad", "primeira_mensalidade", 10, 11990), row("dentalcad", "renovacao", 55, 65945),
    row("dentalcad", "trial_zero", 4, 0), row("exoplan", "ativacao", 4, 5196), row("exoplan", "primeira_mensalidade", 3, 1047), row("exoplan", "renovacao", 3, 1047),
    row("exoplan", "trial_zero", 1, 0),
  ];
test("separa ativação, 1ª mensalidade e renovação e soma só o que foi pago", () => {
    const dc = familyTotals(dez, "dentalcad");
    assert.deepEqual(dc.ativacao, { invoices: 7, paid: 18038.98, nominal: 25900, discount: 7861.02 });
    assert.deepEqual(dc.primeira, { invoices: 10, paid: 11990 });
    assert.deepEqual(dc.renovacao, { invoices: 55, paid: 65945 });
    assert.equal(dc.baixado, 95973.98);
    const ex = familyTotals(dez, "exoplan");
    assert.equal(ex.ativacao.paid, 5196);
    assert.equal(ex.baixado, 7290);
    assert.equal(round(dc.baixado + ex.baixado), 103263.98);
  });
test("avaliação gratuita conta à parte e nunca entra como pagamento", () => {
    const dc = familyTotals(dez, "dentalcad");
    assert.equal(dc.trial, 4);
    assert.equal(dc.primeira.invoices + dc.renovacao.invoices, 65);
  });
test("valor de tabela não entra no baixado: desconto fica separado", () => {
    const dc = familyTotals(dez, "dentalcad");
    assert.ok(Math.abs((dc.ativacao.nominal - dc.ativacao.discount) - (dc.ativacao.paid)) < 0.005);
    assert.ok((dc.baixado) < (dc.ativacao.nominal + dc.primeira.paid + dc.renovacao.paid));
  });
test("preço não mapeado aparece como não classificado, sem sumir do total", () => {
    const t = familyTotals([row("desconhecido", "desconhecido", 1, 1500)], "desconhecido");
    assert.deepEqual(t.outros, { invoices: 1, paid: 1500 });
    assert.equal(t.baixado, 1500);
  });
const round = (v: number) => Math.round(v * 100) / 100;

test("mês vira primeiro e último dia; 'all' não filtra", () => {
    assert.deepEqual(monthRange("2026-12"), { from: "2026-12-01", to: "2026-12-31" });
    assert.deepEqual(monthRange("2027-02"), { from: "2027-02-01", to: "2027-02-28" });
    assert.deepEqual(monthRange("all"), { from: null, to: null });
  });
test("assinaturas em atraso e canceladas ficam fora das ativas", () => {
    const o = { subscriptions: [
      { family: "dentalcad", status: "active", n: 60 }, { family: "dentalcad", status: "past_due", n: 4 }, { family: "dentalcad", status: "canceled", n: 4 },
      { family: "dentalcad", status: "trialing", n: 1 }, { family: "dentalcad", status: "sem_status", n: 20 }, { family: "exoplan", status: "active", n: 5 },
    ] } as unknown as BiOverview;
    assert.deepEqual(subscriptionCounts(o, "dentalcad"), { ativas: 60, trial: 1, atraso: 4, canceladas: 4, sem_status: 20 });
    assert.equal(subscriptionCounts(o, "exoplan").ativas, 5);
  });

test("marcador de mensalidade sem evento da Stripe não é compra", () => {
    assert.equal(isRealStripePurchase({ stripe_event_id: null }), false);
    assert.equal(isRealStripePurchase({}), false);
    assert.equal(isRealStripePurchase({ stripe_event_id: "evt_1" }), true);
  });
test("pagamento repete pela fatura; transições da mesma assinatura ficam distintas", () => {
    const paid = (evt: string) => ({ event_type: "stripe_invoice_paid", entity_id: "in_1", event_data: { stripe_event_id: evt } });
    assert.equal(timelineDedupeKey(paid("evt_a")), timelineDedupeKey(paid("evt_b")));
    const upd = (evt: string) => ({ event_type: "stripe_subscription_updated", entity_id: "sub_1", event_data: { stripe_event_id: evt } });
    assert.notEqual(timelineDedupeKey(upd("evt_a")), timelineDedupeKey(upd("evt_b")));
    assert.equal(timelineDedupeKey(upd("evt_a")), timelineDedupeKey(upd("evt_a")));
    const fail = (evt: string) => ({ event_type: "stripe_invoice_failed", entity_id: "in_9", event_data: { stripe_event_id: evt } });
    assert.notEqual(timelineDedupeKey(fail("evt_a")), timelineDedupeKey(fail("evt_b")));
  });
test("checagens do RMS da mesma unidade ficam distintas pela transição; os demais eventos seguem a regra antiga", () => {
    const rms = (hash: string) => ({ event_type: "rms_ativacao", entity_id: "unit-1", dedupe_hash: hash });
    assert.notEqual(timelineDedupeKey(rms("h1")), timelineDedupeKey(rms("h2")));
    assert.equal(timelineDedupeKey({ event_type: "ecommerce_order_paid", entity_id: "77", dedupe_hash: "x" }), "ecommerce_order_paid|77");
    assert.equal(timelineDedupeKey({ event_type: "stripe_checkout_completed", entity_id: "cs_1", event_data: {} }), "stripe_checkout_completed|cs_1");
  });
test("fonte do campo em palavras", () => {
    assert.equal(sourceLabel("planilha:Vendas Exocad RMS (6):Julho 26:L4"), "Planilha Vendas Exocad RMS (6), aba Julho 26, linha 4");
    assert.equal(sourceLabel("edicao_manual"), "Informado pela equipe");
    assert.equal(sourceLabel(null), null);
  });
