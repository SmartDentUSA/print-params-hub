import { assert, assertEquals, assertNotEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildMeetingMetadata, demoTitle, eventBlocksSeller, eventPrivateProps, meetCode, metadataFileName, parseBriefingSections, patchMeetingMetadata, riMeetKnown, riMeetRef, riMeetRow, transcriptStatus } from "./meeting-metadata.ts";

const lucas = { id: "11111111-1111-4111-8111-111111111111", email: "lucas.silva@smartdent.com.br" };
const patricia = { id: "22222222-2222-4222-8222-222222222222", email: "patricia.gastaldi@smartdent.com.br" };
const TEAM = [lucas.email, patricia.email, "oraculosmartdent@gmail.com"];
const owner = { email: "oraculosmartdent@gmail.com", self: true, organizer: true };

const base = (over: Record<string, unknown> = {}) => buildMeetingMetadata({
  meetingId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", createdAt: "2026-12-11T12:00:00.000Z", source: "crm-agent-reply",
  lead: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", nome: "Ana Souza", especialidade: "Prótese", cidade: "Campinas", uf: "SP", area_atuacao: "Clínica", intelligence_score_total: 42, pessoa_piperun_id: 77 },
  deal: { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", piperun_deal_id: 999 }, seller: { id: lucas.id, nome_completo: "Lucas Silva", email: lucas.email },
  product: { id: "p1", name: "Scanner X", form_id: "f1", form_name: "# - FORMS - Scanner X" }, agent: { id: "ag", name: "SDR" }, origin: "# [SDR] - Adaptativo",
  qualification: { briefing: "Resumo da conversa: quer digitalizar\nNecessidades: reduzir retrabalho\nEquipamentos existentes: não informado\nObjeções: preço\nDúvidas técnicas: precisão\nExpectativas: começar em janeiro\nConteúdos enviados: vídeo do scanner" },
  offer: { id: "of1", offeredAt: "2026-12-11T11:50:00.000Z", options: [{ n: 1, start: "2026-12-14T16:00:00.000Z" }, { n: 2, start: "2026-12-14T20:00:00.000Z" }], selected: 2, rulesVersion: "1" },
  meeting: { title: "Demonstração | Ana Souza | Scanner X | Lucas Silva", start: "2026-12-14T20:00:00.000Z", end: "2026-12-14T20:30:00.000Z", durationMin: 30 },
  calendar: { calendarId: "primary", eventId: "sdsdr1", meetUrl: "https://meet.google.com/abc-defg-hij", conferenceId: null, title: "t" }, ...over,
} as never);

Deno.test("dois vendedores com reuniões simultâneas: o compromisso de Lucas não ocupa Patricia", () => {
  const ev = { status: "confirmed", attendees: [owner, { email: lucas.email }], extendedProperties: { private: eventPrivateProps({ source: "x", meetingId: "m", sellerId: lucas.id, sellerEmail: lucas.email }) } };
  assertEquals(eventBlocksSeller(ev, lucas, TEAM), "blocks");
  assertEquals(eventBlocksSeller(ev, patricia, TEAM), "free");
});
Deno.test("evento do sistema em que os dois são participantes ocupa os dois", () => {
  const ev = { attendees: [owner, { email: lucas.email }, { email: patricia.email }], extendedProperties: { private: { seller_team_member_id: lucas.id } } };
  assertEquals(eventBlocksSeller(ev, patricia, TEAM), "blocks");
});
Deno.test("evento manual: vale o convidado; quem recusou fica livre; evento de outro vendedor não ocupa", () => {
  const ev = { attendees: [owner, { email: lucas.email }] };
  assertEquals(eventBlocksSeller(ev, lucas, TEAM), "blocks");
  assertEquals(eventBlocksSeller(ev, patricia, TEAM), "free");
  assertEquals(eventBlocksSeller({ attendees: [owner, { email: lucas.email, responseStatus: "declined" }] }, lucas, TEAM), "free");
});
Deno.test("sem como saber de quem é o compromisso, o vendedor não é dado como livre", () => {
  assertEquals(eventBlocksSeller({ summary: "Bloqueio", attendees: [] }, patricia, TEAM), "undetermined");
  assertEquals(eventBlocksSeller({ attendees: [owner, { email: "cliente@gmail.com" }] }, patricia, TEAM), "undetermined");
  assertEquals(eventBlocksSeller({ status: "cancelled" }, patricia, TEAM), "free");
  assertEquals(eventBlocksSeller({ transparency: "transparent" }, patricia, TEAM), "free");
});
Deno.test("dois leads com o mesmo nome: o nome é só leitura humana, o vínculo é pelos identificadores", () => {
  const a = base(), b = base({ meetingId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", lead: { id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", nome: "Ana Souza" } });
  assertEquals(demoTitle("Ana Souza", "Scanner X", "Lucas Silva"), "Demonstração | Ana Souza | Scanner X | Lucas Silva");
  assertEquals(a.lead.nome, b.lead.nome);
  assertNotEquals(a.identificacao.meeting_id, b.identificacao.meeting_id);
  assertNotEquals(a.identificacao.lead_id, b.identificacao.lead_id);
  assertNotEquals(metadataFileName(a.identificacao.meeting_id), metadataFileName(b.identificacao.meeting_id));
});
Deno.test("ficha: campos conhecidos preenchidos, desconhecidos nulos ou com estado explícito", () => {
  const m = base();
  assertEquals(m.qualificacao.necessidades, "reduzir retrabalho");
  assertEquals(m.qualificacao.equipamentos_existentes, null);
  assertEquals(m.qualificacao.lead_score_pre, 42);
  assertEquals(m.integracoes.meeting_code, "abc-defg-hij");
  assertEquals(m.integracoes.transcript_status, "awaiting_transcript");
  assertEquals(m.integracoes.conference_record_id, null);
  assertEquals(m.revenue_intelligence.status, "aguardando_transcricao");
  assertEquals(m.agendamento.opcao_selecionada, 2);
  const semQual = base({ qualification: null, offer: null, product: null, agent: null, lead: { id: "x", nome: "Zé" } });
  assertEquals(semQual.qualificacao.briefing_comercial, null);
  assertEquals(semQual.qualificacao.lead_score_pre, null);
  assertEquals(semQual.identificacao.product_id, null);
  assertEquals(semQual.agendamento.horarios_apresentados, null);
  assertEquals(meetCode("https://exemplo.com"), null);
});
Deno.test("briefing pré-reunião é preservado: atualizações técnicas nunca mudam a fotografia", () => {
  const m = base(), before = JSON.stringify([m.qualificacao, m.lead, m.identificacao, m.produto]);
  let n = patchMeetingMetadata(m, { integracoes: { transcript_file_id: "doc1", transcript_status: "transcript_linked" } }, "2026-12-15T00:00:00.000Z");
  n = patchMeetingMetadata(n, { revenue_intelligence: { status: "analisada", ri_meeting_id: "ri1", versao_motor: 2 } }, "2026-12-15T01:00:00.000Z");
  assertEquals(JSON.stringify([n.qualificacao, n.lead, n.identificacao, n.produto]), before);
  assertEquals(n.integracoes.transcript_file_id, "doc1");
  assertEquals(m.integracoes.transcript_file_id, null);
});
Deno.test("reunião reagendada e cancelada: mesma ficha, histórico do horário anterior", () => {
  const m = base();
  const r = patchMeetingMetadata(m, { reagendado: { de: m.agendamento.inicio, para: "2026-12-15T13:00:00.000Z", fim: "2026-12-15T13:30:00.000Z" } }, "2026-12-12T00:00:00.000Z");
  assertEquals(r.agendamento.situacao, "reagendada");
  assertEquals(r.agendamento.inicio, "2026-12-15T13:00:00.000Z");
  assertEquals(r.agendamento.reagendamentos.length, 1);
  assertEquals(r.identificacao.meeting_id, m.identificacao.meeting_id);
  assertEquals(patchMeetingMetadata(r, { situacao: "cancelada", integracoes: { transcript_status: "reuniao_cancelada" } }, "x").agendamento.situacao, "cancelada");
});
Deno.test("metadados sem transcrição e transcrição indisponível ficam com estado explícito", () => {
  assertEquals(transcriptStatus("waiting_notes"), "awaiting_transcript");
  assertEquals(transcriptStatus(undefined), "awaiting_transcript");
  assertEquals(transcriptStatus("no_notes"), "transcript_unavailable");
  assertEquals(transcriptStatus("waiting_access"), "transcript_sem_permissao");
  assertEquals(transcriptStatus("done"), "transcript_linked");
});
Deno.test("um lead com várias reuniões no mesmo negócio: cada reunião tem a sua linha no Revenue Intelligence", () => {
  const d1 = { crm_activity_id: "a1", dedupe_key: "meetanalysis:999" }, d2 = { crm_activity_id: "a2", dedupe_key: "meetanalysis:999" };
  assertNotEquals(riMeetRef(d1, "x").ref, riMeetRef(d2, "x").ref);
  assertEquals(riMeetRef({ dedupe_key: "meetanalysis:5" }, "x").ref, "meetanalysis:5");
});
Deno.test("reprocessamento sem duplicidade, inclusive sobre importações antigas", () => {
  const known = riMeetKnown([{ source_ref: "crm:a1", happened_at: null }, { source_ref: "meetanalysis:999", happened_at: "2026-12-01T13:00:00Z" }]);
  assert(known({ crm_activity_id: "a1", dedupe_key: "meetanalysis:1" }, "x", null));
  assert(known({ crm_activity_id: "a9", dedupe_key: "meetanalysis:999" }, "x", "2026-12-01T13:00:00.000Z"));
  assert(!known({ crm_activity_id: "a9", dedupe_key: "meetanalysis:999" }, "x", "2026-12-08T13:00:00.000Z"));
});
Deno.test("transcrição criada depois: a linha do Revenue Intelligence leva a ficha com o documento vinculado", () => {
  const e = { id: "ev1", lead_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", event_timestamp: "2026-12-14T21:00:00Z", event_data: { crm_activity_id: "a1", notes_text: "x".repeat(300), doc_id: "doc9", crm_deal_uuid: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", seller_team_member_id: lucas.id, title: "t" } };
  const row = riMeetRow(e, { minChars: 200, maxChars: 1000, createdBy: "auto", metadata: base(), now: "2026-12-14T21:00:00Z" })!;
  assertEquals(row.source_ref, "crm:a1");
  assertEquals(row.link_status, "confirmado");
  assertEquals(row.metadata!.integracoes.transcript_file_id, "doc9");
  assertEquals(row.metadata!.integracoes.transcript_status, "transcript_linked");
  assertEquals(row.metadata!.qualificacao.briefing_comercial, base().qualificacao.briefing_comercial);
});
Deno.test("transcrição sem metadados continua sendo importada; texto curto demais não", () => {
  const e = { id: "ev2", lead_id: null, event_timestamp: "2026-12-14T21:00:00Z", event_data: { notes_text: "y".repeat(300), dedupe_key: "meetanalysis:5" } };
  const row = riMeetRow(e, { minChars: 200, maxChars: 1000, createdBy: "auto" })!;
  assertEquals(row.metadata, null);
  assertEquals(row.link_status, "sugerido");
  assertEquals(riMeetRow({ ...e, event_data: { notes_text: "curto" } }, { minChars: 200, maxChars: 1000, createdBy: "auto" }), null);
});
Deno.test("seções do briefing: 'não informado' vira nulo e nada é inventado", () => {
  const s = parseBriefingSections("**Resumo da conversa**\n- quer scanner\nObjeções: Não informado.\nExpectativas\n- começar logo\n- treinar a equipe");
  assertEquals(s.resumo, "quer scanner");
  assertEquals(s.objecoes, null);
  assertEquals(s.necessidades, null);
  assertEquals(s.expectativas, "começar logo\ntreinar a equipe");
});
