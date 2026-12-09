import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { discountedPrice, initials, phoneDigits } from "./format.ts";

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
});
