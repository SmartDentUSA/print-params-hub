import { assertEquals, assert } from "jsr:@std/assert@1";
import { loadKnowledge, loadResinYield, loadPublishedQuotes, publishedArticleReference } from "./sdr-adaptive-load.ts";

function database(extraRows: Record<string, any[]> = {}) {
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
  Object.assign(rows, extraRows);
  return { calls, from(table: string) {
    const filters: [string, unknown][] = []; calls.push({ table, filters });
    const result = () => ({ data: (rows[table] ?? []).filter((r) => filters.every(([k, v]) => !(k in r) || (Array.isArray(v) ? v.includes(r[k]) : r[k] === v))), error: null });
    const builder: any = { select: () => builder, limit: () => builder, or: () => builder, order: () => builder,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return builder; },
      ilike: () => builder,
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

Deno.test("SDR recupera argumento comercial e especificações estruturadas públicas, sem metadados internos", async () => {
  const sb = database({ system_a_catalog: [{ name: "Edge Mini", certifications: ["Certificação cadastrada"], presentation: "Uma unidade", extra_data: {
    features: ["Duas plataformas"], sales_pitch: "Organiza a produção digital da clínica", technical_specs: { Conectividade: "USB, Wi-Fi e Ethernet" },
    system_a_live: { technical_specs: { Tecnologia: "LCD/MSLA" }, internal_token: "NÃO EXPOR" }, loja_integrada: { token: "NÃO EXPOR" },
  } }] });
  const knowledge = await loadKnowledge(sb, "edge", "Como a Edge Mini organiza minha produção e conecta", noVector);
  assert(knowledge.includes("Argumento comercial: Organiza a produção digital da clínica"));
  assert(knowledge.includes("Característica: Duas plataformas"));
  assert(knowledge.includes("Especificação: Conectividade: USB, Wi-Fi e Ethernet"));
  assert(knowledge.includes("Especificação: Tecnologia: LCD/MSLA"));
  assert(knowledge.includes("Certificação: Certificação cadastrada"));
  assertEquals(knowledge.some((k) => k.includes("NÃO EXPOR")), false);
});
Deno.test("Depoimentos: somente frases literais publicadas, pertinentes ao produto e sem retirada na RAG", async () => {
  const article = { id: "published", title: "Edge Mini no consultório", active: true, "knowledge_categories.letter": "E", client_name: "Dra. Ana",
    content_html: '<p>Experiência com Edge Mini</p><blockquote>Agora eu faço as peças aqui no consultório.</blockquote>' };
  const sb = database({ knowledge_contents: [article,
    { ...article, id: "draft", active: false, content_html: '<blockquote>RASCUNHO NÃO PUBLICADO sobre Edge Mini.</blockquote>' },
    { ...article, id: "other", title: "Outro produto", content_html: '<blockquote>Experiência com outro produto sem relação.</blockquote>' },
    { ...article, id: "removed", content_html: '<blockquote>RETIRADO sobre Edge Mini, não recomendar.</blockquote>' },
    { ...article, id: "technical", "knowledge_categories.letter": "A", content_html: '<blockquote>TEXTO TÉCNICO sobre Edge Mini, não é depoimento.</blockquote>' },
  ], rag_v3_sources: [{ source_system: "legacy_rag_article", source_record_id: "removed", active: true, do_not_recommend: true }] });
  const quotes = await loadPublishedQuotes(sb, "Impressora 3D Rayshape Edge Mini", "Quero produzir no consultório");
  assertEquals(quotes, ["Depoimento publicado (Edge Mini no consultório; Dra. Ana): Agora eu faço as peças aqui no consultório."]);
  const matching = await loadPublishedQuotes(sb, "Edge Mini", "Quero produzir no consultório");
  assertEquals(matching, ["Depoimento publicado (Edge Mini no consultório; Dra. Ana): Agora eu faço as peças aqui no consultório."]);
});
Deno.test("Depoimento sem autor mantém só o texto publicado e nunca inventa autoria", async () => {
  const sb = database({ knowledge_contents: [{ id: "p", active: true, title: "Edge Mini", content_html: '<blockquote>Ganhei autonomia no meu fluxo digital.</blockquote>', draft_metadata: {} }] });
  assertEquals(await loadPublishedQuotes(sb, "Edge Mini", "autonomia"), ["Depoimento publicado (Edge Mini): Ganhei autonomia no meu fluxo digital."]);
});

Deno.test("Bite Splint +Flex: conhecimento do SDR entrega os rendimentos cadastrados 16, 33 e 66 por frasco", async () => {
  const sb = database({
    system_a_catalog: [{ name: "Resina 3D Smart Print Bio Bite Splint +Flex", slug: "resina-3d-smart-print-bio-bite-splint-flex-duravel" }],
    resins: [{ id: "flex", name: "Smart Print Bio Bite Splint +Flex", system_a_product_id: "legacy-system-a-id", active: true }],
    resin_presentations: [
      { resin_id: "flex", label: "250", print_type: "Placas miorrelaxantes", prints_per_bottle: 16 },
      { resin_id: "flex", label: "500", print_type: "Placas miorrelaxantes", prints_per_bottle: 33 },
      { resin_id: "flex", label: "1000", print_type: "Placas miorrelaxantes", prints_per_bottle: 66 },
      { resin_id: "clear", label: "1000", print_type: "Placas miorrelaxantes", prints_per_bottle: 999 },
    ],
  });
  const knowledge = await loadKnowledge(sb, "flex-product", "Quantas placas dá para fazer com 1kg de resina bite splint flex", noVector);
  for (const [weight, count] of [[250, 16], [500, 33], [1000, 66]]) {
    assert(knowledge.includes(`Rendimento por frasco (catálogo Smart Dent): Smart Print Bio Bite Splint +Flex — ${weight} g — Placas miorrelaxantes: aproximadamente ${count} unidades por frasco.`));
  }
  assertEquals(knowledge.some((k) => k.includes("999 unidades")), false);
});
Deno.test("Resina sem vínculo direto usa nome ou slug exato, nunca confunde Vitality HT com Classic", async () => {
  const sb = database({ resins: [
    { id: "classic", name: "Smart Print Bio Vitality", active: true },
    { id: "ht", name: "Smart Print Bio Vitality HT", slug: "vitality-ht", active: true },
    { id: "inactive", name: "Retirada", active: false },
  ], resin_presentations: [
    { resin_id: "ht", label: "250", print_type: "Coroas sobre dente", prints_per_bottle: 104 },
    { resin_id: "ht", label: "250", print_type: "Facetas", prints_per_bottle: 125 },
    { resin_id: "ht", label: "250", print_type: "Protocolos", prints_per_bottle: 20 },
    { resin_id: "classic", label: "250", print_type: "Facetas", prints_per_bottle: 999 },
  ] });
  const yields = await loadResinYield(sb, "ht-product", { name: "Smart Print Bio Vitality HT" });
  assertEquals(yields.length, 3);
  assert(yields.some((k) => k.includes("Coroas sobre dente: aproximadamente 104")));
  assert(yields.some((k) => k.includes("Facetas: aproximadamente 125")));
  assert(yields.some((k) => k.includes("Protocolos: aproximadamente 20")));
  assertEquals(await loadResinYield(sb, "ht-product", { slug: "vitality-ht" }), yields);
  assertEquals(await loadResinYield(sb, "other", { name: "Vitality Clear" }), []);
  assertEquals(await loadResinYield(sb, "other", { name: "Retirada" }), []);
});
Deno.test("Rendimento ausente, zero, sem aplicação ou vínculo ambíguo nunca vira número inventado", async () => {
  const sb = database({ resins: [{ id: "r", name: "Resina", system_a_product_id: "p", active: true }], resin_presentations: [
    { label: "1000", print_type: "Placas", prints_per_bottle: null },
    { label: "1000", print_type: "Placas", prints_per_bottle: 0 },
    { label: "1000", print_type: null, prints_per_bottle: 66 },
  ] });
  assertEquals(await loadResinYield(sb, "p", { name: "Resina" }), []);
  const ambiguous = database({ resins: [{ id: "a", system_a_product_id: "p" }, { id: "b", system_a_product_id: "p" }] });
  assertEquals(await loadResinYield(ambiguous, "p", { name: "Resina" }), []);
});

Deno.test("Edge Mini entrega aplicações e limites oficiais antes de alegar falta de conhecimento", async () => {
  const knowledge = await loadKnowledge(database(), "edge", "Quero produzir protocolos sobre implante", noVector);
  assert(knowledge.some((k) => k.includes("Próteses e bases de dentadura")));
  assert(knowledge.some((k) => k.includes("Não prometer compatibilidade com qualquer resina")));
});
Deno.test("Artigo Vitality publicado é recuperado como referência, sem promover generated a validação", async () => {
  const sb = database({
    rag_v3_sources: [{ id: "generated", title: "FDA Vitality", source_type: "article", source_system: "legacy_rag_article", source_record_id: "article", active: true, do_not_recommend: false, validation_status: "generated" }],
    knowledge_contents: [{ id: "article", title: "FDA 510(k) K260152 — Vitality", active: true, content_html: "<p>Clearance 510(k) não é aprovação PMA.</p>" }],
  });
  sb.rpc = function (name: string) { this.rpcs.push(name); return Promise.resolve({ data: [{ source_id: "generated", title: "FDA Vitality", chunk_text: "CONTEÚDO ANTIGO", validation_status: "generated", source_type: "article" }], error: null }); };
  const knowledge = await loadKnowledge(sb, "edge", "Vitality FDA", noVector);
  assert(knowledge.some((k) => k.startsWith("Artigo publicado") && k.includes("Clearance 510(k) não é aprovação PMA")));
  assertEquals(knowledge.some((k) => k.startsWith("Fonte revisada") && k.includes("FDA Vitality")), false);
  assertEquals(knowledge.some((k) => k.includes("CONTEÚDO ANTIGO")), false);
});
Deno.test("Artigo inativo não entra como referência publicada", async () => {
  const sb = database({ rag_v3_sources: [{ id: "manual", source_type: "article", source_system: "legacy_rag_article", source_record_id: "article", active: true, do_not_recommend: false, validation_status: "generated" }], knowledge_contents: [{ id: "article", title: "Vitality", active: false, content_html: "ARTIGO RETIRADO" }] });
  const knowledge = await loadKnowledge(sb, "edge", "Vitality FDA", noVector);
  assertEquals(knowledge.some((k) => k.includes("ARTIGO RETIRADO")), false);
});
Deno.test("Busca complementar recupera pós-cura publicada quando a RAG não retorna esse artigo", async () => {
  const sb = database({ knowledge_contents: [{ id: "cura", title: "Protocolo publicado", active: true, content_html: "<p>Anycubic Wash &amp; Cure – 25 W</p><table><tr><td>Protocolos</td><td>35 min.</td></tr></table><p>Temperatura interna 25–35 °C.</p>" }] });
  const knowledge = await loadKnowledge(sb, "edge", "Anycubic protocolos", noVector);
  assert(knowledge.some((k) => k.startsWith("Artigo publicado") && k.includes("Anycubic Wash & Cure – 25 W") && k.includes("35 min.") && k.includes("25–35 °C")));
});
Deno.test("Referência preserva equipamento, tabela e condições de pós-cura", () => {
  const reference = publishedArticleReference({ title: "Pós-cura", content_html: "<h3>Anycubic Wash &amp; Cure – 25 W</h3>\n<table>\n<tr><td>Protocolos</td>\n<td>35 min.</td></tr>\n</table>\n<p>Temperatura interna 25–35 °C.</p>" }, "Anycubic protocolos");
  assert(reference.includes("Anycubic Wash & Cure – 25 W Protocolos 35 min. Temperatura interna 25–35 °C."));
  assertEquals(reference.includes("W2"), false);
});
Deno.test("Retirada explícita na RAG bloqueia também a busca complementar", async () => {
  const sb = database({ knowledge_contents: [{ id: "retirado", active: true, title: "Protocolo", content_html: "CONTEÚDO RETIRADO" }], rag_v3_sources: [{ source_record_id: "retirado", source_system: "legacy_rag_article", active: true, do_not_recommend: true }] });
  const knowledge = await loadKnowledge(sb, "edge", "Anycubic", noVector);
  assertEquals(knowledge.some((k) => k.includes("CONTEÚDO RETIRADO")), false);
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
