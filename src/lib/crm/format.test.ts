import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { conversionRate, deltaPct, discountedPrice, initials, phoneDigits } from "./format.ts";

describe("CRM — formatação", () => {
  test("telefone brasileiro sem DDI recebe 55; com DDI fica como está; curto é recusado", () => {
    assert.equal(phoneDigits("(19) 99261-2348"), "5519992612348");
    assert.equal(phoneDigits("5519992612348"), "5519992612348");
    assert.equal(phoneDigits("12345"), null);
  });
  test("iniciais usam primeiro e último nome", () => {
    assert.equal(initials("Danilo Henrique"), "DH");
    assert.equal(initials("Juscelino"), "J");
  });
  test("desconto por item: % sobre o preço de tabela, limitado entre 0 e 100", () => {
    assert.equal(discountedPrice(1925, 10), 1732.5);
    assert.equal(discountedPrice(1925, 0), 1925);
    assert.equal(discountedPrice(99.9, 15), 84.92);
    assert.equal(discountedPrice(100, 150), 0);
    assert.equal(discountedPrice(100, -5), 100);
  });
  test("taxa de conversão é ganhos ÷ encerrados; sem encerrados é zero", () => {
    assert.equal(conversionRate(3, 9), 25);
    assert.equal(conversionRate(0, 0), 0);
    assert.equal(conversionRate(1, 2), 33.3);
  });
  test("variação contra o período anterior; sem base de comparação devolve null", () => {
    assert.equal(deltaPct(150, 100), 50);
    assert.equal(deltaPct(50, 100), -50);
    assert.equal(deltaPct(10, 0), null);
  });
});

test("conversão separada: equipamentos 2 ganhos/2 perdas = 50%; insumos 3 ganhos/1 perda = 75%", () => {
  assert.equal(conversionRate(2, 2), 50);
  assert.equal(conversionRate(3, 1), 75);
});
