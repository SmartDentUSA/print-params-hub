// Contexto completo do cliente para reuniões: o mesmo levantamento alimenta o briefing
// pré-reunião (crm-meeting-briefing) e o panorama do relatório pós-reunião
// (blueprint-meeting-analyzer). Só lê; regras puras exportadas e testadas em meeting-context_test.ts.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { fetchProductDossier, renderDossierForPrompt } from "./product-rag.ts";

const SITE = "https://www.smartdent.com.br";
const fold = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const day = (iso: unknown) => { const s = String(iso ?? ""); return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : ""; };
const cut = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };

/** "BAURU (SP)" e "Bauru" são a mesma cidade. */
export function normCity(s: unknown): string { return fold(String(s ?? "").replace(/\([^)]*\)/g, "")); }

/** Eventos de sincronização e bastidores que não contam a história do cliente. */
export const TIMELINE_NOISE = /^(crm_deal_snapshot|crm_deal_updated|field_enriched|duplicate_deal_quarantined|zernio_lead_raw|kol_profile|kol_portal|kol_contract_draft|vendas_duplicates|golden_rule|crm_lead_time|client_portal_login|push_opt_in|commercial_conversion_consumed|reuniao_briefing|identity_|merge_)|snapshot|_sync(ed)?$/i;

export type TimelineRow = { event_type: string; entity_name?: string | null; event_timestamp: string; source_channel?: string | null; snippet?: string };

/** Trecho legível do evento (resposta, mensagem, transcrição), quando existe. */
export function eventSnippet(data: unknown, max = 260): string {
  if (!data || typeof data !== "object") return "";
  const d = data as Record<string, unknown>;
  for (const k of ["transcript", "transcricao", "transcription", "text", "message", "mensagem", "body", "note", "nota", "answer", "resposta", "description", "comment", "reason", "motivo", "label"]) {
    const v = d[k];
    if (typeof v === "string" && v.trim()) return cut(v, max);
  }
  return "";
}

/** Formulário enviado, como registrado na linha do tempo: nome do formulário e cada pergunta com a resposta. */
export function formEventLine(at: unknown, data: unknown): string {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const answers = (Array.isArray(d.responses) ? d.responses : []).map((r) => { const x = r as Record<string, unknown>; return x?.label && x?.value != null && x.value !== "" ? `${cut(x.label, 80)}: ${cut(x.value, 160)}` : ""; }).filter(Boolean);
  if (!d.form_name && !answers.length) return "";
  return [day(at), cut(d.form_name ?? "formulário", 120), d.evento ? `evento: ${cut(d.evento, 80)}` : "", d.consultor ? `consultor: ${cut(d.consultor, 60)}` : "", d.utm_campaign ? `campanha: ${cut(d.utm_campaign, 60)}` : "", answers.join(" | ")].filter(Boolean).join(" · ");
}

/** Proposta do PipeRun registrada na linha do tempo: funil, itens com quantidade e valor, e o link do PDF. */
export function proposalEventLine(at: unknown, name: unknown, data: unknown): string {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const items = (Array.isArray(d.items) ? d.items : []).slice(0, 15).map((r) => { const x = r as Record<string, any>; const n = x?.item?.name ?? x?.name; return n ? `${x.quantity ?? 1}× ${cut(n, 70)}${x.value != null ? ` (R$ ${x.value})` : ""}` : ""; }).filter(Boolean);
  return [day(at), cut(name ?? "Proposta", 60), d.funil ? `funil ${d.funil}` : "", d.etapa ? `etapa ${d.etapa}` : "", items.join("; "), typeof d.link === "string" ? d.link : ""].filter(Boolean).join(" · ");
}

/** Linha do tempo sem ruído; repetições seguidas do mesmo evento viram uma linha com contagem. */
export function compactTimeline(rows: TimelineRow[], max = 140): string[] {
  const out: Array<{ key: string; line: string; n: number }> = [];
  for (const r of rows) {
    if (TIMELINE_NOISE.test(String(r.event_type ?? ""))) continue;
    const key = `${r.event_type}|${fold(r.entity_name)}`;
    const last = out[out.length - 1];
    if (last && last.key === key && !r.snippet) { last.n++; continue; }
    out.push({ key, n: 1, line: [day(r.event_timestamp), r.event_type, cut(r.entity_name, 90), r.source_channel ?? "", r.snippet ?? ""].filter(Boolean).join(" · ") });
    if (out.length >= max) break;
  }
  return out.map((o) => (o.n > 1 ? `${o.line} (×${o.n})` : o.line));
}

const LEAD_KEYS = ["nome", "email", "telefone_normalized", "cidade", "uf", "especialidade", "area_atuacao", "empresa_nome", "produto_interesse", "produto_interesse_auto", "origem_primeiro_contato", "origem_campanha", "form_name", "data_primeiro_contato", "created_at", "lead_status", "real_status", "status_atual_lead_crm", "proprietario_lead_crm", "ultima_etapa_comercial", "tags_crm", "ltv_total", "total_deals_all", "tem_scanner", "tem_impressora", "impressora_modelo", "instagram", "utm_source", "utm_medium", "utm_campaign", "astron_status", "astron_courses_total", "astron_courses_completed", "astron_last_login_at", "lojaintegrada_ltv", "lojaintegrada_total_pedidos_pagos", "lojaintegrada_primeira_compra", "lojaintegrada_ultimo_pedido_data", "lojaintegrada_produtos_comprados", "lojaintegrada_cupom_desconto", "resumo_historico_ia"];
const LEAD_PREFIXES = /^(sdr_|equip_|imprime_)/;
const LEAD_SKIP = /(_ip_hash|_serial|_json|_raw|_started_at|_answered_at|_answered_fields|_duracao_seg)$/;

/** Dados do cadastro que descrevem o cliente: campos fixos mais todas as respostas de formulário e equipamentos preenchidos. */
export function leadFacts(lead: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!lead) return out;
  for (const [k, v] of Object.entries(lead)) {
    if (!LEAD_KEYS.includes(k) && !(LEAD_PREFIXES.test(k) && !LEAD_SKIP.test(k))) continue;
    if (v == null || v === "" || v === false) continue;
    if (Array.isArray(v)) { if (v.length) out[k] = cut(v.filter((x) => typeof x !== "object").join(", "), 400); continue; }
    if (typeof v === "object") continue;
    out[k] = cut(v, k === "resumo_historico_ia" ? 1500 : 300);
  }
  return out;
}

/** Vendedores que já falaram com o cliente, do mais recente para o mais antigo (nomes numéricos são ruído de sincronização). */
export function recentSellers(rows: Array<{ name?: string | null; at?: string | null }>, max = 6): Array<{ nome: string; ultimo_contato: string }> {
  const best = new Map<string, { nome: string; at: string }>();
  for (const r of rows) {
    const nome = String(r.name ?? "").replace(/\s+/g, " ").trim();
    if (!nome || /^\d+$/.test(nome)) continue;
    const at = String(r.at ?? "");
    const cur = best.get(fold(nome));
    if (!cur || at > cur.at) best.set(fold(nome), { nome, at });
  }
  return [...best.values()].sort((a, b) => b.at.localeCompare(a.at)).slice(0, max).map((x) => ({ nome: x.nome, ultimo_contato: day(x.at) }));
}

/** Só referências do mesmo lugar: primeiro a mesma cidade, depois o mesmo estado; nunca de outro estado. */
export function pickLocal<T>(items: T[], city: unknown, uf: unknown, get: (x: T) => { city?: unknown; uf?: unknown }, max = 5): T[] {
  const c = normCity(city), u = fold(uf);
  if (!c && !u) return [];
  const same: T[] = [], state: T[] = [];
  for (const it of items) {
    const g = get(it);
    if (c && normCity(g.city) === c && (!u || !fold(g.uf) || fold(g.uf) === u)) same.push(it);
    else if (u && fold(g.uf) === u) state.push(it);
  }
  return [...same, ...state].slice(0, max);
}

/** Instagram como endereço clicável; vazio quando o cadastro não tem um usuário válido. */
export function instagramUrl(v: unknown): string {
  const m = String(v ?? "").trim().replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/[/?].*$/, "");
  return /^[A-Za-z0-9._]{2,30}$/.test(m) ? `https://www.instagram.com/${m}` : "";
}

export interface MeetingContext {
  lead_name: string; city: string; uf: string; product: string;
  facts: Record<string, string>;
  first_interaction: { data: string; evento: string } | null;
  deals: Array<Record<string, unknown>>;
  proposals: string[]; forms: string[]; pages: string[]; timeline: string[]; notes: string[]; activities: string[];
  orders: string[]; courses: string[]; products: string[]; sdr: string[];
  meetings: Array<{ data: string; vendedor: string; titulo: string; resumo: string; detalhes: string[]; transcricao: string }>;
  sellers: Array<{ nome: string; ultimo_contato: string }>;
  kol_referrals: string[];
  testimonials: Array<{ titulo: string; url: string; cidade: string; uf: string }>;
  professionals: Array<{ nome: string; instagram: string; cidade: string; uf: string; especialidade: string }>;
  product_dossier: string;
  sources: Record<string, number>;
}

type Sb = SupabaseClient;
// deno-lint-ignore no-explicit-any
const rows = async (q: PromiseLike<{ data: any; error: any }>, label: string): Promise<any[]> => {
  try { const { data, error } = await q; if (error) { console.warn("[meeting-context]", label, error.message); return []; } return data ?? []; }
  catch (e) { console.warn("[meeting-context]", label, String(e)); return []; }
};
const SNIPPET_TYPES = ["form_response", "form_submission", "whatsapp_audio", "whatsapp_imagem", "whatsapp_media_transcribed", "whatsapp_message_received", "whatsapp_agent_reply", "kol_indicacao", "crm_deal_lost", "social_dm_received", "social_comment", "captura_whatsapp", "nps_respondido", "whatsapp_campaign_lead", "crm_activity"];

/** Levanta tudo o que o sistema sabe do cliente. `excludeDedupe` tira o relatório da própria reunião (reanálise). */
export async function gatherMeetingContext(sb: Sb, i: { leadId: string; crmDealUuid?: string | null; piperunDealId?: string | number | null; excludeDedupe?: string | null }): Promise<MeetingContext> {
  const id = i.leadId;
  const { data: lead } = await sb.from("lia_attendances").select("*").eq("id", id).is("merged_into", null).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const L = (lead ?? {}) as Record<string, any>;
  const city = String(L.cidade ?? L.prof_city ?? "").trim(), uf = String(L.uf ?? "").trim();
  const [deals, proposals, items, forms, pages, light, rich, propEvents, first, notes, acts, orders, courses, products, sdr, reports, kols, tests, profs] = await Promise.all([
    rows(sb.from("deals").select("id, piperun_deal_id, deal_title, pipeline_name, stage_name, status, owner_name, value, items_text, origin_name, loss_reason, piperun_created_at, closed_at, created_at").eq("lead_id", id).order("piperun_created_at", { ascending: false, nullsFirst: false }).limit(40), "deals"),
    rows(sb.from("crm_proposals").select("number, status, items, totals, created_at, created_by_name, deal_id").eq("lead_id", id).order("created_at", { ascending: false }).limit(15), "proposals"),
    rows(sb.from("deal_items").select("deal_id, product_name, nome_produto, quantity, quantidade, total_value, valor_total, deal_date, data_proposta, vendor_name").eq("lead_id", id).limit(120), "deal_items"),
    rows(sb.from("lead_form_submissions").select("form_type, form_id, form_data, message, product_mentioned, equipment_mentioned, submitted_at").eq("lead_id", id).order("submitted_at", { ascending: false }).limit(30), "forms"),
    rows(sb.from("lead_page_views").select("page_path, page_title, page_type, viewed_at, utm_campaign").eq("lead_id", id).order("viewed_at", { ascending: false }).limit(300), "pages"),
    rows(sb.from("lead_activity_log").select("event_type, entity_name, event_timestamp, source_channel").eq("lead_id", id).order("event_timestamp", { ascending: false }).limit(700), "timeline"),
    rows(sb.from("lead_activity_log").select("event_type, entity_name, event_timestamp, source_channel, event_data").eq("lead_id", id).in("event_type", SNIPPET_TYPES).order("event_timestamp", { ascending: false }).limit(120), "timeline_rich"),
    rows(sb.from("lead_activity_log").select("entity_name, event_timestamp, event_data").eq("lead_id", id).eq("event_type", "crm_proposal").order("event_timestamp", { ascending: false }).limit(15), "proposal_events"),
    rows(sb.from("lead_activity_log").select("event_type, entity_name, event_timestamp").eq("lead_id", id).order("event_timestamp", { ascending: true }).limit(1), "first"),
    rows(sb.from("crm_notes").select("body, created_by_name, created_at").eq("lead_id", id).order("created_at", { ascending: false }).limit(40), "notes"),
    rows(sb.from("crm_activities").select("kind, title, due_at, done_at, assigned_name, created_at").eq("lead_id", id).order("created_at", { ascending: false }).limit(50), "activities"),
    rows(sb.from("loja_integrada_orders").select("numero_pedido, status, data_pedido, valor_total, cupom_codigo, itens_json").eq("attendance_id", id).order("data_pedido", { ascending: false }).limit(20), "orders"),
    rows(sb.from("lead_course_progress").select("course_name, course_category, progress_pct, status, last_accessed_at, completed_at").eq("lead_id", id).order("last_accessed_at", { ascending: false, nullsFirst: false }).limit(30), "courses"),
    rows(sb.from("lead_product_history").select("product_name, product_category, view_count, last_viewed_at, cart_count, purchase_count, purchased_at").eq("lead_id", id).order("last_interaction_at", { ascending: false, nullsFirst: false }).limit(25), "products"),
    rows(sb.from("lead_sdr_interactions").select("sdr_name, interaction_type, notes, outcome, product_interest, competitor_mentioned, contacted_at").eq("lead_id", id).order("contacted_at", { ascending: false }).limit(15), "sdr"),
    rows(sb.from("lead_activity_log").select("event_timestamp, dedupe_hash, event_data").eq("lead_id", id).eq("event_type", "reuniao_analisada").order("event_timestamp", { ascending: false }).limit(8), "reports"),
    rows(sb.from("v_kol_leads_reportable").select("id, nome, prof_display_name, prof_kol_form_ids"), "kols"),
    uf ? rows(sb.from("v_testimonials_geo").select("title, slug, geo_city, geo_uf, client_name").eq("geo_uf", uf.toUpperCase()).limit(200), "testimonials") : Promise.resolve([]),
    rows(sb.from("lia_attendances").select("id, prof_display_name, instagram, prof_city, cidade, uf, especialidade").is("merged_into", null).not("prof_display_name", "is", null).not("instagram", "is", null).limit(400), "professionals"),
  ]);

  const current = deals.find((d) => (i.crmDealUuid && d.id === i.crmDealUuid) || (i.piperunDealId && String(d.piperun_deal_id) === String(i.piperunDealId)));
  const product = String(current?.items_text || L.produto_interesse || L.produto_interesse_auto || "").trim();
  const dossier = product ? renderDossierForPrompt(await fetchProductDossier(sb as never, cut(product, 120)), "Produto de interesse") : "";

  const itemsByDeal = new Map<string, string[]>();
  for (const it of items) {
    const name = String(it.nome_produto ?? it.product_name ?? "").trim();
    if (!name) continue;
    const arr = itemsByDeal.get(String(it.deal_id)) ?? [];
    const q = it.quantidade ?? it.quantity;
    if (arr.length < 12) arr.push(`${q ? `${q}× ` : ""}${cut(name, 80)}`);
    itemsByDeal.set(String(it.deal_id), arr);
  }
  const dealRows = deals.map((d) => ({
    atual: d === current, titulo: d.deal_title, funil: d.pipeline_name, etapa: d.stage_name, situacao: d.status, vendedor: d.owner_name, valor: d.value, origem: d.origin_name,
    criado: day(d.piperun_created_at ?? d.created_at), fechado: day(d.closed_at), motivo_perda: d.loss_reason, itens: itemsByDeal.get(String(d.id))?.join("; ") || cut(d.items_text, 300),
  }));

  const richByKey = new Map<string, string>();
  for (const r of rich) richByKey.set(`${r.event_type}|${r.event_timestamp}`, eventSnippet(r.event_data));
  const timeline = compactTimeline(light.map((r) => ({ ...r, snippet: richByKey.get(`${r.event_type}|${r.event_timestamp}`) || undefined })));

  const pageCount = new Map<string, { n: number; last: string; type: string }>();
  for (const p of pages) {
    const key = cut(p.page_title || p.page_path, 110);
    if (!key) continue;
    const cur = pageCount.get(key) ?? { n: 0, last: day(p.viewed_at), type: String(p.page_type ?? "") };
    cur.n++; pageCount.set(key, cur);
  }

  const formIds = new Set(forms.map((f) => String(f.form_id ?? "")).filter(Boolean));
  const kolReferrals = kols.filter((k) => k.id !== id && [...formIds].some((f) => JSON.stringify(k.prof_kol_form_ids ?? "").includes(f))).map((k) => String(k.prof_display_name || k.nome));

  const meetings = reports.filter((r) => !i.excludeDedupe || r.dedupe_hash !== i.excludeDedupe).map((r, idx) => {
    const d = r.event_data ?? {}, a = d.analysis ?? {};
    const det: string[] = [];
    const add = (t: string, xs: unknown) => { if (Array.isArray(xs) && xs.length) det.push(`${t}: ${xs.map((x) => (typeof x === "string" ? x : `${x?.responsavel ?? ""} ${x?.acao ?? ""}`.trim())).join("; ")}`); };
    if (a.temperatura) det.push(`Temperatura: ${a.temperatura}`);
    add("Decisões", a.decisoes); add("Objeções", a.objecoes); add("Dores", a.dores); add("Desafios", a.desafios); add("Produtos citados", a.produtos_citados); add("Próximos passos", a.proximos_passos);
    if (a.comportamento_lead) det.push(`Comportamento: ${a.comportamento_lead}`);
    return { data: day(d.scheduled_start ?? r.event_timestamp), vendedor: String(d.seller_name ?? ""), titulo: String(d.title ?? "Reunião"), resumo: String(a.resumo ?? ""), detalhes: det, transcricao: idx < 3 ? String(d.notes_text ?? "").slice(0, 20_000) : "" };
  });

  const testimonials = pickLocal(tests, city, uf, (t) => ({ city: t.geo_city, uf: t.geo_uf }), 5).map((t) => ({ titulo: String(t.title), url: `${SITE}/base-conhecimento/E/${t.slug}`, cidade: String(t.geo_city ?? ""), uf: String(t.geo_uf ?? "") }));
  const professionals = pickLocal(profs.filter((p) => p.id !== id && instagramUrl(p.instagram)), city, uf, (p) => ({ city: p.prof_city ?? p.cidade, uf: p.uf }), 5)
    .map((p) => ({ nome: String(p.prof_display_name), instagram: instagramUrl(p.instagram), cidade: String(p.prof_city ?? p.cidade ?? "").replace(/\s*\([^)]*\)/g, ""), uf: String(p.uf ?? ""), especialidade: String(p.especialidade ?? "") }));

  const ctx: MeetingContext = {
    lead_name: String(L.nome ?? "").trim() || "Cliente", city, uf, product,
    facts: leadFacts(L),
    first_interaction: first[0] ? { data: day(L.data_primeiro_contato) && day(L.data_primeiro_contato) < day(first[0].event_timestamp) ? day(L.data_primeiro_contato) : day(first[0].event_timestamp), evento: [first[0].event_type, first[0].entity_name].filter(Boolean).join(" · ") } : (day(L.data_primeiro_contato || L.created_at) ? { data: day(L.data_primeiro_contato || L.created_at), evento: String(L.origem_primeiro_contato ?? "cadastro") } : null),
    deals: dealRows,
    proposals: [...propEvents.map((p) => proposalEventLine(p.event_timestamp, p.entity_name, p.event_data)).filter(Boolean), ...proposals.map((p) => `${day(p.created_at)} · proposta ${p.number ?? ""} · ${p.status ?? ""} · por ${p.created_by_name ?? "—"} · total ${p.totals?.total ?? p.totals?.grand_total ?? "—"} · ${(Array.isArray(p.items) ? p.items : []).slice(0, 12).map((x: Record<string, unknown>) => `${x.quantity ?? x.qty ?? 1}× ${cut(x.name ?? x.product ?? x.title, 70)}`).join("; ")}`)],
    forms: [...rich.filter((r) => r.event_type === "form_submission").map((r) => formEventLine(r.event_timestamp, r.event_data)).filter(Boolean), ...forms.map((f) => `${day(f.submitted_at)} · ${f.form_type ?? "formulário"} · ${cut(JSON.stringify(f.form_data ?? {}), 700)}${f.message ? ` · mensagem: ${cut(f.message, 300)}` : ""}`)],
    pages: [...pageCount.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 40).map(([k, v]) => `${k}${v.type ? ` [${v.type}]` : ""} · ${v.n} acesso${v.n > 1 ? "s" : ""} · último ${v.last}`),
    timeline,
    notes: notes.map((n) => `${day(n.created_at)} · ${n.created_by_name ?? "—"}: ${cut(n.body, 500)}`),
    activities: acts.map((a) => `${day(a.due_at ?? a.created_at)} · ${a.kind} · ${cut(a.title, 140)} · ${a.assigned_name ?? "—"} · ${a.done_at ? "concluída" : "em aberto"}`),
    orders: orders.map((o) => `${day(o.data_pedido)} · pedido ${o.numero_pedido ?? ""} · ${o.status ?? ""} · R$ ${o.valor_total ?? "—"}${o.cupom_codigo ? ` · cupom ${o.cupom_codigo}` : ""} · ${(Array.isArray(o.itens_json) ? o.itens_json : []).slice(0, 10).map((x: Record<string, unknown>) => cut(x.nome ?? x.nome_produto ?? x.name, 70)).filter(Boolean).join("; ")}`),
    courses: courses.map((c) => `${cut(c.course_name, 110)} · ${c.progress_pct ?? 0}% · ${c.status ?? ""} · último acesso ${day(c.last_accessed_at) || "—"}${c.completed_at ? ` · concluído ${day(c.completed_at)}` : ""}`),
    products: products.map((p) => `${cut(p.product_name, 90)} · ${p.view_count ?? 0} visualizações${p.cart_count ? ` · ${p.cart_count}× no carrinho` : ""}${p.purchase_count ? ` · ${p.purchase_count} compra(s), última ${day(p.purchased_at)}` : ""} · último acesso ${day(p.last_viewed_at) || "—"}`),
    sdr: sdr.map((s) => `${day(s.contacted_at)} · ${s.sdr_name ?? "—"} · ${s.interaction_type ?? ""} · ${cut(s.notes, 300)}${s.outcome ? ` · resultado: ${s.outcome}` : ""}${s.competitor_mentioned ? ` · concorrente: ${s.competitor_mentioned}` : ""}`),
    meetings,
    sellers: recentSellers([
      ...deals.map((d) => ({ name: d.owner_name, at: d.closed_at ?? d.piperun_created_at ?? d.created_at })),
      ...acts.map((a) => ({ name: a.assigned_name, at: a.done_at ?? a.due_at ?? a.created_at })),
      ...sdr.map((s) => ({ name: s.sdr_name, at: s.contacted_at })),
      ...meetings.map((m) => ({ name: m.vendedor, at: m.data })),
    ]),
    kol_referrals: [...new Set(kolReferrals)],
    testimonials, professionals, product_dossier: dossier,
    sources: {},
  };
  ctx.sources = { negocios: ctx.deals.length, propostas: ctx.proposals.length, formularios: ctx.forms.length, paginas: ctx.pages.length, eventos: ctx.timeline.length, anotacoes: ctx.notes.length, pedidos_loja: ctx.orders.length, cursos: ctx.courses.length, reunioes: ctx.meetings.length, depoimentos: testimonials.length, profissionais: professionals.length };
  return ctx;
}

const sec = (title: string, lines: string[], empty = "nenhum registro") => `## ${title}\n${lines.length ? lines.map((l) => `- ${l}`).join("\n") : `- ${empty}`}`;

/** Texto do contexto para o modelo. Seções vazias aparecem como "nenhum registro" para a IA não supor nada. */
export function renderMeetingContext(c: MeetingContext, max = 110_000): string {
  const parts = [
    `# Cliente: ${c.lead_name}${c.city ? ` — ${c.city}${c.uf ? `/${c.uf}` : ""}` : ""}`,
    sec("Cadastro, respostas de formulários e equipamentos", Object.entries(c.facts).map(([k, v]) => `${k}: ${v}`)),
    sec("Primeira interação com a Smart Dent", c.first_interaction ? [`${c.first_interaction.data} · ${c.first_interaction.evento}`] : []),
    sec("Indicação por profissional parceiro (KOL)", c.kol_referrals, "nenhuma indicação identificada pelos formulários"),
    sec("Negócios (o marcado atual=true é o desta reunião)", c.deals.map((d) => JSON.stringify(d))),
    sec("Propostas geradas no CRM", c.proposals),
    sec("Formulários enviados", c.forms),
    sec("Últimos vendedores com quem falou", c.sellers.map((s) => `${s.nome} · ${s.ultimo_contato || "sem data"}`)),
    sec("Reuniões anteriores (resumos)", c.meetings.map((m) => `${m.data} · ${m.titulo} · ${m.vendedor} · ${m.resumo}${m.detalhes.length ? ` | ${m.detalhes.join(" | ")}` : ""}`)),
    sec("Anotações do negócio", c.notes),
    sec("Atividades e tarefas", c.activities),
    sec("Contatos de pré-vendas", c.sdr),
    sec("Compras na loja virtual", c.orders),
    sec("Cursos (Astron)", c.courses),
    sec("Produtos vistos / comprados", c.products),
    sec("Conteúdos e páginas acessadas", c.pages),
    sec("Linha do tempo (mais recente primeiro)", c.timeline),
    c.product_dossier ? `## Ficha do produto de interesse\n${c.product_dossier}` : "## Ficha do produto de interesse\n- não encontrada no catálogo",
    sec(`Depoimentos de clientes da mesma cidade/estado`, c.testimonials.map((t) => `${t.titulo} · ${t.cidade || t.uf}`), "nenhum depoimento da região"),
    ...c.meetings.filter((m) => m.transcricao).map((m) => `## Transcrição da reunião de ${m.data}\n${m.transcricao}`),
  ];
  return parts.join("\n\n").slice(0, max);
}
