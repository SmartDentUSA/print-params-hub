import { assertEquals, assert } from "jsr:@std/assert@1";
import { loadKnowledge } from "./sdr-adaptive-load.ts";

function database() {
  const calls: { table: string; filters: [string, unknown][] }[] = [];
  const rows: Record<string, any[]> = {
    system_a_catalog: [{ name: "Edge Mini", description: "Impressora odontológica", extra_data: { applications: "Próteses e bases de dentadura: materiais compatíveis.", clinical_brain: { anti_hallucination_rules: ["Não prometer compatibilidade com qualquer resina."] } } }],
    rag_v3_entities: [{ id: "edge" }], rag_v3_claims: [],
    rag_v3_source_entities: [{ source_id: "manual" }],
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
  }, rpc: () => Promise.resolve({ data: [
    { source_id: "manual", title: "Manual de resina", chunk_text: "Protocolos: respeitar a indicação do material.", validation_status: "reviewed", source_type: "manual" },
    { source_id: "generated", title: "Rascunho", chunk_text: "INVENTADO", validation_status: "generated", source_type: "manual" },
  ], error: null }) };
}

Deno.test("Edge Mini entrega aplicações e limites oficiais antes de alegar falta de conhecimento", async () => {
  const knowledge = await loadKnowledge(database(), "edge", "Quero produzir protocolos sobre implante");
  assert(knowledge.some((k) => k.includes("Próteses e bases de dentadura")));
  assert(knowledge.some((k) => k.includes("Não prometer compatibilidade com qualquer resina")));
});
Deno.test("RAG do SDR lê manuais revisados de qualquer origem, não só Revenue Intelligence", async () => {
  const sb = database();
  const knowledge = await loadKnowledge(sb, "edge", "pós-cura protocolos");
  assert(knowledge.some((k) => k.includes("seguir as instruções do material")));
  assert(knowledge.some((k) => k.includes("Protocolos: respeitar a indicação")));
  assertEquals(sb.calls.some((c) => c.filters.some(([k]) => k === "source_system")), false);
});
Deno.test("RAG do SDR nunca usa afirmações apenas geradas", async () => {
  const knowledge = await loadKnowledge(database(), "edge", "protocolos");
  assertEquals(knowledge.some((k) => k.includes("INVENTADO")), false);
});