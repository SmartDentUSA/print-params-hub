import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { TEMPLATE_SAVED_PRICE, templateLines, validUntilFromDays } from "./templates.ts";

describe("CRM — templates de proposta", () => {
  const item = { key: "r1", name: "Resina — 1 kg", quantity: 2, discount_pct: 10, list_price: 800 };
  test("usa o preço atual do catálogo, mantendo quantidade e desconto do template", () => {
    const [l] = templateLines([item], [{ key: "r1", unit_price: 900, list_price: 900, price_source: "Cadastro do catálogo" }]);
    assert.deepEqual([l.table_price, l.unit_price, l.quantity, l.discount_pct, l.source], [900, 810, 2, 10, "Cadastro do catálogo"]);
  });
  test("item fora do catálogo ou sem preço fica com o preço salvo no template", () => {
    const [gone] = templateLines([item], []);
    const [unpriced] = templateLines([item], [{ key: "r1", unit_price: 0, list_price: 0 }]);
    assert.deepEqual([gone.table_price, gone.unit_price, gone.source], [800, 720, TEMPLATE_SAVED_PRICE]);
    assert.equal(unpriced.table_price, 800);
  });
  test("validade = hoje + dias do template", () => {
    assert.equal(validUntilFromDays(15, new Date(2026, 11, 20)), "2027-01-04");
    assert.equal(validUntilFromDays(null), "");
  });
});
