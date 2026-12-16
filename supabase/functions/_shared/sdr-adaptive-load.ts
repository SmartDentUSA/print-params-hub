// SDR Adaptativo — leitura do contexto no banco (somente leitura). Reaproveita o catálogo oficial, os apelidos de produto,
// os formulários vinculados ao produto, o cadastro e a linha do tempo do lead e a Product RAG V3. Cada parte falha sozinha:
// um erro aqui nunca impede o agente de responder.
// deno-lint-ignore-file no-explicit-any
import { COMMERCIAL_TYPES } from "./form-product.ts";
import { loadSdrPrices, type SdrCouponResource } from "./commercial-prices.ts";
import { CARD_COLUMNS, cardMissing, portfolioLines, fieldValues, meetingInsights, normText, pageLines, pickRelevant, playbookLines, qualification, trackInterest, type MeetingRow, type PublishedRec, type AdaptiveContext, type CatalogProduct, type FormAnswer, type FormField } from "./sdr-adaptive.ts";

// Eventos sem informação para a conversa: técnicos e o vaivém de mensagens do próprio WhatsApp (que já está no histórico da conversa).
const TECHNICAL_EVENTS = new Set(["field_enriched", "lead_ingested", "crm_deal_snapshot", "whatsapp_message_received", "whatsapp_agent_reply", "whatsapp_imagem", "whatsapp_audio"]);
/** Só conteúdo revisado, verificado ou validado da base técnica chega ao contato; o apenas gerado fica de fora. */
export const EXTERNAL_CLAIM_STATUSES = ["reviewed", "verified", "validated"];
const RAG_EMBEDDING_MODEL = "gemini-embedding-001";
export type Embedder = (text: string) => Promise<number[] | null>;
/** Vetor da pergunta para a busca híbrida da RAG 3.0. Falha ou demora (4 s) devolve null e a busca segue só por palavras. */
const defaultEmbed: Embedder = async (text) => {
  try {
    const { generateEmbedding } = await import("./generate-embedding.ts");
    return await Promise.race([generateEmbedding({ text, taskType: "RETRIEVAL_QUERY" }), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
  } catch (e) { console.error("[sdr-adaptive] vetor da pergunta", (e as Error)?.message ?? e); return null; }
};
const clip = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const safe = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
  try { return await fn(); } catch (e) { console.error(`[sdr-adaptive] ${label}`, (e as Error)?.message ?? e); return fallback; }
};

/** Mantém o equipamento, a tabela e suas condições juntos, em vez de recuperar números sem contexto. */
export function publishedArticleReference(article: { title: string; content_html: string }, query: string): string {
  const blocks = article.content_html.replace(/<(script|style|nav|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/<\/(p|div|h[1-6]|section|table|ul|ol|blockquote)>/gi, "\n").replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").split(/\n+/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  const windows = blocks.map((text, i) => `${text} ${blocks[i + 1] ?? ""} ${blocks[i + 2] ?? ""}`.trim());
  return `Artigo publicado (conteúdo oficial da Smart Dent): ${article.title} — ${pickRelevant(windows, query, 4).map((p) => clip(p, 1400)).join(" ")}`;
}

const publicText = (value: unknown): string => String(value ?? "").replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
  .replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
/** Texto público estruturado, sem copiar metadados de integração ou instruções internas do catálogo. */
export function catalogText(value: unknown): string[] {
  if (typeof value === "string") return value.split(/\n+/).map(publicText).filter(Boolean);
  if (typeof value === "number") return [String(value)];
  if (Array.isArray(value)) return value.flatMap(catalogText);
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => catalogText(item).map((text) => `${key}: ${text}`));
  return [];
}

/** Frases literais de depoimentos publicados na Base de Conhecimento, nunca rascunhos ou conversas privadas. */
export async function loadPublishedQuotes(sb: any, productName: string, query: string): Promise<string[]> {
  const terms = [...new Set(normText(productName).split(" ").filter((t) => t.length >= 3 &&
    !["smart", "dent", "smartdent", "rayshape", "print", "bio", "resina", "impressora", "scanner", "intraoral", "3d"].includes(t)))];
  if (!terms.length) return [];
  const { data: articles, error } = await sb.from("knowledge_contents")
    .select("id, title, content_html, client_name, draft_metadata, knowledge_categories!inner(letter)")
    .eq("active", true).eq("knowledge_categories.letter", "E").ilike("content_html", "%<blockquote%")
    .or(terms.flatMap((t) => [`title.ilike.%${t}%`, `content_html.ilike.%${t}%`]).join(",")).limit(30);
  if (error) throw new Error(error.message);
  if (!articles?.length) return [];
  const { data: flags, error: flagError } = await sb.from("rag_v3_sources").select("source_record_id, active, do_not_recommend")
    .eq("source_system", "legacy_rag_article").in("source_record_id", articles.map((a: any) => a.id));
  if (flagError) throw new Error(flagError.message);
  const blocked = new Set((flags ?? []).filter((s: any) => s.active === false || s.do_not_recommend === true).map((s: any) => s.source_record_id));
  const quotes: string[] = [];
  for (const article of articles ?? []) {
    if (blocked.has(article.id)) continue;
    const content = normText(`${article.title} ${publicText(article.content_html)}`);
    if (!terms.every((t) => content.split(" ").includes(t))) continue;
    const author = publicText(article.client_name || article.draft_metadata?.participant_name);
    const rawQuotes = [...String(article.content_html ?? "").matchAll(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi)]
      .map((m) => publicText(m[1])).filter((text) => text.length >= 20 && text.length <= 1200);
    for (const quote of pickRelevant(rawQuotes, query, 2)) {
      quotes.push(`Depoimento publicado (${publicText(article.title)}${author ? `; ${author}` : ""}): ${quote}`);
    }
  }
  return pickRelevant([...new Set(quotes)], query, 4);
}

async function loadCatalog(sb: any): Promise<CatalogProduct[]> {
  const [cat, ali] = await Promise.all([
    sb.from("system_a_catalog").select("id, name, product_category").eq("active", true).eq("approved", true).in("category", COMMERCIAL_TYPES).limit(2000),
    sb.from("produto_aliases").select("nome_variante, nome_canonico").eq("ativo", true).limit(3000),
  ]);
  if (cat.error) throw new Error(cat.error.message);
  const variants = new Map<string, string[]>();
  for (const a of ali.data ?? []) {
    const key = normText(a.nome_canonico), v = String(a.nome_variante ?? "").trim();
    if (key && v) variants.set(key, [...(variants.get(key) ?? []), v]);
  }
  return (cat.data ?? []).filter((p: any) => p.name).map((p: any) => ({ id: p.id, name: String(p.name).trim(), category: p.product_category ?? null, aliases: variants.get(normText(p.name)) ?? [] }));
}

/** Sem formulário do produto, o roteiro mínimo são as perguntas do card (área, especialidade, scanner, impressora) do formulário oficial mais antigo que as tem. */
export async function loadProfileForm(sb: any): Promise<{ id: string; name: string; fields: FormField[] } | null> {
  const { data: forms, error } = await sb.from("smartops_forms").select("id, name, created_at").eq("active", true).ilike("name", "# - FORMS -%").order("created_at").limit(40);
  if (error) throw new Error(error.message);
  const ids = (forms ?? []).map((f: any) => f.id);
  if (!ids.length) return null;
  const { data: rows, error: e2 } = await sb.from("smartops_form_fields").select("form_id, id, label, field_type, db_column, custom_field_name, options, required, order_index, conditions").in("form_id", ids).in("db_column", [...CARD_COLUMNS]).order("order_index").limit(1000);
  if (e2) throw new Error(e2.message);
  const form = (forms ?? []).find((f: any) => (rows ?? []).some((r: any) => r.form_id === f.id && r.db_column === "area_atuacao"));
  if (!form) return null;
  return { id: form.id, name: form.name, fields: (rows ?? []).filter((r: any) => r.form_id === form.id).map((r: any) => ({ ...r, label: String(r.label ?? ""), options: Array.isArray(r.options) ? r.options.map(String) : [], required: !!r.required, order_index: Number(r.order_index ?? 0) })) };
}

export async function loadForm(sb: any, productId: string): Promise<{ id: string; name: string; fields: FormField[] } | null> {
  const { data: forms, error } = await sb.from("smartops_forms").select("id, name, created_at").eq("product_catalog_id", productId).eq("active", true).order("created_at").limit(50);
  if (error) throw new Error(error.message);
  // O formulário próprio do produto ("# - FORMS - ...") vem antes dos clones de indicação e campanha.
  const form = (forms ?? []).find((f: any) => /^#\s*-\s*FORMS\s*-/i.test(f.name)) ?? forms?.[0];
  if (!form) return null;
  const { data: rows, error: e2 } = await sb.from("smartops_form_fields").select("id, label, field_type, db_column, custom_field_name, options, required, order_index, conditions").eq("form_id", form.id).order("order_index").limit(200);
  if (e2) throw new Error(e2.message);
  return { id: form.id, name: form.name, fields: (rows ?? []).map((r: any) => ({ ...r, label: String(r.label ?? ""), options: Array.isArray(r.options) ? r.options.map(String) : [], required: !!r.required, order_index: Number(r.order_index ?? 0) })) };
}

/** Mesmos dados de rendimento usados pelos cards: nunca mistura famílias nem calcula um número substituto. */
export async function loadResinYield(sb: any, productId: string, product: { name?: string; slug?: string } | null): Promise<string[]> {
  const { data: resins, error } = await sb.from("resins").select("id, name, slug, system_a_product_id").eq("active", true).limit(500);
  if (error) throw new Error(error.message);
  const linked = (resins ?? []).filter((r: any) => r.system_a_product_id === productId);
  // O catálogo pode prefixar "Resina 3D"; mantém todos os qualificadores de família (Clear, Flex, HT...).
  const familyKey = (name: unknown) => normText(name).split(" ").filter((t) =>
    t && !["resina", "resin", "3d", "smart", "print", "bio"].includes(t)).join(" ");
  const exact = linked.length ? linked : (resins ?? []).filter((r: any) =>
    (product?.name && familyKey(r.name) && familyKey(r.name) === familyKey(product.name)) ||
    (product?.slug && r.slug === product.slug));
  if (exact.length !== 1) return [];
  const resin = exact[0];
  const { data: presentations, error: presentationError } = await sb.from("resin_presentations")
    .select("label, print_type, prints_per_bottle").eq("resin_id", resin.id).order("sort_order").limit(100);
  if (presentationError) throw new Error(presentationError.message);
  return [...new Set<string>((presentations ?? []).filter((p: any) =>
    String(p.label ?? "").trim() && String(p.print_type ?? "").trim() &&
    Number.isInteger(Number(p.prints_per_bottle)) && Number(p.prints_per_bottle) > 0)
    .map((p: any) => {
      const label = String(p.label).trim();
      const weight = /^\d+(?:[.,]\d+)?$/.test(label) ? `${label} g` : label;
      return `Rendimento por frasco (catálogo Smart Dent): ${resin.name} — ${weight} — ${p.print_type}: aproximadamente ${p.prints_per_bottle} unidades por frasco.`;
    }))];
}

/** Descrição do catálogo, rendimento por frasco e os benefícios e perguntas frequentes mais ligados à pergunta, mais a base técnica revisada. */
export async function loadKnowledge(sb: any, productId: string, query: string, embed: Embedder = defaultEmbed): Promise<string[]> {
  const out: string[] = [];
  const { data: row, error: catalogError } = await sb.from("system_a_catalog").select("name, slug, description, extra_data, technical_specs, clinical_indications, compatibility_list, contraindications, certifications, presentation, presentation_qty").eq("id", productId).maybeSingle();
  if (catalogError) throw new Error(catalogError.message);
  out.push(...await safe("rendimento das resinas", () => loadResinYield(sb, productId, row), [] as string[]));
  if (row?.description) out.push(...pickRelevant(catalogText(row.description), query, 6).map((text) => clip(text, 1400)));
  out.push(...await safe("depoimentos publicados", () => loadPublishedQuotes(sb, row?.name ?? "", query), [] as string[]));
  const extra = row?.extra_data ?? {};
  const lines = (value: unknown): string[] => Array.isArray(value) ? value.filter((v) => typeof v === "string") : typeof value === "string" ? value.split(/\n+/) : [];
  // Aplicações e restrições são campos oficiais, não apenas benefícios/FAQ.
  for (const [label, value] of [
    ["Aplicação", extra.applications], ["Indicação", row?.clinical_indications],
    ["Compatibilidade", row?.compatibility_list], ["Contraindicação", row?.contraindications],
    ["Limite técnico", extra.clinical_brain?.anti_hallucination_rules],
  ] as [string, unknown][]) {
    out.push(...pickRelevant(lines(value), query, 6).map((text) => `${label}: ${clip(text, 600)}`));
  }
  const specs = Array.isArray(extra.technical_specifications) ? extra.technical_specifications : row?.technical_specs;
  if (Array.isArray(specs)) out.push(...pickRelevant(specs.filter((s: any) => s?.label && s?.value).map((s: any) => `${s.label}: ${s.value}`), query, 6).map((text) => clip(text, 400)));
  const catalog = [
    ...(Array.isArray(extra.benefits) ? extra.benefits : []).filter((b: any) => typeof b === "string" && b.trim()).map((b: string) => `Benefício: ${clip(b, 220)}`),
    ...(Array.isArray(extra.faq) ? extra.faq : []).filter((f: any) => f?.question && f?.answer).map((f: any) => `Pergunta comum: ${clip(f.question, 140)} — ${clip(f.answer, 320)}`),
  ];
  out.push(...pickRelevant(catalog, query, 8));
  for (const [label, value] of [
    ["Característica", extra.features], ["Argumento comercial", extra.sales_pitch],
    ["Especificação", extra.technical_specs], ["Especificação", extra.system_a_live?.technical_specs],
    ["Etapa do fluxo", extra.workflow_stages], ["Certificação", row?.certifications],
    ["Apresentação", row?.presentation], ["Quantidade da apresentação", row?.presentation_qty],
  ] as [string, unknown][]) {
    out.push(...pickRelevant(catalogText(value), query, 12).map((text) => `${label}: ${clip(text, 800)}`));
  }
  const { data: ents } = await sb.from("rag_v3_entities").select("id").eq("system_a_id", productId).eq("active", true).limit(5);
  const ids = (ents ?? []).map((e: any) => e.id);
  if (ids.length) {
    const { data: claims, error } = await sb.from("rag_v3_claims").select("predicate, object_text, numeric_value, unit, effective_to").in("subject_entity_id", ids).eq("active", true).in("validation_status", EXTERNAL_CLAIM_STATUSES).limit(200);
    if (error) throw new Error(error.message);
    const now = new Date().toISOString();
    const facts: string[] = [];
    for (const c of claims ?? []) {
      if (c.effective_to && c.effective_to < now) continue;
      const value = c.object_text || (c.numeric_value != null ? `${c.numeric_value}${c.unit ? ` ${c.unit}` : ""}` : "");
      if (value) facts.push(`${clip(String(c.predicate).replace(/_/g, " "), 60)}: ${clip(value, 600)}`);
    }
    out.push(...pickRelevant(facts, query, 12));
    // Conhecimento aprovado pela equipe no Revenue Intelligence e gravado na base central para este produto.
    const { data: links } = await sb.from("rag_v3_source_entities").select("source_id").in("entity_id", ids).limit(200);
    const sids = [...new Set((links ?? []).map((l: any) => l.source_id))];
    if (sids.length) {
      const { data: srcs, error: sourceError } = await sb.from("rag_v3_sources").select("title, raw_text").in("id", sids).eq("active", true).eq("do_not_recommend", false).in("validation_status", EXTERNAL_CLAIM_STATUSES).limit(40);
      if (sourceError) throw new Error(sourceError.message);
      for (const k of srcs ?? []) if (k.raw_text) out.push(...pickRelevant(lines(k.raw_text), query, 3).map((text) => `Fonte revisada (${clip(k.title, 120)}): ${clip(text, 700)}`));
    }
  }
  // Regras e relações da RAG 3.0: limites que o agente precisa cumprir e o que o produto exige ou não deve ser confundido.
  const [entityRules, globalRules, relations] = await Promise.all([
    ids.length ? sb.from("rag_v3_rules").select("rule_type, rule_text, priority").in("entity_id", ids).eq("active", true).in("validation_status", EXTERNAL_CLAIM_STATUSES).limit(60) : { data: [] },
    sb.from("rag_v3_rules").select("rule_type, rule_text, priority").eq("scope_type", "global").eq("active", true).in("validation_status", EXTERNAL_CLAIM_STATUSES).limit(20),
    ids.length ? sb.from("rag_v3_relations").select("relation_type, object_entity_id, object_text").in("subject_entity_id", ids).eq("active", true).in("validation_status", EXTERNAL_CLAIM_STATUSES).in("relation_type", ["requires", "must_not_confuse"]).limit(40) : { data: [] },
  ]) as any[];
  for (const r of [entityRules, globalRules, relations]) if (r?.error) console.error("[sdr-adaptive] regras da base", r.error.message);
  const byPriority = (a: any, b: any) => Number(b.priority ?? 0) - Number(a.priority ?? 0);
  const ruleText = (r: any) => `Regra da base (cumpra): ${clip(r.rule_text, 400)}`;
  out.push(...[...(globalRules?.data ?? [])].sort(byPriority).slice(0, 12).filter((r: any) => r.rule_text).map(ruleText));
  out.push(...pickRelevant([...(entityRules?.data ?? [])].sort(byPriority).filter((r: any) => r.rule_text).map(ruleText), query, 8));
  const rels = (relations?.data ?? []) as any[];
  const objIds = [...new Set(rels.map((r) => r.object_entity_id).filter(Boolean))];
  const names = new Map<string, string>();
  if (objIds.length) for (const e of (await sb.from("rag_v3_entities").select("id, canonical_name").in("id", objIds).limit(80)).data ?? []) names.set(e.id, String(e.canonical_name));
  for (const r of rels) {
    const object = names.get(r.object_entity_id) ?? String(r.object_text ?? "").trim();
    if (object) out.push(`${r.relation_type === "requires" ? "Requer" : "Não confundir com"}: ${clip(object, 200)}`);
  }
  // Busca híbrida da RAG 3.0 (sentido + palavras) com a pergunta do contato; a pergunta pode tratar de resina/pós-cura,
  // então não exige vínculo exclusivo com a entidade do produto. Sem vetor, cai para a busca só por palavras.
  const question = `${row?.name ?? ""} ${query}`.replace(/\s+/g, " ").trim();
  const terms = [...new Set(normText(question).split(" ").filter((t) => t.length >= 3 && !["que", "para", "com", "uma", "sobre", "porque"].includes(t)))].slice(0, 32);
  if (terms.length) {
    const vector = await embed(clip(question, 1500)).catch(() => null);
    const lexical = terms.join(" or ");
    let { data: hits, error } = vector
      ? await sb.rpc("rag_v3_hybrid_search", { query_text: lexical, query_embedding: JSON.stringify(vector), query_embedding_model: RAG_EMBEDDING_MODEL, match_count: 50, filter_language: "pt", min_authority: 30, filter_source_types: null })
      : { data: null, error: null };
    if (error || !vector) {
      if (error) console.error("[sdr-adaptive] busca híbrida", error.message);
      ({ data: hits, error } = await sb.rpc("rag_v3_exact_search", { query_text: lexical, match_count: 30, filter_language: "pt", min_authority: 30 }));
      if (error) console.error("[sdr-adaptive] busca técnica", error.message);
    }
    // Artigos publicados importados podem estar marcados como generated na RAG.
    // São conteúdo oficial publicado pela Smart Dent: o SDR os afirma como posição da empresa.
    const reviewed = (hits ?? []).filter((h: any) => h.source_type !== "transcricao_vendas" &&
      (EXTERNAL_CLAIM_STATUSES.includes(h.validation_status) || (h.source_type === "article" && h.validation_status === "generated")));
    const sourceIds = [...new Set(reviewed.map((h: any) => h.source_id))];
    if (sourceIds.length) {
      const { data: sources, error: sourceError } = await sb.from("rag_v3_sources").select("id, title, source_type, source_system, source_record_id, validation_status").in("id", sourceIds).eq("active", true).eq("do_not_recommend", false).in("validation_status", [...EXTERNAL_CLAIM_STATUSES, "generated"]);
      if (sourceError) console.error("[sdr-adaptive] fontes técnicas", sourceError.message);
      const allowed = new Set((sources ?? []).filter((s: any) => EXTERNAL_CLAIM_STATUSES.includes(s.validation_status)).map((s: any) => s.id));
      const texts = reviewed.filter((h: any) => allowed.has(h.source_id) && h.chunk_text).map((h: any) => `Fonte revisada (${h.title}): ${h.chunk_text}`);
      // A busca híbrida já vem ordenada por relevância (sentido + palavras): mantém essa ordem.
      out.push(...(vector && !error ? texts.slice(0, 8) : pickRelevant(texts, query, 8)).map((text: string) => clip(text, 1200)));
      const publishedCandidates = (sources ?? []).filter((s: any) => s.validation_status === "generated" && s.source_type === "article" && s.source_system === "legacy_rag_article" && s.source_record_id);
      if (publishedCandidates.length) {
        const { data: articles, error: articleError } = await sb.from("knowledge_contents").select("id, title, content_html").in("id", publishedCandidates.map((s: any) => s.source_record_id)).eq("active", true).limit(12);
        if (articleError) console.error("[sdr-adaptive] artigos publicados", articleError.message);
        const references = (articles ?? []).filter((a: any) => a.content_html).map((a: any) => publishedArticleReference(a, query));
        out.push(...pickRelevant(references, query, 4));
      }
    }
  }
  // Acervo Completo: a busca híbrida pode não trazer o artigo de um equipamento citado.
  // Busca complementar nos artigos publicados existentes, limitada e sem escrever na RAG.
  const articleTerms = [...new Set(normText(query).split(" ").filter((t) => t.length >= 4 && !["quero", "sobre", "tenho", "porque", "para", "como", "esta", "isso", "voce", "saber", "tambem", "mais", "todos", "todas", "informacoes"].includes(t)))].slice(-10);
  if (articleTerms.length) {
    const { data: articles, error: articleError } = await sb.from("knowledge_contents").select("id, title, content_html").eq("active", true)
      .or(articleTerms.flatMap((term) => [`title.ilike.%${term}%`, `content_html.ilike.%${term}%`]).join(",")).limit(30);
    if (articleError) console.error("[sdr-adaptive] acervo publicado", articleError.message);
    const candidates = (articles ?? []).filter((a: any) => a.content_html);
    if (candidates.length) {
      // Retirada explícita na RAG continua valendo também na busca complementar.
      const { data: flags, error: flagError } = await sb.from("rag_v3_sources").select("source_record_id, active, do_not_recommend").eq("source_system", "legacy_rag_article").in("source_record_id", candidates.map((a: any) => a.id));
      if (flagError) console.error("[sdr-adaptive] permissao de referencias", flagError.message);
      else {
        const blocked = new Set((flags ?? []).filter((s: any) => s.active === false || s.do_not_recommend === true).map((s: any) => s.source_record_id));
        out.push(...pickRelevant(candidates.filter((a: any) => !blocked.has(a.id)).map((a: any) => publishedArticleReference(a, query)), query, 6));
      }
    }
  }
  return [...new Set(out)];
}

const FACTS: [string, string][] = [["nome", "Nome"], ["area_atuacao", "Área de atuação"], ["especialidade", "Especialidade"], ["cidade", "Cidade"], ["uf", "UF"], ["equip_scanner", "Scanner"], ["equip_impressora", "Impressora"], ["equip_cad", "Software CAD"], ["impressora_modelo", "Modelo da impressora"], ["equip_pos_impressao", "Pós-impressão"], ["equip_notebook", "Notebook"], ["produto_interesse", "Interesse já registrado"], ["real_status", "Situação no CRM"], ["piperun_stage_name", "Etapa atual"]];

/** Dados brutos usados para montar o contexto: servem para gravar na ficha o que o contato respondeu na conversa. */
export type AdaptiveSource = { lead: Record<string, unknown> | null; form: { id: string; name: string; fields: FormField[] } | null; values: Record<string, string>; /** Roteiro só com as perguntas do card (sem formulário do produto): grava só no cadastro, nunca como resposta de formulário. */ profileOnly?: boolean };
export async function loadAdaptiveContext(sb: any, input: { userMessages: string[]; leadId: string | null; playbook?: boolean; coupons?: SdrCouponResource[] }): Promise<AdaptiveContext & { source: AdaptiveSource; catalog: CatalogProduct[] }> {
  const [catalog, lead] = await Promise.all([
    safe("catálogo", () => loadCatalog(sb), [] as CatalogProduct[]),
    input.leadId ? safe("lead", async () => (await sb.from("lia_attendances").select("*").eq("id", input.leadId).is("merged_into", null).maybeSingle()).data as Record<string, unknown> | null, null) : Promise.resolve(null),
  ]);
  let interest = trackInterest(input.userMessages, catalog);
  // Sem produto dito na conversa, vale o interesse já registrado no cadastro.
  if (!interest.original && lead?.produto_interesse) {
    const prior = trackInterest([String(lead.produto_interesse)], catalog);
    if (prior.original) interest = { ...interest, original: prior.original, current: prior.original, ambiguous: [] };
  }
  // Formulário, conhecimento e playbook seguem o produto em conversa agora; o interesse original fica só registrado.
  const product = interest.current ?? interest.original;
  // Playbook publicado (Revenue Intelligence): só quando a integração está ligada no agente e só a versão publicada.
  const playbook = input.playbook && product ? await safe("playbook", async () => playbookLines(((await sb.from("crm_ri_recommendations").select("kind, status, product, payload").eq("status", "publicada").in("kind", ["playbook", "knowledge"]).limit(300)).data ?? []) as PublishedRec[], product.name), { perguntas: [], conhecimento: [] }) : undefined;
  // Dores e objeções das reuniões analisadas (Revenue Intelligence), só com a integração ligada no agente.
  const insights = input.playbook && product ? await safe("reuniões analisadas", async () => {
    const { data, error } = await sb.from("crm_ri_meetings").select("id, analysis, metadata, review_status").eq("status", "analisada").eq("eligible", true).order("happened_at", { ascending: false }).limit(60);
    if (error) throw new Error(error.message);
    return meetingInsights((data ?? []) as MeetingRow[], product, catalog);
  }, null) : null;
  const [productForm, knowledge, answers, timeline] = await Promise.all([
    product ? safe("formulário", () => loadForm(sb, product.id), null) : Promise.resolve(null),
    product ? safe("conhecimento", () => loadKnowledge(sb, product.id, input.userMessages.slice(-3).join(" ")), [] as string[]) : Promise.resolve([] as string[]),
    lead ? safe("respostas", async () => ((await sb.from("smartops_form_field_responses").select("field_id, field_label, value, created_at").eq("lead_id", lead.id).order("created_at").limit(500)).data ?? []) as FormAnswer[], [] as FormAnswer[]) : Promise.resolve([] as FormAnswer[]),
    lead ? safe("linha do tempo", async () => ((await sb.rpc("fn_lead_timeline_unified", { p_lead_id: lead.id, p_limit: 300, p_categories: null })).data ?? []) as any[], [] as any[]) : Promise.resolve([] as any[]),
  ]);
  // Compute the material cost with this product's exact catalog bottle yield and today's price.
  const prices = product ? await safe("preços", () => loadSdrPrices(sb, product.id, Date.now(), knowledge, input.coupons ?? []), [] as string[]) : [];
  // Landing page publicada do formulário do produto: só os trechos ligados ao que o contato falou por último.
  const page = productForm ? await safe("landing page", async () => {
    const { data, error } = await sb.from("smartops_form_landing_pages").select("content").eq("form_id", productForm.id).eq("status", "published").order("updated_at", { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    return pickRelevant(pageLines(data?.[0]?.content), input.userMessages.slice(-3).join(" "), 12);
  }, [] as string[]) : [];
  const facts = lead ? FACTS.filter(([k]) => lead[k] != null && String(lead[k]).trim()).map(([k, label]) => `${label}: ${clip(lead[k], 120)}`) : [];
  // Um mesmo título (ex.: a mesma página vista várias vezes) entra uma vez só, na data mais recente.
  const seen = new Set<string>();
  const history = timeline.filter((t) => t?.title && !TECHNICAL_EVENTS.has(String(t.event_type)))
    .filter((t) => { const k = normText(t.title); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12)
    .map((t) => `${String(t.event_timestamp ?? "").slice(0, 10)} — ${String(t.event_type) === "page_view" ? "Viu a página: " : ""}${clip(t.title, 110)}`);
  const form = productForm ?? await safe("perguntas do card", () => loadProfileForm(sb), null);
  const profileOnly = !productForm && !!form;
  const values = form ? fieldValues(form.fields, lead, answers) : {};
  const qual = form ? qualification(form.fields, values) : null;
  return {
    interest, form: form ? { name: profileOnly ? "Dados do cadastro" : form.name } : null,
    qualification: qual, card: cardMissing(qual).map((f) => f.label.trim()),
    lead: { known: !!lead, facts, history }, knowledge, page, playbook, insights, prices,
    portfolio: portfolioLines(catalog), catalog,
    source: { lead, form, values, profileOnly },
  };
}
