import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { crmTimelineEntry, isCrmTouch } from "./leadTimelineEvent.ts";

describe("linha do tempo do lead — eventos do CRM", () => {
  test("mostra a atividade do CRM com nome legível e responsável", () => {
    const e = crmTimelineEntry({ event_type: "crm_activity_created", source_channel: "crm_nativo", event_data: { by: "Danilo", done: true, kind: "ligacao", title: "Ligação com cliente", deal_id: "58968895" } })!;
    assert.match(e.title, /Ligação registrada/);
    assert.equal(e.desc, "Ligação com cliente");
    assert.equal(e.detail["Responsável"], "Danilo");
  });
  test("leva a transcrição do áudio e da nota por voz para o detalhe", () => {
    assert.equal(crmTimelineEntry({ event_type: "whatsapp_audio", event_data: { direction: "outbound", transcricao: "Oi, deu certo." } })!.detail["Transcrição"], "Oi, deu certo.");
    assert.equal(crmTimelineEntry({ event_type: "crm_note_added", event_data: { voice: true, note: "x", transcricao: "Cliente pediu proposta" } })!.detail["Transcrição"], "Cliente pediu proposta");
  });
  test("resume a reunião analisada", () => {
    const e = crmTimelineEntry({ event_type: "reuniao_analisada", event_data: { analysis: { resumo: "Cliente quer impressora", dores: ["falhas"] } } })!;
    assert.equal(e.desc, "Cliente quer impressora");
    assert.equal(e.detail.Dores, "falhas");
  });
  test("não trata como toque do CRM a sincronização do PipeRun nem tipos desconhecidos", () => {
    assert.equal(isCrmTouch({ event_type: "crm_deal_snapshot", source_channel: "crm" }), false);
    assert.equal(isCrmTouch({ event_type: "crm_activity_done", source_channel: "crm_nativo" }), true);
    assert.equal(crmTimelineEntry({ event_type: "ecommerce_order" }), null);
  });
});
