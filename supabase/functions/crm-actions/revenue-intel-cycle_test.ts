// Ciclo completo das reuniões — testes UNITÁRIOS e SIMULAÇÕES (sem banco, sem IA, sem agenda e sem Drive reais).
import { assert, assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildMeetingMetadata, contextStatus, formSnapshot, formSnapshotText, meetingChangeEvent, patchMeetingMetadata, reconstructMetadata } from "../_shared/meeting-metadata.ts";
import { saveMetadataFile } from "../_shared/meeting-metadata-drive.ts";
import { playbookLines } from "../_shared/sdr-adaptive.ts";
import { autoAfter, autoBackoffMin, autoBudget, autoConfig, autoEligible, autoSpend } from "./revenue-intel-auto.ts";
import { buildAnalysis } from "./revenue-intel.ts";
import { riAggregate, type RiRow } from "./revenue-intel-dashboard.ts";
import { attendanceSummary } from "./revenue-intel-homolog.ts";
import { ANTICIPATE, canMove, editRec, knowledgeCandidates, marketingNeeds, mergeRec, objectionPlaybook, playbookCandidates, rollbackRec, sdrIndicators, type RecRow } from "./revenue-intel-learning.ts";
import { revenueIntelActions } from "./revenue-intel-actions.ts";

const AT = "2026-12-11T12:00:00.000Z";
const field = (id: string, label: string, over: Record<string, unknown> = {}) => ({ id, label, field_type: "text", db_column: null, custom_field_name: null, options: [], required: true, order_index: Number(id.slice(1)), conditions: null, ...over });
const FIELDS = [
  field("f1", "Você já possui scanner?"),
  field("f2", "Qual a marca do scanner?", { conditions: { show_if: { logic: "AND", rules: [{ field_id: "f1", op: "equals", value: "Sim" }] } } }),
  field("f3", "Quantos casos por mês?", { required: false }),
  field("f4", "Especialidade", { db_column: "especialidade" }),
];
const snap = (answers: Array<Record<string, unknown>>, lead: Record<string, unknown> | null = { id: "l1" }) => formSnapshot({ form: { id: "form1", name: "# - FORMS - Scanner X" }, fields: FIELDS as never, lead, answers: answers as never, at: AT });

Deno.test("formulário com campos condicionais: não aplicável fica fora da cobertura; pendente é diferente de não aplicável", () => {
  const s = snap([{ field_id: "f1", field_label: null, value: "Não", created_at: "2026-12-10T10:00:00Z" }], { id: "l1", especialidade: "Prótese" });
  assertEquals(s.campos.map((c) => c.estado), ["respondido", "nao_aplicavel", "pendente", "respondido"]);
  assertEquals([s.aplicaveis, s.preenchidos, s.pendentes, s.nao_aplicaveis, s.cobertura_pct], [3, 2, 1, 1, 67]);
  assertEquals(s.obrigatorios_pendentes, []); // o pendente é opcional
  assertEquals(s.campos[3].origem, "cadastro"); assertEquals(s.campos[0].origem, "formulario"); assertEquals(s.campos[0].respondido_em, "2026-12-10T10:00:00Z");
  assert(s.campos[1].condicoes); assertEquals(s.campos[0].obrigatorio, true);
  // Com "Sim", a pergunta condicional passa a ser aplicável e pendente.
  const t = snap([{ field_id: "f1", field_label: null, value: "Sim", created_at: "2026-12-10T10:00:00Z" }]);
  assertEquals(t.campos[1].estado, "pendente"); assertEquals(t.obrigatorios_pendentes, ["Qual a marca do scanner?", "Especialidade"]);
  assertEquals(snap([], { id: "l1" }).cobertura_pct, 0);
});

Deno.test("preservação das respostas pré-reunião: resposta registrada depois do agendamento não entra e a ficha não muda", () => {
  const s = snap([{ field_id: "f1", value: "Sim", created_at: "2026-12-10T10:00:00Z" }, { field_id: "f3", value: "40", created_at: "2026-12-15T10:00:00Z" }]);
  assertEquals(s.campos[2].estado, "pendente");
  const md = buildMeetingMetadata({ meetingId: "m1", createdAt: AT, source: "crm-actions", lead: { id: "l1", nome: "Ana" }, deal: { id: "d1" }, seller: null, qualification: { form: s }, meeting: { title: "t", start: AT, end: AT, durationMin: 30 }, calendar: { calendarId: null, eventId: "e1", meetUrl: null, conferenceId: null, title: "t" } } as never);
  assertEquals(md.qualificacao.respostas_formulario?.cobertura_pct, s.cobertura_pct); assertEquals(md.identificacao.form_id, "form1");
  const before = JSON.stringify(md.qualificacao);
  const after = patchMeetingMetadata(md, { reagendado: { de: AT, para: "2026-12-12T12:00:00.000Z", fim: "2026-12-12T12:30:00.000Z" }, revenue_intelligence: { status: "analisada" } }, "2026-12-20T00:00:00.000Z");
  assertEquals(JSON.stringify(after.qualificacao), before);
  assert(formSnapshotText(s).includes("Sem resposta antes da reunião"));
});

Deno.test("falha de gravação da ficha no Drive e recuperação automática na nova tentativa (simulação)", async () => {
  Deno.env.set("LOVABLE_API_KEY", "k"); Deno.env.set("GOOGLE_DRIVE_API_KEY", "d"); Deno.env.delete("GOOGLE_DRIVE_API_KEY_1");
  const real = globalThis.fetch;
  let md = buildMeetingMetadata({ meetingId: "m2", createdAt: AT, source: "crm-actions", lead: { id: "l1" }, deal: { id: "d1" }, seller: null, meeting: { title: "t", start: AT, end: AT, durationMin: 30 }, calendar: { calendarId: null, eventId: "e", meetUrl: null, conferenceId: null, title: "t" } } as never);
  try {
    globalThis.fetch = (() => Promise.resolve(new Response("fora do ar", { status: 503 }))) as typeof fetch;
    await assertRejects(() => saveMetadataFile(md), Error, "drive_503");
    // O agendamento segue: a ficha fica no banco com a falha registrada.
    md = patchMeetingMetadata(md, { integracoes: { metadata_file_status: "falha_drive" } }, AT);
    assertEquals(md.integracoes.metadata_file_status, "falha_drive"); assertEquals(md.agendamento.situacao, "agendada");
    // Rotina seguinte: o Drive voltou e a mesma ficha é gravada.
    globalThis.fetch = ((url: string | URL) => Promise.resolve(new Response(JSON.stringify(String(url).includes("/upload/") ? { id: "file9" } : { files: [{ id: "folder1" }] }), { status: 200 }))) as typeof fetch;
    const f = await saveMetadataFile(md, md.integracoes.metadata_file_id);
    md = patchMeetingMetadata(md, { integracoes: { metadata_file_id: f.fileId, metadata_file_status: "gravado" } }, AT);
    assertEquals([md.integracoes.metadata_file_id, md.integracoes.metadata_file_status], ["file9", "gravado"]);
  } finally { globalThis.fetch = real; }
});

const cfgOn = autoConfig({ enabled: true, enabled_at: "2026-12-01T00:00:00Z", daily_limit: 2, max_attempts: 3 });
const NOW = new Date("2026-12-11T15:00:00Z");
const meet = (over: Record<string, unknown> = {}) => ({ source: "meet", status: "importada", chars: 20_000, auto_status: null, auto_attempts: 0, auto_next_at: null, created_at: "2026-12-10T00:00:00Z", happened_at: "2026-12-10T14:00:00Z", ...over });

Deno.test("transcrição completa recebida automaticamente entra na fila; trecho, chave desligada e acervo antigo não", () => {
  assertEquals(autoEligible(meet(), cfgOn, NOW), "ok");
  assertEquals(autoEligible(meet({ chars: 2_500 }), cfgOn, NOW), "fragmento");
  assertEquals(autoEligible(meet(), autoConfig(null), NOW), "desligada");
  assertEquals(autoConfig(null).enabled, false); // vem desligada
  assertEquals(autoEligible(meet({ created_at: "2026-11-01T00:00:00Z" }), cfgOn, NOW), "anterior_a_ativacao");
  assertEquals(autoEligible(meet({ source: "historico" }), cfgOn, NOW), "origem_manual");
  assertEquals(autoEligible(meet({ happened_at: "2026-12-12T14:00:00Z" }), cfgOn, NOW), "reuniao_nao_terminou");
});
Deno.test("análise automática e reprocessamento sem duplicidade: reunião analisada ou em análise não volta para a fila", () => {
  assertEquals(autoEligible(meet({ status: "analisada", auto_status: "concluida" }), cfgOn, NOW), "ja_tratada");
  assertEquals(autoEligible(meet({ status: "analisando", auto_status: "processando" }), cfgOn, NOW), "ja_tratada");
  assertEquals(autoEligible(meet({ status: "erro", auto_status: null }), cfgOn, NOW), "ja_tratada"); // erro de análise manual
  assertEquals(autoEligible(meet({ status: "erro", auto_status: "falhou", auto_attempts: 1 }), cfgOn, NOW), "ok");
});
Deno.test("controle de custos e tentativas: limite diário, espera crescente e tentativas esgotadas", () => {
  assertEquals(autoBudget(cfgOn, NOW), 2);
  const one = autoSpend(cfgOn, NOW), two = autoSpend(one, NOW);
  assertEquals([autoBudget(one, NOW), autoBudget(two, NOW)], [1, 0]);
  assertEquals(autoBudget(two, new Date("2026-12-12T15:00:00Z")), 2); // vira no dia seguinte
  assertEquals([1, 2, 3, 10].map(autoBackoffMin), [30, 60, 120, 1440]);
  const fail1 = autoAfter(false, 1, cfgOn, NOW, "tempo esgotado");
  assertEquals([fail1.auto_status, fail1.auto_next_at], ["falhou", "2026-12-11T15:30:00.000Z"]);
  assertEquals(autoEligible(meet({ status: "erro", auto_status: "falhou", auto_attempts: 1, auto_next_at: fail1.auto_next_at }), cfgOn, NOW), "aguardando_nova_tentativa");
  assertEquals(autoAfter(false, 3, cfgOn, NOW).auto_status, "esgotada");
  assertEquals(autoEligible(meet({ status: "erro", auto_status: "falhou", auto_attempts: 3 }), cfgOn, NOW), "tentativas_esgotadas");
  assertEquals(autoAfter(true, 1, cfgOn, NOW), { auto_status: "concluida", auto_next_at: null, auto_error: null });
  assertEquals(autoConfig({ daily_limit: 9999, max_attempts: 99 }).daily_limit, 50);
});

const state = { crm_activity_id: "act1", title: "Demonstração", deal_id: 77, calendar_event_id: "ev1", scheduled_start: AT };
Deno.test("cancelamento sincronizado com o CRM: um registro por reunião, histórico preservado e nenhum dado de perda", () => {
  const o = { leadId: "l1", entityType: "deal", entityId: "77", channel: "crm_nativo", now: AT };
  const a = meetingChangeEvent("cancelada", state, o), b = meetingChangeEvent("cancelada", state, { ...o, now: "2026-12-11T12:15:00.000Z" });
  assertEquals(a.event_type, "reuniao_cancelada"); assertEquals(a.dedupe_hash, b.dedupe_hash); // repetir a rotina não duplica
  assert(!JSON.stringify(a).includes("perdid"));
  const md = buildMeetingMetadata({ meetingId: "act1", createdAt: AT, source: "x", lead: { id: "l1" }, deal: { id: "d1" }, seller: null, qualification: { briefing: "Resumo da conversa: quer scanner" }, meeting: { title: "t", start: AT, end: AT, durationMin: 30 }, calendar: { calendarId: "primary", eventId: "ev1", meetUrl: null, conferenceId: null, title: "t" } } as never);
  const c = patchMeetingMetadata(md, { situacao: "cancelada", revenue_intelligence: { status: "nao_se_aplica" } }, AT);
  assertEquals([c.agendamento.situacao, c.revenue_intelligence.status, c.qualificacao.briefing_comercial], ["cancelada", "nao_se_aplica", md.qualificacao.briefing_comercial]);
});
Deno.test("reagendamento: mesmo identificador, novo horário, histórico da mudança e briefing original preservado", () => {
  const to = "2026-12-12T17:00:00.000Z", o = { leadId: "l1", entityType: "deal", entityId: "77", channel: "crm_nativo", now: AT, from: AT, to };
  const e = meetingChangeEvent("reagendada", state, o) as { event_type: string; dedupe_hash: string; event_data: Record<string, unknown> };
  assertEquals([e.event_type, e.event_data.de, e.event_data.para, e.event_data.meeting_id], ["reuniao_reagendada", AT, to, "act1"]);
  assertEquals(e.dedupe_hash, meetingChangeEvent("reagendada", state, o).dedupe_hash);
  assert(e.dedupe_hash !== meetingChangeEvent("reagendada", state, { ...o, to: "2026-12-13T17:00:00.000Z" }).dedupe_hash); // segunda remarcação é outro registro
  const md = buildMeetingMetadata({ meetingId: "act1", createdAt: AT, source: "x", lead: { id: "l1" }, deal: { id: "d1" }, seller: null, qualification: { briefing: "Resumo da conversa: quer scanner" }, meeting: { title: "t", start: AT, end: AT, durationMin: 30 }, calendar: { calendarId: "primary", eventId: "ev1", meetUrl: null, conferenceId: null, title: "t" } } as never);
  const r = patchMeetingMetadata(md, { reagendado: { de: AT, para: to, fim: to } }, AT);
  assertEquals([r.identificacao.meeting_id, r.agendamento.inicio, r.agendamento.reagendamentos.length, r.qualificacao.briefing_comercial], ["act1", to, 1, md.qualificacao.briefing_comercial]);
});

// ---------- análises simuladas (saída do motor existente, sem chamar a IA) ----------
const T = `Vendedor: Bom dia doutora, tudo bem? Vamos ver o scanner hoje.\nCliente: Eu acho o preço muito acima do que eu tinha planejado para este ano.\n${"Vendedor: explicação detalhada sobre o fluxo digital e o equipamento. ".repeat(60)}\n[00:41:10] Cliente: Preciso conversar com o meu sócio antes de decidir qualquer coisa.\nVendedor: Claro, combinado.`;
const analysis = (pre: boolean, over: Record<string, unknown> = {}) => buildAnalysis(
  { tipo: "demonstracao_tecnica", confianca: 90, cliente_nome: "Ana", vendedor_nome: "Lucas" },
  {
    interesse_original: "Scanner X",
    objecoes: [
      { subcategoria: "preco_acima_orcamento", especifica: "preço acima do planejado", tipo: "objecao", fala: "Eu acho o preço muito acima do que eu tinha planejado para este ano.", interlocutor: "Cliente", timestamp: "", momento: "fim", argumento_vendedor: "parcelamento", reacao_cliente: "", situacao: "indeterminada", resposta_sugerida: "", produto: "Scanner X", intensidade: "alta", sdr: "antecipavel" },
      { subcategoria: "consultar_socio", especifica: "falar com o sócio", tipo: "condicao", fala: "Preciso conversar com o meu sócio antes de decidir qualquer coisa.", interlocutor: "Cliente", timestamp: "00:41:10", momento: "inicio", argumento_vendedor: "", reacao_cliente: "", situacao: "nao_resolvida", resposta_sugerida: "", produto: "", intensidade: "muito", sdr: "ja_identificada" },
      { subcategoria: "preco_acima_orcamento", especifica: "preço de novo", tipo: "objecao", fala: "Eu acho o preço muito acima do que eu tinha planejado para este ano.", interlocutor: "Cliente", timestamp: "", momento: "meio", argumento_vendedor: "", reacao_cliente: "", situacao: "nao_resolvida", resposta_sugerida: "", produto: "Scanner X", intensidade: "media", sdr: "antecipavel" },
    ],
    marketing: { demandas_nao_atendidas: ["Comparativo de precisão entre scanners intraorais"], materiais_cientificos: [], videos: [] },
    custos_declarados: [{ item: "Laboratório terceirizado da doutora Ana", valor: "R$ 9.000 por mês", evidencia: {} }],
    pre_pos: { antecipado: ["já usa moldagem"], objecoes_ja_identificadas: ["sócio"], objecoes_novas: [{ objecao: "preço", momento: "inicio" }], perguntas_que_cabiam: [{ pergunta: "Qual o orçamento previsto para o scanner este ano?", motivo: "O preço surgiu como barreira logo no início" }], nao_identificavel_antes: ["precisão percebida ao vivo"], mudanca_interesse: "", produtos_adicionais: [], melhorias_qualificacao: [] },
    ...over,
  },
  { competencias: [], afirmacoes: [{ afirmacao: "O scanner tem precisão de 5 micra em arco total", classificacao: "nao_verificada", justificativa: "A base não traz esse número", fonte: "", interlocutor: "Vendedor", timestamp: "" }], lacunas_conhecimento: ["Compatibilidade do scanner com software de terceiros"] },
  T, { preBriefing: pre ? { lead_score_pre: 42 } : null });
const row = (id: string, over: Partial<RiRow> = {}, pre = true): RiRow => ({
  id, title: `Reunião ${id}`, happened_at: "2026-12-10T14:00:00Z", source: "meet", status: "analisada", link_status: "confirmado", engine_version: 2, eligible: true, meeting_type: "demonstracao_tecnica", review_status: "pendente",
  team_member_id: "tm1", seller_name: "Lucas", client_name: "Ana", lead_id: `lead-${id}`, deal_id: null, pipeline_id: null, content_hash: id, chars: 20_000, error: null, analysis: analysis(pre), outcome: "aberto", loss_reason: null, perfil: "Clínica",
  metadata: pre ? { identificacao: { meeting_id: `m-${id}` }, produto: { principal: "Scanner X" }, qualificacao: { briefing_comercial: "Resumo", respostas_formulario: { cobertura_pct: id === "a" ? 50 : 100, campos: [{ nome: "Qual o orçamento previsto?" }] } } } : null, ...over,
});

Deno.test("extração de objeções: horário só quando a transcrição traz; posição no texto é estimativa; intensidade sem base fica indeterminada", () => {
  const [preco, socio] = analysis(true).objecoes as Array<Record<string, unknown>>;
  assertEquals([preco.momento, preco.momento_origem, preco.intensidade, preco.sdr, preco.produto], ["inicio", "posicao_estimada", "alta", "antecipavel", "Scanner X"]);
  assertEquals([socio.momento, socio.momento_origem, socio.intensidade, socio.sdr], ["fim", "horario_registrado", "indeterminada", "ja_identificada"]);
  // Sem briefing pré-reunião não existe comparação com o SDR.
  assertEquals((analysis(false).objecoes[0] as Record<string, unknown>).sdr, "sem_briefing");
  assertEquals(analysis(false).pre_pos, null);
});
Deno.test("alimentação dos dashboards: a mesma objeção repetida não vira novos clientes com objeção", () => {
  const d = riAggregate([row("a"), row("b"), row("c", { lead_id: "lead-a" })]) as unknown as { objecoes: { pareto: Array<Record<string, any>> } } & Record<string, any>;
  const pareto = (d.objecoes?.pareto ?? d.pareto) as Array<Record<string, any>>;
  const preco = pareto.find((p) => p.sub === "preco_acima_orcamento")!;
  assertEquals([preco.n, preco.reunioes, preco.clientes], [6, 3, 2]); // 6 falas, 3 reuniões, 2 clientes
  assertEquals(preco.sdr.antecipavel, 6); assertEquals(preco.produtos, ["Scanner X"]);
  assert(preco.registros[0].fala && preco.registros[0].vendedor === "Lucas" && preco.registros[0].etapa === "demonstracao_tecnica");
});
Deno.test("playbook das reuniões analisadas: funciona sem briefing do SDR, agrupa objeções por produto e categoria e ignora perguntas de informação", () => {
  const semBriefing = (id: string) => row(id, { metadata: { produto: { principal: "Scanner X, registrada no CRM e associada à campanha" } } }, false);
  const recs = objectionPlaybook([semBriefing("a"), semBriefing("b")]);
  assert(recs.length > 0);
  const fin = recs.find((r) => r.key.endsWith("|financeiro_credito"))!;
  assertEquals([fin.product, fin.frequency, fin.classification, fin.evidence.length], ["Scanner X", 2, "recorrente", 2]);
  assertEquals(fin.payload.pergunta_sugerida, ANTICIPATE.financeiro_credito);
  assert(String(fin.payload.contexto).includes("Não é pergunta obrigatória"));
  // Entra na lista do Playbook junto com as sugestões que vêm do briefing.
  assert(playbookCandidates([semBriefing("a"), semBriefing("b")]).some((r) => r.key === fin.key));
  // Reunião não elegível não conta.
  assertEquals(objectionPlaybook([row("z", { eligible: false }, false)]).length, 0);
});
Deno.test("eficiência do SDR: todo indicador traz o denominador e falta de dados é nulo, nunca zero", () => {
  const facts = { offers: [{ conversation_id: "c1", status: "superseded", result: null }, { conversation_id: "c1", status: "booked", result: "agendada" }, { conversation_id: "c2", status: "declined", result: "sem_agendamento" }], attendance: attendanceSummary([{ status: "created", scheduled_end: "2026-12-10T15:00:00Z", analysis_status: "done" }, { status: "created", scheduled_end: "2026-12-10T15:00:00Z", analysis_status: "no_notes" }, { status: "created", scheduled_end: "2026-12-10T15:00:00Z", analysis_status: "no_notes", attendance: { state: "nao_compareceu" } }, { status: "cancelled", scheduled_end: "2026-12-10T15:00:00Z", analysis_status: null }], NOW) };
  const s = sdrIndicators([row("a"), row("b", { outcome: "ganho" }), row("z", {}, false)], facts, NOW);
  assertEquals([s.reunioes_analisadas.valor, s.com_briefing.valor, s.com_briefing.n], [3, 2, 3]);
  assertEquals([s.cobertura_formulario.valor, s.cobertura_formulario.n], [75, 2]);
  assertEquals([s.objecoes_antecipadas.valor, s.objecoes_novas.valor, s.lacunas_evitaveis.valor, s.nao_antecipaveis.valor, s.lacunas_evitaveis.n], [2, 2, 2, 2, 2]);
  assertEquals([s.score_pre.valor, s.score_pre.n, s.score_pos.valor, s.score_pos.n], [42, 2, null, 0]); // sem nota pós-reunião: nulo
  assertEquals([s.agendamento.valor, s.agendamento.n, s.encaminhamentos_sem_reuniao.valor], [50, 2, 1]);
  assertEquals([s.comparecimento.valor, s.comparecimento.n, s.comparecimento.ausencia, s.comparecimento.cobertura, s.comparecimento.por.nao_verificada], [50, 2, 50, 67, 1]); // cancelada fora; não verificada fora da taxa
  assertEquals([s.conversao.valor, s.conversao.n], [100, 1]);
  const vazio = sdrIndicators([], { offers: [], attendance: attendanceSummary([], NOW) }, NOW);
  assertEquals([vazio.cobertura_formulario.valor, vazio.objecoes_novas.valor, vazio.agendamento.valor, vazio.comparecimento.valor, vazio.encaminhamentos_sem_reuniao.valor], [null, null, null, null, null]);
});
Deno.test("recomendação de playbook: agrupa por produto e assunto, com frequência, evidências e pergunta atual; nasce como sugestão contextual", () => {
  const recs = playbookCandidates([row("a"), row("b"), row("z", {}, false)]).filter((r) => !r.key.startsWith("objecoes|"));
  assertEquals(recs.length, 1);
  const r = recs[0];
  assertEquals([r.product, r.frequency, r.classification, r.evidence.length, r.profile], ["Scanner X", 2, "recorrente", 2, "Clínica"]);
  assertEquals(r.payload.pergunta_atual, "Qual o orçamento previsto?");
  assert(String(r.payload.contexto).includes("Não é pergunta obrigatória"));
  // Aprovação, edição, publicação e volta de versão.
  const cur: RecRow = { id: "r1", kind: "playbook", key: r.key, title: r.title, payload: r.payload, classification: r.classification, status: "rascunho", version: 1, history: [], edited: false, frequency: 2, evidence: [] };
  assert(canMove("rascunho", "aprovada") && canMove("aprovada", "publicada") && !canMove("rascunho", "publicada") && canMove("publicada", "arquivada"));
  const published = { ...cur, status: "publicada" };
  const edited = editRec(published, { payload: { pergunta_sugerida: "Nova pergunta" } }, "Admin", AT);
  assertEquals([edited.version, edited.status, edited.history.length], [2, "rascunho", 1]); // editar exige nova aprovação
  const back = rollbackRec({ ...published, ...edited } as RecRow, "Admin", AT)!;
  assertEquals([back.version, back.status, back.payload.pergunta_sugerida, back.history.length], [3, "publicada", r.payload.pergunta_sugerida, 2]);
  assertEquals(rollbackRec(cur, "Admin", AT), null);
  // Nova rodada não desfaz o que a equipe editou ou aprovou.
  assertEquals(Object.keys(mergeRec({ ...cur, edited: true }, r)).sort(), ["evidence", "frequency"]);
  assert("title" in mergeRec(cur, r));
});
Deno.test("o agente só recebe o playbook publicado do produto em conversa (a instrução de produção não é alterada)", () => {
  const recs = [
    { kind: "playbook", status: "publicada", product: "Scanner X", payload: { pergunta_sugerida: "Qual o orçamento previsto?", contexto: "quando falar de investimento" } },
    { kind: "playbook", status: "aprovada", product: "Scanner X", payload: { pergunta_sugerida: "Aprovada mas não publicada" } },
    { kind: "playbook", status: "publicada", product: "Impressora Y", payload: { pergunta_sugerida: "De outro produto" } },
    { kind: "knowledge", status: "em_revisao", product: "Scanner X", payload: { texto: "Afirmação em revisão" } },
    { kind: "knowledge", status: "publicada", product: "Scanner X", payload: { texto: "Fala original", texto_validado: "Informação revisada", rag: { source_id: "s1" } } },
    { kind: "knowledge", status: "publicada", product: "Scanner X", payload: { texto_validado: "Publicada só na lista, fora da base" } },
  ];
  const out = playbookLines(recs, "Scanner X");
  assertEquals(out.perguntas.length, 1); assert(out.perguntas[0].startsWith("Qual o orçamento previsto?"));
  assertEquals(out.conhecimento, ["Informação revisada"]);
  assertEquals(playbookLines(recs, null), { perguntas: [], conhecimento: [] });
});
Deno.test("lacuna de marketing: só temas recorrentes viram necessidade; busca e classificação ficam em revenue-intel-homolog_test", () => {
  assertEquals(marketingNeeds([row("a")]).length, 0); // uma reunião só não é recorrência
  const needs = marketingNeeds([row("a"), row("b")]);
  const obj = needs.find((n) => n.key === "objecao:preco_acima_orcamento")!;
  assertEquals([obj.frequency, obj.payload.origem, obj.product], [2, "objecao", "Scanner X"]);
  assert(needs.some((n) => n.payload.origem === "demanda_nao_atendida" && n.frequency === 2));
});
Deno.test("enriquecimento da base e isolamento de informações pessoais: só afirmação técnica do vendedor entra, sempre em revisão", () => {
  const k = knowledgeCandidates([row("a"), row("b")]);
  assertEquals(k.map((x) => x.classification).sort(), ["afirmacao_nao_verificada", "lacuna_de_conhecimento"]);
  assertEquals(k[0].frequency, 2); // a mesma afirmação em duas reuniões é um item só
  const all = JSON.stringify(k);
  assert(!all.includes("R$ 9.000") && !all.includes("doutora Ana") && !all.includes("sócio"), "dados do cliente não entram no conhecimento");
  assert(!k.some((x) => x.classification === "fato_tecnico_validado")); // nada nasce validado
});
Deno.test("reuniões antigas: o contexto reconstruído nunca traz briefing nem respostas pré-reunião", () => {
  const md = reconstructMetadata({ riId: "ri1", happenedAt: AT, lead: { id: "l1", nome: "Ana", uf: "SP" }, dealId: "d1", seller: { id: "tm1", nome: "Lucas" }, state: { calendar_event_id: "ev", deal_id: 77 }, title: "Apresentação", now: AT })!;
  assertEquals([md.qualificacao.origem, md.qualificacao.briefing_comercial, md.qualificacao.respostas_formulario, md.qualificacao.lead_score_pre], ["contexto_historico_reconstruido", null, null, null]);
  assertEquals(contextStatus({ lead_id: "l1", metadata: md }), "contexto_reconstruido");
  assertEquals(contextStatus({ lead_id: "l1", metadata: { identificacao: { meeting_id: "m" }, qualificacao: { briefing_comercial: "x" } } }), "briefing_original");
  assertEquals(contextStatus({ lead_id: "l1", metadata: { identificacao: { meeting_id: "m" }, qualificacao: {} } }), "ficha_sem_briefing");
  assertEquals([contextStatus({ lead_id: "l1" }), contextStatus({ lead_id: null })], ["metadados_incompletos", "sem_vinculo"]);
  assertEquals(reconstructMetadata({ riId: "ri1", happenedAt: AT, lead: null, dealId: null, seller: null, state: null, title: "x", now: AT }), null);
});
Deno.test("permissões: vendedor não acessa fila, recomendações, eficiência do SDR nem importação; a fila só roda com a chave de serviço (simulação)", async () => {
  class HttpError extends Error { constructor(m: string, public status = 400) { super(m); } }
  const sb = new Proxy({}, { get: () => () => { throw new Error("o banco não deveria ser consultado"); } });
  const acts = revenueIntelActions({ sb, HttpError, parse: (_s, d) => d as never, aiFail: (e) => { throw e; }, logTimeline: () => Promise.resolve() });
  const seller = { userId: "u", tm: { id: "tm1", nome_completo: "Lucas" }, actor: { isAdmin: false }, displayName: "Lucas" };
  for (const a of ["ri_auto_get", "ri_auto_set", "ri_auto_retry", "ri_sdr", "ri_rec_refresh", "ri_rec_list", "ri_rec_save", "ri_rec_move", "ri_rec_rollback", "ri_backfill", "ri_analyze", "ri_import_existing"]) {
    const e = await assertRejects(() => acts[a](seller, { id: "x", kind: "playbook" })) as HttpError;
    assertEquals(e.status, 403, a);
  }
  const admin = { ...seller, actor: { isAdmin: true } };
  assertEquals(((await assertRejects(() => acts.ri_auto_run(admin, {}))) as HttpError).status, 403); // nem administrador dispara a fila por login
});
