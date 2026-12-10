import { test } from "node:test";
import assert from "node:assert/strict";
import { paymentSection } from "./paymentSection";

test("P&S desligado não envia forma, parcelas ou desconto", () => {
  const draft = { method: "Pix", installments: "3", discount_pct: "10" };
  const empty = { method: "", installments: "", discount_pct: "" };
  assert.deepEqual(paymentSection(false, draft, empty), empty);
  assert.deepEqual(paymentSection(true, draft, empty), draft);
  assert.equal(draft.discount_pct, "10");
});

test("MRR desligado não envia condições e preserva o rascunho para religar", () => {
  const draft = { method: "Boleto", first_date: "2026-12-10", due_day: "10", comment: "Mensal" };
  const empty = { method: "", first_date: "", due_day: "", comment: "" };
  assert.deepEqual(paymentSection(false, draft, empty), empty);
  assert.deepEqual(paymentSection(true, draft, empty), draft);
  assert.equal(draft.due_day, "10");
});
