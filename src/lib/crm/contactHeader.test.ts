import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { csNpsLabel, csTrainingLabel, declaredEquipment, ownedLines, plainValue } from "./contactHeader";

describe("declared equipment in CRM headers", () => {
  it("shows the declared scanner model instead of yes", () => {
    assert.equal(declaredEquipment("Medit i600", "Sim"), "Medit i600");
  });
  it("falls back to the saved printer equipment label", () => {
    assert.equal(declaredEquipment(null, " CREALITY ", true), "CREALITY");
  });
  it("drops the yes prefix in front of a model", () => {
    assert.equal(declaredEquipment("SIM — Medit i600", "Medit"), "Medit i600");
  });
  it("does not invent a brand for yes, no or missing answers", () => {
    for (const value of [true, false, "Sim", "Não", "nao", null, "", "Não informado"]) {
      assert.equal(declaredEquipment(value), "Marca não informada");
    }
  });
});

describe("equipment the client owns", () => {
  it("shows model and serial, groups equal units without serial and never hides a missing serial", () => {
    assert.deepEqual(ownedLines([
      { tipo: "scanner_intraoral", modelo: "INO 200 - BLZ", serie: "ABC123" },
      { tipo: "notebook", modelo: "Avell A65i", serie: null }, { tipo: "notebook", modelo: "Avell A65i", serie: " " },
    ]).map((l) => l.text), ["INO 200 - BLZ · Nº série ABC123", "2× Avell A65i · sem nº de série"]);
    assert.deepEqual(ownedLines(undefined), []);
    assert.equal(declaredEquipment("NÃO TENHO", "Medit i600"), "Medit i600");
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


describe("CS signals on funnel cards", () => {
  const date = (v: string) => v.slice(0, 10);
  it("shows training status with its date, or that there is none", () => {
    assert.equal(csTrainingLabel({ status: "agendado", date: "2027-01-25" }, date), "Agendado · 25/01/2027");
    assert.equal(csTrainingLabel({ status: "finalizado", date: null }, date), "Realizado");
    assert.equal(csTrainingLabel(null, date), "Não agendado");
  });
  it("shows the NPS score, or that it was not answered", () => {
    assert.equal(csNpsLabel({ score: 10, date: "2026-11-25T10:00:00Z" }, date), "NPS 10 · 2026-11-25");
    assert.equal(csNpsLabel({ score: null, date: null }, date), "NPS respondido");
    assert.equal(csNpsLabel(null, date), "Não respondido");
  });
});
