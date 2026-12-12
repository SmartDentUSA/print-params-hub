import { assertEquals, assert } from "jsr:@std/assert@1";
import { loadKnowledge } from "./sdr-adaptive-load.ts";

function database() {
  const calls: { table: string; filters: [string, unknown][] }[] = [];
  const rows: Record<string, any[]> = {
    system_a_catalog: [{ name: "Edge Mini", description: "Impressora odontológica", extra_data: { applications: "Próteses e bases de dentadura: materiais compatíveis.", clinical_brain: { anti_hallucination_rules: ["Não prometer compatibilidade com qualquer resina."] } } }],
    rag_v3_entities: [{ id: "edge" }], rag_v3_claims: [],
    rag_v3_source_entities: [{ source_id: "manual" }],
    rag_v3_rules: [{ entity_id: "edge", rule_text: "Não afirmar indicação clínica sem fonte.", validation_status: "reviewed", active: true, priority: 5 }, { entity_id: "edge", rule_text: "REGRA GERADA", validation_status: "generated", active: true }],
    rag_v3_relations: [{ subject_entity_id: "edge", relation_type: "requires", object_text: "Unidade de pós-cura", validation_status: "reviewed", active: true }],
    rag_v3_sources: [{ id: "manual", title: "Manual", raw_text: "Pós-cura: seguir as instruções do material.", active: true, do_not_recommend: false, validation_status: "reviewed", source_system: "catalog" },
      { id: "generated", active: true, do_not_recommend: false, validation_status: "generated" }],
  };
  return { calls, from(table: string) {
    const filters: [string, unknown][] = []; calls.push({ table, filters });
    const result = () => ({ data: (rows[table] ?? []).filter((r) => filters.every(([k, v]) => !(k in r) || (Array.isArray(v) ? v.includes(r[k]) : r[k] === v))), error: null });
    const builder: any = { select: () => builder, limit: () => builder,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return builder; },
      in: (k: string, v: unknown) => { filters.push([k, v]); return builder; },
      maybeSingle: () => Promise.resolve({ data: result().data[0], error: null }),
      then: (resolve: any, reject: any) => Promise.resolve(result()).then(resolve, reject) };
    return builder;
  }, rpcs: [] as string[], rpc(name: string) { this.rpcs.push(name); return Promise.resolve({ data: [
    { source_id: "manual", title: "Manual de resina", chunk_text: "Protocolos: respeitar a indicação do material.", validation_status: "reviewed", source_type: "manual" },
    { source_id: "generated", title: "Rascunho", chunk_text: "INVENTADO", validation_status: "generated", source_type: "manual" },
  ], error: null }); } };
}
const noVector = () => Promise.resolve(null);

Deno.test("Edge Mini entrega aplicações e limites oficiais antes de alegar falta de conhecimento", async () => {
  const knowledge = await loadKnowledge(database(), "edge", "Quero produzir protocolos sobre implante", noVector);
  assert(knowledge.some((k) => k.includes("Próteses e bases de dentadura")));
  assert(knowledge.some((k) => k.includes("Não prometer compatibilidade com qualquer resina")));
});
Deno.test("RAG do SDR lê manuais revisados de qualquer origem, não só Revenue Intelligence", async () => {
  const sb = database();
  const knowledge = await loadKnowledge(sb, "edge", "pós-cura protocolos", noVector);
  assert(knowledge.some((k) => k.includes("seguir as instruções do material")));
  assert(knowledge.some((k) => k.includes("Protocolos: respeitar a indicação")));
  assertEquals(sb.calls.some((c) => c.filters.some(([k]) => k === "source_system")), false);
});
Deno.test("RAG do SDR nunca usa afirmações apenas geradas", async () => {
  const knowledge = await loadKnowledge(database(), "edge", "protocolos", noVector);
  assertEquals(knowledge.some((k) => k.includes("INVENTADO")), false);
});
Deno.test("RAG 3.0: busca híbrida com o vetor da pergunta, regras e relações revisadas; sem vetor cai para a busca por palavras", async () => {
  const sb: any = database();
  const hybrid = await loadKnowledge(sb, "edge", "protocolos", () => Promise.resolve([0.1, 0.2]));
  assertEquals(sb.rpcs, ["rag_v3_hybrid_search"]);
  assert(hybrid.some((k) => k.includes("Protocolos: respeitar a indicação")));
  assertEquals(hybrid.some((k) => k.includes("INVENTADO")), false);
  assert(hybrid.some((k) => k === "Regra da base (cumpra): Não afirmar indicação clínica sem fonte."));
  assert(hybrid.some((k) => k === "Requer: Unidade de pós-cura"));
  assertEquals(hybrid.some((k) => k.includes("REGRA GERADA")), false);
  const lexical: any = database();
  await loadKnowledge(lexical, "edge", "protocolos", noVector);
  assertEquals(lexical.rpcs, ["rag_v3_exact_search"]);
});
