// Homologação: auditoria das transcrições, comparecimento, matriz, base central de conhecimento e busca híbrida (regras puras).
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { HOMOLOG_FEATURES, LEGACY_TEXT_LIMIT, attendanceState, attendanceSummary, auditMeeting, estimateCost, homologMatrix, homologNext, homologQueue, isHomologRecord, selectHomolog, speakers, type AuditInput } from "./revenue-intel-homolog.ts";
import { RI_RAG_SYSTEM, contentVerdict, evalVerdict, mergeHits, personalData, ragPlan, subjectWords, type Hit, type RagPlanInput } from "./revenue-intel-knowledge.ts";

const NOW = new Date("2026-12-11T12:00:00Z");
const FOOTER = "\nRevise as anotações do Gemini para verificar se estão corretas. Elas podem conter erros. As pessoas também podem alterar o texto depois que ele for criado.";
const talk = (a: string, b: string, n: number) => Array.from({ length: n }, (_, i) => `${a}: fala ${i} sobre o produto e a rotina da clínica\n${b}: resposta ${i} com mais detalhes do caso`).join("\n");
const base = (over: Partial<AuditInput> = {}): AuditInput => {
  const transcript = over.transcript ?? talk("Oraculo SmartDent", "Júlio Matheus", 60) + FOOTER;
  return { id: "m1", title: "Reunião do Meet", happened_at: "2026-12-01T15:00:00Z", chars: transcript.length, transcript, status: "importada", engine_version: 1, seller_name: "Patricia Gastaldi", team_member_id: "tm1", lead_id: "l1", lead_name: "Júlio Matheus", deal_id: null, product: "Impressora 3D", ref_deal: { id: "d1", lead_id: "l1", owner_name: "Patricia Gastaldi", status: "aberta", pipeline: "Funil de vendas" }, ...over };
};

Deno.test("auditoria: transcrição completa, com lead, produto e negócio vinculável é elegível; fala pela conta organizadora vira pendência", () => {
  const a = auditMeeting(base());
  assertEquals([a.integridade, a.lead, a.negocio, a.tipo, a.elegivel, a.vendedor], ["completa", "identificado", "vinculavel", "comercial_provavel", true, "indeterminado"]);
  assert(a.fala_pela_conta_organizadora && a.pendencias.some((p) => p.includes("conta organizadora")));
  assert(a.custo_estimado!.creditos > 0);
});
Deno.test("auditoria: corte em 60 mil caracteres sem rodapé é truncamento e tira a reunião da seleção", () => {
  const cut = (talk("Oraculo SmartDent", "Paulo Sthel", 900)).slice(0, LEGACY_TEXT_LIMIT);
  const a = auditMeeting(base({ transcript: cut, chars: LEGACY_TEXT_LIMIT, lead_name: "Paulo Sthel" }));
  assertEquals([a.integridade, a.truncada, a.elegivel], ["truncada", true, false]);
});
Deno.test("auditoria: trecho curto e cadastro de teste nunca são reunião comercial", () => {
  const frag = auditMeeting(base({ transcript: "Teste de Sistema: olá" + FOOTER, chars: 60, lead_name: "22/8/2023 Zapier: Smart Dent | Plug & Play" }));
  assertEquals([frag.integridade, frag.lead, frag.tipo, frag.elegivel, frag.custo_estimado], ["fragmento", "cadastro_de_teste", "teste_interno", false, null]);
});
Deno.test("auditoria: apresentador diferente do vendedor registrado e cliente que não confere com o cadastro são apontados, não corrigidos", () => {
  const a = auditMeeting(base({ transcript: talk("Lucas Fontana", "Diogo Mazzoni", 60) + FOOTER, lead_name: "Diogo Mazzoni" }));
  assertEquals([a.vendedor, a.apresentador, a.vendedor_registrado], ["diverge", "Lucas Fontana", "Patricia Gastaldi"]);
  const b = auditMeeting(base({ transcript: talk("Lucas Fontana", "Amanda Sakamoto", 60) + FOOTER, lead_name: "Rafael Rodrigues" }));
  assertEquals([b.lead, b.elegivel], ["nao_confere", false]);
  assertEquals(speakers("Resumo da reunião: texto\n" + talk("Ana", "Bia", 3)).map((s) => s.nome), ["Ana", "Bia"]); // título de seção não é falante
});
Deno.test("seleção: até cinco completas, garantindo um segundo apresentador quando existe; sem não comercial completa, diz o motivo", () => {
  const mk = (id: string, seller: string, n: number) => auditMeeting(base({ id, transcript: talk(seller, "Júlio Matheus", n) + FOOTER, seller_name: seller }));
  const audits = [mk("a", "Patricia Gastaldi", 90), mk("b", "Patricia Gastaldi", 80), mk("c", "Patricia Gastaldi", 70), mk("d", "Patricia Gastaldi", 60), mk("e", "Patricia Gastaldi", 50), mk("f", "Danilo Henrique", 40)];
  const s = selectHomolog(audits);
  assertEquals([s.comerciais.length, s.comerciais.includes("f"), s.comerciais.includes("e"), s.apresentadores, s.suficiente, s.nao_comercial], [5, true, false, 2, true, null]);
  assert(s.motivo_nao_comercial && s.custo_total.creditos > 0);
  const c = estimateCost(45_000);
  assert(c.creditos > 3 && c.creditos < 6 && c.minimo < c.creditos && c.maximo > c.creditos);
});

Deno.test("comparecimento: sem transcrição e sem confirmação a reunião é 'não verificada' e nunca entra como falta", () => {
  const past = "2026-12-10T15:00:00Z", future = "2026-12-20T15:00:00Z";
  assertEquals(attendanceState({ status: "created", scheduled_end: past, analysis_status: "no_notes" }, NOW), "nao_verificada");
  assertEquals(attendanceState({ status: "created", scheduled_end: past, analysis_status: "done" }, NOW), "realizada_com_transcricao");
  assertEquals(attendanceState({ status: "created", scheduled_end: past, analysis_status: "no_notes", activity_done: true }, NOW), "realizada_com_evidencia");
  assertEquals(attendanceState({ status: "created", scheduled_end: past, analysis_status: "no_notes", attendance: { state: "nao_compareceu" } }, NOW), "nao_compareceu");
  assertEquals(attendanceState({ status: "cancelled", scheduled_end: past, analysis_status: null }, NOW), "cancelada");
  assertEquals(attendanceState({ status: "created", scheduled_end: future, analysis_status: null }, NOW), "agendada");
  assertEquals(attendanceState({ status: "pending_schedule", scheduled_end: null, analysis_status: null }, NOW), null);
  // 16 sem transcrição e 15 com: antes isso virava 48% de comparecimento; agora é 100% das confirmadas, com 48% de cobertura.
  const items = [...Array(15).fill({ status: "created", scheduled_end: past, analysis_status: "done" }), ...Array(16).fill({ status: "created", scheduled_end: past, analysis_status: "no_notes" })];
  const s = attendanceSummary(items, NOW);
  assertEquals([s.comparecimento_pct, s.ausencia_pct, s.cobertura_pct, s.por.nao_verificada, s.confirmadas], [100, 0, 48, 16, 15]);
  const vazio = attendanceSummary([], NOW);
  assertEquals([vazio.comparecimento_pct, vazio.ausencia_pct, vazio.cobertura_pct], [null, null, null]);
});

Deno.test("matriz: sem percentual geral; bloqueio e marca manual com evidência definem a situação operacional", () => {
  const m = homologMatrix({ comparecimento: { status: "homologada", evidencia: "Conferido com 31 reuniões reais.", por: "Admin", em: "2026-12-11T12:00:00Z" } }, { analise: { n: 0, ultima: null, erro: null, texto: "0 análises" } });
  const line = (k: string) => m.linhas.find((l) => l.key === k)!;
  assertEquals([line("comparecimento").operacional, line("seguranca_pasta").operacional, line("analise").operacional, line("analise").evidencia], ["homologada", "bloqueada", "pendente", "0 análises"]);
  assertEquals(m.resumo.total, HOMOLOG_FEATURES.length);
  assertEquals(m.resumo.homologadas + m.resumo.reprovadas + m.resumo.bloqueadas + m.resumo.pendentes, m.resumo.total);
  assertEquals(m.projeto_homologado, false);
  assert(!("percentual" in m.resumo));
  assert(HOMOLOG_FEATURES.every((f) => f.criterio.length > 10));
});
Deno.test("fila de homologação: sem autorização registrada nada roda; cada reunião roda uma vez", () => {
  const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
  assertEquals(homologNext(homologQueue({ queue: { ids } })), null);
  const q = homologQueue({ queue: { ids, authorized_by: "Usuário (chat)", authorized_at: "2026-12-11T12:00:00Z", done: [ids[0]] } });
  assertEquals(homologNext(q), ids[1]);
  assertEquals(homologNext({ ...q, failed: { [ids[1]]: "erro" } }), null);
  assert(isHomologRecord({ metadata: { homologacao: { ativo: true } } }) && !isHomologRecord({ metadata: {} }));
});

const rec = (over: Record<string, unknown> = {}) => ({ id: "rec-1", kind: "knowledge", status: "aprovada", version: 2, title: "Resina Vitality: resistência flexural", product: "Resina Vitality", classification: "fato_tecnico_validado", payload: { tipo: "afirmacao_nao_verificada", texto: "Fala do vendedor", texto_validado: "A resina Vitality tem resistência flexural de 147 MPa após a pós-cura indicada.", fonte: "Ficha técnica oficial rev. 2026" }, evidence: [{ id: "m1", data: "2026-12-01", titulo: "Reunião com Júlio Matheus" }], ...over });
const plan = (over: Partial<RagPlanInput> = {}) => ragPlan({ rec: rec() as RagPlanInput["rec"], existing: [], entities: [{ id: "e1", canonical_name: "Resina Vitality" }], openConflicts: 0, blockingRules: [], clientNames: ["Júlio Matheus"], reviewer: "Admin", now: "2026-12-11T12:00:00Z", ...over });

Deno.test("base central: conhecimento aprovado com texto validado e fonte gera fonte revisada, com versão e evidências sem dados de cliente", () => {
  const p = plan();
  assertEquals([p.pode, p.bloqueios.length, p.source.source_system, p.source.source_record_id, p.source.validation_status, p.source.authority_level, p.source.version], [true, 0, RI_RAG_SYSTEM, "rec-1:v2", "reviewed", 60, "2"]);
  assertEquals(p.source.raw_text.includes("147 MPa"), true);
  const meta = JSON.stringify(p.source.metadata) + p.chunk.chunk_text;
  assert(!meta.includes("Júlio") && !meta.includes("Fala do vendedor"), "nome do cliente e fala original não vão para a base");
  assertEquals(p.source.metadata.evidencias, [{ reuniao_id: "m1", data: "2026-12-01" }]);
});
Deno.test("base central: sem aprovação, sem fonte, tipo não permitido ou dado pessoal → bloqueado", () => {
  assert(!plan({ rec: rec({ status: "em_revisao" }) as RagPlanInput["rec"] }).pode);
  assert(plan({ rec: rec({ payload: { texto_validado: "A resina Vitality tem resistência flexural de 147 MPa." } }) as RagPlanInput["rec"] }).bloqueios.some((b) => b.includes("fonte")));
  for (const t of ["afirmacao_nao_verificada", "objecao_do_cliente", "informacao_pessoal", "lacuna_de_conhecimento", "experiencia_individual"]) assert(!plan({ rec: rec({ classification: t }) as RagPlanInput["rec"] }).pode, t);
  const pii = plan({ rec: rec({ payload: { texto_validado: "O doutor Júlio Matheus confirmou que a resina resiste 147 MPa.", fonte: "Ficha técnica oficial" } }) as RagPlanInput["rec"] });
  assert(!pii.pode && pii.bloqueios.some((b) => b.includes("dado pessoal")));
  assertEquals(personalData("Falar com ana@clinica.com ou (16) 99750-1531"), ["e-mail", "telefone"]);
  assertEquals(personalData("A resina tem 147 MPa de resistência."), []);
});
Deno.test("base central: duplicidade não grava de novo; conflito exige resolução descrita; comercial entra com peso menor", () => {
  const dup = plan({ existing: [{ source_id: "s9", title: "Vitality", text: "A resina Vitality tem resistência flexural de 147 MPa após a pós-cura indicada.", authority: 70, validation: "reviewed", source_type: "resin_doc" }] });
  assertEquals([dup.pode, dup.duplicado?.source_id], [false, "s9"]);
  const conf = plan({ blockingRules: ["Não afirmar resistência sem citar a pós-cura."] });
  assert(!conf.pode && conf.em_conflito && conf.bloqueios.some((b) => b.includes("conflito")));
  const solved = plan({ blockingRules: ["Regra"], rec: rec({ payload: { texto_validado: "A resina Vitality tem resistência flexural de 147 MPa após a pós-cura indicada.", fonte: "Ficha técnica oficial", conflito_resolvido: "Texto passou a citar a pós-cura, como a regra exige." } }) as RagPlanInput["rec"] });
  assert(solved.pode && solved.source.metadata.conflito_resolvido);
  const com = plan({ rec: rec({ classification: "informacao_comercial" }) as RagPlanInput["rec"] });
  assertEquals([com.source.authority_level, com.source.is_marketing], [40, true]);
});

const hit = (over: Partial<Hit> = {}): Hit => ({ tipo: "artigo", titulo: "Scanner X: guia de instalação", ref: "x", atualizado_em: "2026-06-01T00:00:00Z", oficial: true, vias: ["titulo"], ...over });
Deno.test("busca híbrida: material que só cita o produto não é adequado; 'suficiente' só depois de conferir o conteúdo", () => {
  const need = { origem: "objecao", texto: "Scanner X é caro demais, qual o retorno do investimento", produto: "Scanner X" };
  assertEquals(subjectWords(need.texto, need.produto).includes("scanner"), false);
  assertEquals(contentVerdict(need, [], NOW).classificacao, "nao_encontrado");
  assertEquals(contentVerdict(need, [hit()], NOW).classificacao, "nao_relacionado");
  const partial = contentVerdict(need, [hit({ titulo: "Retorno do investimento com o Scanner X", vias: ["titulo", "texto"] })], NOW);
  assertEquals([partial.classificacao, partial.fontes.length, partial.avaliado_por], ["parcialmente_suficiente", 1, "regra"]);
  assertEquals(contentVerdict(need, [hit({ titulo: "Retorno do investimento com o Scanner X", atualizado_em: "2023-01-01T00:00:00Z" })], NOW).classificacao, "necessita_atualizacao");
  assertEquals(contentVerdict({ ...need, origem: "afirmacao_tecnica" }, [hit()], NOW).classificacao, "validacao_tecnica");
  // Achado pelo significado com alta semelhança conta como relacionado mesmo sem as mesmas palavras.
  assertEquals(contentVerdict(need, [hit({ titulo: "Quanto tempo o equipamento leva para se pagar", vias: ["significado"], semelhanca: 0.82 })], NOW).classificacao, "parcialmente_suficiente");
});
Deno.test("busca híbrida: resultados dos vários caminhos são unidos sem repetir; avaliação só aceita materiais enviados", () => {
  const merged = mergeHits([[hit({ titulo: "Retorno do investimento", vias: ["titulo"] })], [hit({ titulo: "Retorno do Investimento", vias: ["significado"], trecho: "Em 14 meses o scanner se paga.", semelhanca: 0.8 })], [hit({ titulo: "Outro", vias: ["drive"] })]]);
  assertEquals([merged.length, merged[0].vias.sort().join(","), merged[0].trecho], [2, "significado,titulo", "Em 14 meses o scanner se paga."]);
  const ok = evalVerdict({ classificacao: "suficiente", justificativa: "Responde com prazo de retorno.", por_conteudo: [{ titulo: "Retorno do investimento", responde: "sim", motivo: "Traz o prazo." }, { titulo: "Inventado", responde: "sim", motivo: "x" }] }, merged);
  assertEquals([ok.classificacao, ok.fontes.length, ok.avaliado_por], ["suficiente", 1, "avaliacao_do_conteudo"]);
  // "Suficiente" sem nenhum material respondendo por inteiro é rebaixado.
  assertEquals(evalVerdict({ classificacao: "suficiente", justificativa: "", por_conteudo: [{ titulo: "Retorno do investimento", responde: "parcial", motivo: "" }] }, merged).classificacao, "parcialmente_suficiente");
});
