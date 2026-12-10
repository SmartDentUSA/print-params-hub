import { test } from "node:test";
import assert from "node:assert/strict";
import { eventInternalIndicators } from "./eventInternalIndicators";

const indicators = () => eventInternalIndicators([{ sessions: [
  { date: "2027-01-27", start_time: "08:00", presentation_type: "hands_on", product_id: "a", product_name: "Resina Vitality" },
  { date: "2027-01-28", start_time: "08:00", presentation_type: "hands_on", product_id: "a", product_name: "Resina Vitality" },
  { date: "2027-01-28", start_time: "10:00", presentation_type: "entrevista_ao_vivo", product_id: "b", product_name: "exoplan" },
  { presentation_type: "lancamento_de_produto", product_id: "c", product_name: "Rascunho" },
] }], ["Clínica", "Laboratório", " Clínica "], ["Implantodontia", "Prótese", "prótese"]);

test("tipos de palestras conta dois tipos únicos de horários agendados", () => {
  assert.deepEqual(indicators()[0].items, ["Hands On", "Entrevista ao vivo"]);
});
test("área de atuação reutiliza duas áreas selecionadas do evento sem duplicatas", () => {
  assert.deepEqual(indicators()[1].items, ["Clínica", "Laboratório"]);
});
test("especialidades impactadas conta duas especialidades selecionadas sem duplicatas", () => {
  assert.equal(indicators()[2].items.length, 2);
});
test("produtos apresentados conta dois produtos vinculados sem repetir palestras", () => {
  assert.deepEqual(indicators()[3].items, ["Resina Vitality", "exoplan"]);
});
test("não inventa indicadores quando não há dados cadastrados", () => {
  assert.deepEqual(eventInternalIndicators([], [], []).map((indicator) => indicator.items.length), [0, 0, 0, 0]);
});