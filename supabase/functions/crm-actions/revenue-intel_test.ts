import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { leadScore, leadTemperature, matchSeller, normalizeAnalysis, ragContext, riDashboard, sellerScore } from "./revenue-intel.ts";

Deno.test("score do lead é a média ponderada 20/20/15/15/15/15", () => {
  assertEquals(leadScore({ aderencia: 100, necessidade: 100, autoridade: 0, orcamento: 0, prazo: 0, engajamento: 0 }), 40);
  assertEquals(leadScore({ aderencia: 80, necessidade: 60, autoridade: 40, orcamento: 40, prazo: 20, engajamento: 100 }), 58);
  assertEquals(leadScore(null), 0);
});
Deno.test("temperatura: 70+ quente, 45–69 morno, abaixo frio", () => {
  assertEquals([leadTemperature(70), leadTemperature(69), leadTemperature(45), leadTemperature(44)], ["quente", "morno", "morno", "frio"]);
});
Deno.test("score do vendedor é metade técnica, metade comportamento", () => assertEquals(sellerScore(90, 50), 70));
Deno.test("a análise ignora o score pronto da IA e sempre lista as 11 categorias", () => {
  const a = normalizeAnalysis({ lead: { score: 99, criterios: { aderencia: 50, necessidade: 50, autoridade: 50, orcamento: 50, prazo: 50, engajamento: 500 } }, portfolio: { cobertura: [{ categoria: "resinas 3d", citou: true, produtos: ["Vitality"], evidencia: "x" }] }, objecoes: [{ categoria: "xyz", fala: "caro" }] });
  assertEquals(a.lead.score, 58); assertEquals(a.lead.temperatura, "morno");
  assertEquals(a.portfolio.cobertura.length, 11); assertEquals(a.portfolio.cobertura.find((c) => c.categoria === "Resinas 3D")?.citou, true);
  assertEquals(a.objecoes[0].categoria, "outro"); assertEquals(a.objecoes[0].tratada, "nao");
});
Deno.test("RAG: só fontes técnicas, sem repetir, maior autoridade primeiro", () => {
  const r = ragContext([
    { title: "A", source_type: "transcricao_vendas", text: "fala antiga", authority: 90, query: "q" },
    { title: "B", source_type: "catalog_product", text: "ficha", authority: 70, query: "q" },
    { title: "C", source_type: "method_doc", text: "apostila", authority: 80, query: "q" },
    { title: "B", source_type: "catalog_product", text: "ficha", authority: 70, query: "q2" },
  ], ["Não afirmar X", "Não afirmar X"]);
  assertEquals(r.sources.map((s) => s.title), ["C", "B"]);
  assertEquals(r.text.match(/Não afirmar X/g)?.length, 1);
});
Deno.test("vendedor só é sugerido quando o nome bate com uma única pessoa", () => {
  const team = [{ id: "1", nome_completo: "Paulo Sérgio Silva" }, { id: "2", nome_completo: "Paulo Roberto" }, { id: "3", nome_completo: "Evandro Silva" }];
  assertEquals(matchSeller("Paulo Silva", team)?.id, "1");
  assertEquals(matchSeller("Paulo", team), null);
  assertEquals(matchSeller("Evandro", team)?.id, "3");
});
Deno.test("painel: médias, objeções tratadas e cobertura por categoria", () => {
  const mk = (id: string, crit: number, tratada: string) => ({ id, title: id, happened_at: null, team_member_id: "t1", seller_name: "Ana", client_name: "C", lead_score: null, seller_score: null, interest: null,
    analysis: normalizeAnalysis({ lead: { criterios: { aderencia: crit, necessidade: crit, autoridade: crit, orcamento: crit, prazo: crit, engajamento: crit } }, vendedor: { tecnica: { score: 80 }, comportamento: { score: 60 } }, objecoes: [{ categoria: "preco", fala: "caro", tratada }], portfolio: { cobertura: [{ categoria: "Softwares", citou: true }] } }) });
  const d = riDashboard([mk("a", 80, "sim"), mk("b", 40, "nao"), { ...mk("c", 0, "nao"), analysis: null }]);
  assertEquals([d.total, d.analisadas, d.lead_score_medio, d.vendedor_score_medio], [3, 2, 60, 70]);
  assertEquals(d.temperaturas, { quente: 1, morno: 0, frio: 1 });
  assertEquals(d.objecoes[0], { categoria: "preco", total: 2, tratadas: 1, parciais: 0, taxa_tratamento: 50 });
  assertEquals(d.cobertura.find((c) => c.categoria === "Softwares")?.pct, 100);
  assertEquals(d.vendedores[0].reunioes, 2);
});
