import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { initials, phoneDigits } from "./format.ts";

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
});
