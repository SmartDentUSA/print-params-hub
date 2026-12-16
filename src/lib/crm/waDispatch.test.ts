import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { WA_STAT_LABELS, waSendSummary, waStatusLabel } from "./waDispatch.ts";

describe("disparo pelo CRM", () => {
  test("mostra os quatro indicadores na ordem pedida", () => {
    assert.deepEqual(WA_STAT_LABELS.map((s) => s.label), ["Enviados", "Lidos", "Saiba mais", "Ativados"]);
  });
  test("resume o envio imediato, o programado e o parcial", () => {
    const base = { skipped: 0, total: 3, scheduled_at: null, last_slot_at: null, label: "x" };
    assert.equal(waSendSummary({ ...base, added: 1, scheduled: false, failed_groups: 0 }), "Disparo iniciado para 1 lead.");
    assert.match(waSendSummary({ ...base, added: 3, scheduled: true, failed_groups: 0 }), /programado para 3 leads/);
    assert.match(waSendSummary({ ...base, added: 2, scheduled: false, failed_groups: 1 }), /parte do público/);
  });
  test("traduz a situação do envio", () => {
    assert.equal(waStatusLabel("scheduled"), "Agendado");
    assert.equal(waStatusLabel(null), "—");
  });
});
