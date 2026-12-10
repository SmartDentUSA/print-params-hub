import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { buildAnalysis, leadScoring, matchEntities, matchSeller, meetingOutcome, qualityGate, quotePosition, ragContext, sellerScoring } from "./revenue-intel.ts";
import { riAggregate, type RiRow } from "./revenue-intel-dashboard.ts";

const dim = (dimensao: string, nota: number | null) => ({ dimensao, conhecida: nota != null, nota });
Deno.test("qualificação: informação desconhecida não vira zero e reduz a cobertura", () => {
  const s = leadScoring([dim("necessidade", 80), dim("aderencia", 80), dim("financeiro", null), dim("autoridade", 40), dim("urgencia", null), dim("engajamento", 100)]);
  assertEquals(s.cobertura, 70); assertEquals(s.score, 76); assertEquals(s.classificacao, "quente");
});
Deno.test("qualificação incompleta: abaixo de 60% do peso conhecido não há score", () => {
  const s = leadScoring([dim("necessidade", 90), dim("aderencia", 90), dim("financeiro", null), dim("autoridade", null), dim("urgencia", null), dim("engajamento", null)]);
  assertEquals([s.cobertura, s.score, s.score_parcial, s.classificacao], [40, null, 90, "incompleta"]);
});
Deno.test("temperatura: 70+ quente, 45–69 morno, abaixo frio", () => {
  const all = (n: number) => leadScoring(["necessidade", "aderencia", "financeiro", "autoridade", "urgencia", "engajamento"].map((k) => dim(k, n))).classificacao;
  assertEquals([all(70), all(69), all(45), all(44)], ["quente", "morno", "morno", "frio"]);
});
Deno.test("vendedor: média só das competências observadas; menos de 5 não gera nota", () => {
  assertEquals(sellerScoring([80, 60, 70, 90, 50].map((nota) => ({ avaliada: true, nota })).concat([{ avaliada: false, nota: null as unknown as number }])), { score: 70, avaliadas: 5 });
  assertEquals(sellerScoring([{ avaliada: true, nota: 0 }, { avaliada: true, nota: 0 }]).score, null);
});
Deno.test("fala só é evidência verificada quando está na transcrição", () => {
  const t = "00:10 Ana: Eu já tenho um scanner da Medit e mando tudo para o laboratório.\n00:40 Carlos: Entendi.";
  const n = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  assertEquals(quotePosition(n, "Eu já tenho um scanner da Medit") != null, true);
  assertEquals(quotePosition(n, "Vou comprar amanhã sem falta nenhuma"), null);
});
const triage = { tipo: "apresentacao_comercial", confianca: 90, cliente_nome: "Ana", vendedor_nome: "Carlos" };
const T = "00:10 Ana: Eu acho caro demais para o meu volume hoje.\n00:20 Carlos: A resina serve para coroas definitivas.";
Deno.test("reunião não comercial não recebe nota de lead nem de vendedor", () => {
  const a = buildAnalysis({ ...triage, tipo: "reuniao_interna" }, { lead_dimensoes: [] }, { competencias: [] }, T);
  assertEquals([a.elegivel, a.lead, a.vendedor], [false, null, null]);
});
Deno.test("análise: nota ausente fica nula, objeção exige subcategoria e fala, validada exige fonte, elegível exige base", () => {
  const a = buildAnalysis(triage, {
    lead_dimensoes: [{ dimensao: "necessidade", conhecida: true, nota: 80 }, { dimensao: "financeiro", conhecida: false, nota: 0 }],
    objecoes: [{ subcategoria: "preco_acima_orcamento", fala: "Eu acho caro demais para o meu volume hoje", situacao: "resolvida", tipo: "objecao" }, { subcategoria: "inexistente", fala: "Eu acho caro demais" }, { subcategoria: "tempo_retorno", fala: "" }],
  }, {
    competencias: [{ competencia: "fechamento", avaliada: false, nota: 0 }, { competencia: "escuta_ativa", avaliada: true, nota: 70 }],
    afirmacoes: [{ afirmacao: "A resina serve para coroas definitivas", classificacao: "validada", fonte: "" }],
    produtos: [{ produto: "Smart Print Bio Vitality", categoria: "Resinas 3D", status: "elegivel_nao_explorado", fonte: "", evidencia: "" }, { produto: "GlazeON", categoria: "Finalização", status: "elegivel_nao_explorado", fonte: "Ficha GlazeON" }],
  }, T, { openOpportunities: ["GlazeON Splint"] });
  assertEquals(a.lead!.dimensoes.find((d) => d.dimensao === "financeiro")!.nota, null);
  assertEquals(a.lead!.classificacao, "incompleta");
  assertEquals(a.objecoes.length, 1); assertEquals(a.objecoes[0].categoria, "financeiro_credito"); assertEquals(a.objecoes[0].momento, "inicio"); assertEquals(a.objecoes[0].evidencia.verificada, true);
  assertEquals(a.vendedor!.competencias.find((c) => c.competencia === "fechamento")!.nota, null); assertEquals(a.vendedor!.score, null);
  assertEquals(a.tecnica!.afirmacoes[0].classificacao, "nao_verificada");
  assertEquals(a.portfolio!.produtos.map((p) => p.status), ["potencial_investigar", "elegivel_nao_explorado"]);
  assertEquals(a.portfolio!.produtos[1].ja_no_crm, true);
});
Deno.test("RAG: identifica produto por apelido como palavra inteira, sem casar dentro de outra palavra", () => {
  const ents = [{ id: "1", entity_type: "product", canonical_name: "Aoralscan 3" }, { id: "2", entity_type: "resin", canonical_name: "Smart Print Bio Vitality" }];
  const m = matchEntities(["scanner intraoral BLZ", "resina Vitality"], ents, [{ entity_id: "1", alias: "aoral" }, { entity_id: "2", alias: "Vitality" }]);
  assertEquals(m.map((e) => e.id), ["2"]);
});
Deno.test("RAG: fatos revisados primeiro, fontes técnicas apenas, consultas sem resultado registradas", () => {
  const r = ragContext({
    queries: ["vitality indicacoes", "prazo de entrega"], products: ["Vitality", "Medit i600"], entities: [{ id: "2", entity_type: "resin", canonical_name: "Smart Print Bio Vitality", citado: "Vitality" }],
    claims: [{ entity: "Smart Print Bio Vitality", predicate: "indicação", value: "coroas", status: "generated", expired: false }, { entity: "Smart Print Bio Vitality", predicate: "cura", value: "405 nm", status: "reviewed", expired: false }],
    relations: [], rules: [{ entity: null, type: "block", text: "Nunca informar preço." }], conflicts: [],
    hits: [{ title: "Ficha Vitality", source_type: "resin_document", text: "Indicada para coroas.", authority: 90, query: "vitality indicacoes" }, { title: "Conversa antiga", source_type: "transcricao_vendas", text: "x", authority: 99, query: "prazo de entrega" }],
  });
  assertEquals(r.text.indexOf("[REVISADO]") < r.text.indexOf("[NÃO REVISADO]"), true);
  assertEquals(r.audit.fontes.map((f) => f.title), ["Ficha Vitality"]);
  assertEquals(r.audit.consultas_sem_resultado, ["prazo de entrega"]); assertEquals(r.audit.produtos_sem_cadastro, ["Medit i600"]);
  assertEquals([r.audit.fatos, r.audit.fatos_revisados], [2, 1]);
});
Deno.test("vendedor só é sugerido quando o nome bate com uma única pessoa", () => {
  const team = [{ id: "a", nome_completo: "Ana Paula Souza" }, { id: "b", nome_completo: "Ana Lima" }, { id: "c", nome_completo: "Carlos Dias" }];
  assertEquals(matchSeller("Ana Souza", team)?.id, "a"); assertEquals(matchSeller("Ana", team), null); assertEquals(matchSeller("carlos", team)?.id, "c");
});
Deno.test("resultado: negócio vinculado manda; sem ele, só fechamentos depois da reunião", () => {
  assertEquals(meetingOutcome("2026-11-10T12:00:00Z", { status: "ganha" }, []), "ganho");
  assertEquals(meetingOutcome("2026-11-10T12:00:00Z", null, [{ status: "ganha", closed_at: "2026-10-01T00:00:00Z", created_at: null }]), "sem_vinculo");
  assertEquals(meetingOutcome("2026-11-10T12:00:00Z", null, [{ status: "perdida", closed_at: "2026-11-20T00:00:00Z", created_at: null }, { status: "aberta", closed_at: null, created_at: null }]), "aberto");
});
Deno.test("lote só é liberado com 5 comerciais (2 vendedores) e 1 não comercial aprovadas", () => {
  const r = (eligible: boolean, tm: string, review_status = "aprovada") => ({ engine_version: 2, status: "analisada", review_status, eligible, team_member_id: tm });
  assertEquals(qualityGate([r(true, "a"), r(true, "a"), r(true, "a"), r(true, "b"), r(true, "b")]).liberado, false);
  assertEquals(qualityGate([r(true, "a"), r(true, "a"), r(true, "a"), r(true, "a"), r(true, "a"), r(false, "a")]).liberado, false);
  assertEquals(qualityGate([r(true, "a"), r(true, "a"), r(true, "a"), r(true, "b"), r(true, "b"), r(false, "a")]).liberado, true);
  assertEquals(qualityGate(Array.from({ length: 12 }, () => r(true, "a", "pendente"))).pode_analisar, false);
});
Deno.test("painel: reunião interna, motor antigo e trecho curto ficam fora dos indicadores", () => {
  const an = (tipo: string) => buildAnalysis({ ...triage, tipo }, {
    lead_dimensoes: ["necessidade", "aderencia", "financeiro", "autoridade", "urgencia", "engajamento"].map((k) => ({ dimensao: k, conhecida: true, nota: 80 })),
    objecoes: [{ subcategoria: "preco_acima_orcamento", fala: "Eu acho caro demais para o meu volume hoje", situacao: "indeterminada", tipo: "objecao" }],
  }, { competencias: ["conhecimento_tecnico", "escuta_ativa", "comunicacao", "empatia", "fechamento"].map((k) => ({ competencia: k, avaliada: true, nota: 60 })), produtos: [{ produto: "GlazeON", categoria: "Finalização", status: "elegivel_nao_explorado", fonte: "Ficha", aplicacoes: ["coroas_sobre_dente"] }] }, T);
  const row = (id: string, o: Partial<RiRow>): RiRow => ({ id, title: id, happened_at: "2026-11-10T12:00:00Z", source: "meet", status: "analisada", link_status: "confirmado", engine_version: 2, eligible: true, meeting_type: "apresentacao_comercial", review_status: "pendente", team_member_id: "a", seller_name: "Carlos", client_name: "Ana", lead_id: null, deal_id: null, pipeline_id: null, content_hash: id, chars: 9000, error: null, analysis: an("apresentacao_comercial"), outcome: "ganho", loss_reason: null, perfil: null, ...o });
  const d = riAggregate([row("1", {}), row("2", { outcome: "perdido" }), row("3", { eligible: false, meeting_type: "reuniao_interna", analysis: an("reuniao_interna") }), row("4", { engine_version: 1 }), row("5", { status: "importada", analysis: null, chars: 900 })]);
  assertEquals([d.processamento.transcricoes, d.processamento.fragmentos, d.processamento.analisadas, d.processamento.elegiveis, d.processamento.motor_anterior], [5, 1, 3, 2, 1]);
  assertEquals(d.executiva.conversao.taxa, 50); assertEquals(d.amostra_ok, false); assertEquals(d.executiva.recomendacoes.length, 0);
  assertEquals(d.objecoes.pareto[0].sub, "preco_acima_orcamento"); assertEquals(d.objecoes.pareto[0].taxa_resolucao, 0); assertEquals(d.objecoes.pareto[0].incidencia_pct, 100);
  assertEquals(d.vendedores[0].reunioes, 2); assertEquals(d.vendedores[0].amostra_ok, false); assertEquals(d.vendedores[0].competencias.construcao_roi, { media: null, n: 0 });
  assertEquals(d.portfolio.cross_sell[0].n, 2); assertEquals(d.portfolio.matriz.cells["coroas_sobre_dente|Finalização"].elegiveis, 2);
});
