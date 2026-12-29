import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { crmTimelineEntry, isCrmTouch } from "./leadTimelineEvent.ts";

describe("linha do tempo do lead — Sentinela", () => {
  test("interação monitorada mostra grupo, mensagem, transcrição e análise, sem se fundir a outros eventos", () => {
    const ev = { event_type: "sentinela_interacao_monitorada", source_channel: "sentinela", event_data: { fonte: "Grupo de WhatsApp monitorado", grupo: "Grupo de teste", media_type: "audio", transcricao: "quero comprar", produtos: ["Resina"], objecoes: ["prazo"], drive_link: "https://drive.google.com/file/d/F1/view" } };
    const e = crmTimelineEntry(ev)!;
    assert.equal(e.title, "🛰️ Sentinela – interação monitorada");
    assert.equal(e.desc, "quero comprar");
    assert.equal(e.detail["Grupo"], "Grupo de teste");
    assert.equal(e.detail["Produtos"], "Resina");
    assert.equal(e.detail["Objeções"], "prazo");
    assert.equal(e.detail["Arquivo no Drive"], "https://drive.google.com/file/d/F1/view");
    assert.equal(isCrmTouch(ev), true);
  });
});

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
  test("mostra o número de série do equipamento na linha do tempo", () => {
    const e = crmTimelineEntry({ event_type: "serial_registrado", event_data: { categoria: "scanner_intraoral", modelo: "BLZ INO200", serial: "JOP068243450", deal_id: "66063976", nfe_number: "12345" } })!;
    assert.match(e.title, /Scanner intraoral/);
    assert.equal(e.detail["Nº de série"], "JOP068243450");
    assert.equal(e.detail.Modelo, "BLZ INO200");
    assert.equal(e.detail["Negócio"], "#66063976");
    assert.equal(e.detail["Nota fiscal"], "12345");
    assert.equal(isCrmTouch({ event_type: "serial_registrado" }), true);
  });
  test("não trata como toque do CRM a sincronização do PipeRun nem tipos desconhecidos", () => {
    assert.equal(isCrmTouch({ event_type: "crm_deal_snapshot", source_channel: "crm" }), false);
    assert.equal(isCrmTouch({ event_type: "crm_activity_done", source_channel: "crm_nativo" }), true);
    assert.equal(crmTimelineEntry({ event_type: "ecommerce_order" }), null);
  });
  test("proposta do CRM aparece com os itens e as respostas do cliente; a do PipeRun segue na apresentação antiga", () => {
    const e = crmTimelineEntry({ event_type: "crm_proposal", source_channel: "crm_nativo", entity_name: "Proposta SD-000010", event_data: { fonte: "crm_nativo", valor: 950, by: "Paulo", items: [{ nome: "Resina Vitality", qtd: 2, total: 900 }] } })!;
    assert.match(e.title, /Proposta SD-000010/);
    assert.match(e.detail.Itens, /2 × Resina Vitality/);
    assert.equal(crmTimelineEntry({ event_type: "crm_proposal", source_channel: "crm", event_data: { fonte: "piperun" } }), null);
    assert.match(crmTimelineEntry({ event_type: "crm_proposal_created", source_channel: "crm_nativo", event_data: { number: "SD-000010", total: 950 } })!.title, /Proposta SD-000010 criada/);
    assert.match(crmTimelineEntry({ event_type: "crm_proposal_opened", source_channel: "crm_nativo", event_data: { number: "SD-000010" } })!.title, /abriu a proposta/);
    assert.equal(crmTimelineEntry({ event_type: "crm_proposal_accepted", source_channel: "crm_nativo", event_data: { number: "SD-000010", accepted_name: "Ana Souza" } })!.detail["Aceita por"], "Ana Souza");
    assert.equal(crmTimelineEntry({ event_type: "crm_proposal_change_requested", source_channel: "crm_nativo", event_data: { note: "Trocar a cor" } })!.detail.Pedido, "Trocar a cor");
    assert.match(crmTimelineEntry({ event_type: "crm_proposal_refused", source_channel: "crm_nativo", event_data: { number: "SD-000010" } })!.title, /recusou/);
  });
});

test("agendamento pelo agente aparece na linha do tempo com horários, escolha e motivo", () => {
  const offered = crmTimelineEntry({ event_type: "sdr_meeting_offered", source_channel: "crm_agente", event_data: { options: ["Opção 1: sexta-feira, 11/12, às 13h00", "Opção 2: sexta-feira, 11/12, às 17h00"], product: "Scanner" } })!;
  assert.match(offered.title, /ofereceu horários/);
  assert.match(offered.detail["Horários"], /13h00 · Opção 2/);
  assert.equal(crmTimelineEntry({ event_type: "sdr_meeting_booked", source_channel: "crm_agente", event_data: { chosen: "Opção 2: sexta-feira, 11/12, às 17h00" } })!.detail["Horário escolhido"], "Opção 2: sexta-feira, 11/12, às 17h00");
  assert.equal(crmTimelineEntry({ event_type: "sdr_meeting_not_scheduled", source_channel: "crm_agente", event_data: { reason: "Prefere falar depois" } })!.detail.Motivo, "Prefere falar depois");
});
