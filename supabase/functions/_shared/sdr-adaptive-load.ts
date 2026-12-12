// SDR Adaptativo — leitura do contexto no banco (somente leitura). Reaproveita o catálogo oficial, os apelidos de produto,
// os formulários vinculados ao produto, o cadastro e a linha do tempo do lead e a Product RAG V3. Cada parte falha sozinha:
// um erro aqui nunca impede o agente de responder.
// deno-lint-ignore-file no-explicit-any
import { COMMERCIAL_TYPES } from "./form-product.ts";
import { fieldValues, normText, pickRelevant, playbookLines, qualification, trackInterest, type PublishedRec, type AdaptiveContext, type CatalogProduct, type FormAnswer, type FormField } from "./sdr-adaptive.ts";

// Eventos sem informação para a conversa: técnicos e o vaivém de mensagens do próprio WhatsApp (que já está no histórico da conversa).
const TECHNICAL_EVENTS = new Set(["field_enriched", "lead_ingested", "crm_deal_snapshot", "whatsapp_message_received", "whatsapp_agent_reply", "whatsapp_imagem", "whatsapp_audio"]);
/** Só afirmações revisadas ou verificadas da base técnica chegam ao contato; as apenas geradas ficam de fora. */
export const EXTERNAL_CLAIM_STATUSES = ["reviewed", "verified"];
const clip = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const safe = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
  try { return await fn(); } catch (e) { console.error(`[sdr-adaptive] ${label}`, (e as Error)?.message ?? e); return fallback; }
};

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

/** Descrição do catálogo e os benefícios e perguntas frequentes mais ligados ao que o contato perguntou (até 8), mais a base técnica revisada. */
export async function loadKnowledge(sb: any, productId: string, query: string): Promise<string[]> {
  const out: string[] = [];
  const { data: row, error: catalogError } = await sb.from("system_a_catalog").select("name, description, extra_data, technical_specs, clinical_indications, compatibility_list, contraindications").eq("id", productId).maybeSingle();
  if (catalogError) throw new Error(catalogError.message);
  if (row?.description) out.push(clip(row.description, 1200));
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
  // A pergunta pode tratar de resina/pós-cura: busque também na mesma base central,
  // sem exigir vínculo exclusivo com a entidade da impressora.
  const terms = [...new Set(normText(`${row?.name ?? ""} ${query}`).split(" ").filter((t) => t.length >= 4))].slice(0, 32);
  if (terms.length) {
    const { data: hits, error } = await sb.rpc("rag_v3_exact_search", { query_text: terms.join(" or "), match_count: 30, filter_language: "pt", min_authority: 30 });
    if (error) console.error("[sdr-adaptive] busca técnica", error.message);
    const reviewed = (hits ?? []).filter((h: any) => EXTERNAL_CLAIM_STATUSES.includes(h.validation_status) && h.source_type !== "transcricao_vendas");
    const sourceIds = [...new Set(reviewed.map((h: any) => h.source_id))];
    if (sourceIds.length) {
      const { data: sources, error: sourceError } = await sb.from("rag_v3_sources").select("id").in("id", sourceIds).eq("active", true).eq("do_not_recommend", false).in("validation_status", EXTERNAL_CLAIM_STATUSES);
      if (sourceError) console.error("[sdr-adaptive] fontes técnicas", sourceError.message);
      const allowed = new Set((sources ?? []).map((s: any) => s.id));
      out.push(...pickRelevant(reviewed.filter((h: any) => allowed.has(h.source_id) && h.chunk_text).map((h: any) => `Fonte revisada (${h.title}): ${h.chunk_text}`), query, 8).map((text) => clip(text, 1200)));
    }
  }
  return [...new Set(out)];
}

const FACTS: [string, string][] = [["nome", "Nome"], ["area_atuacao", "Área de atuação"], ["especialidade", "Especialidade"], ["cidade", "Cidade"], ["uf", "UF"], ["equip_scanner", "Scanner"], ["equip_impressora", "Impressora"], ["equip_cad", "Software CAD"], ["produto_interesse", "Interesse já registrado"], ["real_status", "Situação no CRM"], ["piperun_stage_name", "Etapa atual"]];

/** Dados brutos usados para montar o contexto: servem para gravar na ficha o que o contato respondeu na conversa. */
export type AdaptiveSource = { lead: Record<string, unknown> | null; form: { id: string; name: string; fields: FormField[] } | null; values: Record<string, string> };
export async function loadAdaptiveContext(sb: any, input: { userMessages: string[]; leadId: string | null; playbook?: boolean }): Promise<AdaptiveContext & { source: AdaptiveSource }> {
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
  const [form, knowledge, answers, timeline] = await Promise.all([
    product ? safe("formulário", () => loadForm(sb, product.id), null) : Promise.resolve(null),
    product ? safe("conhecimento", () => loadKnowledge(sb, product.id, input.userMessages.slice(-3).join(" ")), [] as string[]) : Promise.resolve([] as string[]),
    lead ? safe("respostas", async () => ((await sb.from("smartops_form_field_responses").select("field_id, field_label, value, created_at").eq("lead_id", lead.id).order("created_at").limit(500)).data ?? []) as FormAnswer[], [] as FormAnswer[]) : Promise.resolve([] as FormAnswer[]),
    lead ? safe("linha do tempo", async () => ((await sb.rpc("fn_lead_timeline_unified", { p_lead_id: lead.id, p_limit: 300, p_categories: null })).data ?? []) as any[], [] as any[]) : Promise.resolve([] as any[]),
  ]);
  const facts = lead ? FACTS.filter(([k]) => lead[k] != null && String(lead[k]).trim()).map(([k, label]) => `${label}: ${clip(lead[k], 120)}`) : [];
  // Um mesmo título (ex.: a mesma página vista várias vezes) entra uma vez só, na data mais recente.
  const seen = new Set<string>();
  const history = timeline.filter((t) => t?.title && !TECHNICAL_EVENTS.has(String(t.event_type)))
    .filter((t) => { const k = normText(t.title); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 12)
    .map((t) => `${String(t.event_timestamp ?? "").slice(0, 10)} — ${String(t.event_type) === "page_view" ? "Viu a página: " : ""}${clip(t.title, 110)}`);
  const values = form ? fieldValues(form.fields, lead, answers) : {};
  return {
    interest, form: form ? { name: form.name } : null,
    qualification: form ? qualification(form.fields, values) : null,
    lead: { known: !!lead, facts, history }, knowledge, playbook,
    source: { lead, form, values },
  };
}
