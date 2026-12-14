import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { declaredEquipment, plainValue } from "./contactHeader";

describe("declared equipment in CRM headers", () => {
  it("shows the declared scanner model instead of yes", () => {
    assert.equal(declaredEquipment("Medit i600", "Sim"), "Medit i600");
  });
  it("falls back to the saved printer equipment label", () => {
    assert.equal(declaredEquipment(null, " CREALITY ", true), "CREALITY");
  });
  it("does not invent a brand for yes, no or missing answers", () => {
    for (const value of [true, false, "Sim", "Não", "nao", null, "", "Não informado"]) {
      assert.equal(declaredEquipment(value), "Marca não informada");
    }
  });
});

describe("plain values in CRM headers", () => {
  it("turns a saved JSON list into readable text and keeps normal text", () => {
    assert.equal(plainValue('["IMPLANTODONTISTA"]'), "IMPLANTODONTISTA");
    assert.equal(plainValue('["A","B"]'), "A, B");
    assert.equal(plainValue("ORTODONTISTA"), "ORTODONTISTA");
    assert.equal(plainValue(null), "");
    assert.equal(plainValue("[META] - Exocad"), "[META] - Exocad");
  });
});
