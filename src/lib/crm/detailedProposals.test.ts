import { test } from "node:test";
import assert from "node:assert/strict";
import { nativeDetailedProposals } from "./detailedProposals.ts";

const snapshot = { event_type: "crm_proposal", entity_id: "17b2eb63", event_timestamp: "2026-12-10T02:42:55Z", event_data: {
  fonte: "crm_nativo", number: "SD-000006", valor: 19900, valor_frete: 0, funil: "Funil Estagnados", vendedor: "Danilo Henrique",
  items: [{ nome: "Dispositivo BLZ Dental DMC", qtd: 1 }], parcelas: null, status: "emitida",
} };
test("SD-000006 is listed with its saved item and R$ 19900", () => {
  const [row] = nativeDetailedProposals([snapshot], String);
  assert.equal(row.sigla, "SD-000006"); assert.equal(row.valor, 19900);
  assert.equal(row.itens, "1× Dispositivo BLZ Dental DMC"); assert.equal(row.vendedor, "Danilo Henrique");
  assert.equal(row.date, "2026-12-10T02:42:55Z");
});
test("revisions appear once with latest items, regardless of event order", () => {
  const revised = { ...snapshot, event_timestamp: "2026-12-10T03:00:00Z", event_data: { ...snapshot.event_data, valor: 39800, items: [{ nome: "Dispositivo BLZ Dental DMC", qtd: 2 }] } };
  const rows = nativeDetailedProposals([revised, snapshot], String);
  assert.equal(rows.length, 1); assert.equal(rows[0].valor, 39800); assert.equal(rows[0].itens, "2× Dispositivo BLZ Dental DMC");
});
test("PipeRun snapshots and notices are not duplicated as native proposals", () => {
  assert.equal(nativeDetailedProposals([{ ...snapshot, event_data: { ...snapshot.event_data, fonte: "piperun" } }, { ...snapshot, event_type: "crm_proposal_created" }], String).length, 0);
});