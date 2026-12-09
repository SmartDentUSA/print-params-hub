// Apoio à reunião anexado pelo servidor (nunca escrito pela IA): depoimentos, profissionais cadastrados e
// clientes num raio de 30 km da cidade da PESSOA (nunca da empresa), e materiais do produto de interesse.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { cepCity, findCity, lookupNear, nearIndex, RADIUS_KM, type City } from "./geo-br.ts";

const SITE = "https://www.smartdent.com.br";
const fold = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cut = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
/** Texto de um campo que pode vir como lista (ex.: especialidade ["A","B"]). */
export function plain(v: unknown): string {
  let x: unknown = v;
  if (typeof x === "string" && /^\s*\[.*\]\s*$/.test(x)) { try { x = JSON.parse(x); } catch { /* texto comum */ } }
  return Array.isArray(x) ? x.filter((i) => typeof i === "string" && i.trim()).join(", ") : String(x ?? "").trim();
}

export interface MeetingSupport {
  base: { cidade: string; uf: string; raio_km: number; fonte: "cadastro" | "cep" } | null;
  depoimentos: Array<{ titulo: string; url: string; cidade: string; uf: string; km: number }>;
  profissionais: Array<{ nome: string; cidade: string; uf: string; km: number; especialidade: string; area_atuacao: string; instagram: string; site: string; youtube: string; tiktok: string; linkedin: string; facebook: string; whatsapp: string; mesma_area: boolean; mesma_solucao: boolean }>;
  clientes: Array<{ nome: string; cidade: string; uf: string; km: number; especialidade: string; comprou: string; mesmo_produto: boolean }>;
  materiais: Array<{ tipo: "video" | "documento" | "ebook" | "artigo"; titulo: string; url: string }>;
}
export const EMPTY_SUPPORT: MeetingSupport = { base: null, depoimentos: [], profissionais: [], clientes: [], materiais: [] };

/** Cidade da pessoa: perfil, depois cadastro, depois CEP. A cidade da empresa nunca é usada. */
export async function personCity(L: Record<string, unknown>, byCep: (cep: unknown) => Promise<City | null> = cepCity): Promise<{ city: City; fonte: "cadastro" | "cep" } | null> {
  for (const [c, u] of [[L.prof_city, L.prof_state ?? L.uf], [L.cidade, L.uf]]) {
    const hit = findCity(c, u) ?? findCity(c);
    if (hit) return { city: hit, fonte: "cadastro" };
  }
  for (const cep of [L.prof_cep, L.lojaintegrada_cep]) {
    const hit = await byCep(cep);
    if (hit) return { city: hit, fonte: "cep" };
  }
  return null;
}

const STOP = new Set(["para", "com", "sem", "kit", "smart", "dent", "smartdent", "novo", "nova", "linha", "combo", "unidade", "unidades", "cada"]);
/** Palavras que identificam o produto (sem códigos nem termos genéricos). */
export function productTokens(product: unknown): string[] {
  return [...new Set(fold(product).split(" ").filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !STOP.has(t)))].slice(0, 12);
}
/** Mesmo produto/solução: pelo menos metade das palavras do produto aparece no texto. */
export function sameProduct(tokens: string[], text: unknown): boolean {
  if (!tokens.length) return false;
  const t = ` ${fold(text)} `;
  const hits = tokens.filter((k) => t.includes(k)).length;
  return hits >= Math.max(1, Math.ceil(tokens.length / 2));
}

/** Endereço http(s) válido; "" para vazio ou malformado. */
export function httpUrl(v: unknown): string {
  let s = String(v ?? "").trim();
  if (!s || /\s/.test(s) || (s.match(/https?:\/\//g) ?? []).length > 1) return "";
  if (!/^https?:\/\//i.test(s)) { if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/|$)/i.test(s)) return ""; s = `https://${s}`; }
  try { return new URL(s).toString(); } catch { return ""; }
}
/** Perfil de rede social: aceita endereço inteiro ou só o usuário. */
export function socialUrl(v: unknown, base: string): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s) || /\.[a-z]{2,}\//i.test(s)) return httpUrl(s);
  const user = s.replace(/^@/, "").replace(/[/?].*$/, "");
  return /^[A-Za-z0-9._-]{2,40}$/.test(user) ? `${base}${user}` : "";
}
/** WhatsApp só com dígitos e DDI; "" quando o número é curto demais. */
export function waDigits(v: unknown): string {
  const d = String(v ?? "").replace(/\D/g, "");
  if (d.length < 10) return "";
  return d.length <= 11 ? `55${d}` : d;
}

// deno-lint-ignore no-explicit-any
const rows = async (q: PromiseLike<{ data: any; error: any }>, label: string): Promise<any[]> => {
  try { const { data, error } = await q; if (error) { console.warn("[meeting-support]", label, error.message); return []; } return data ?? []; }
  catch (e) { console.warn("[meeting-support]", label, String(e)); return []; }
};
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const noAccent = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

async function materials(sb: SupabaseClient, productName: string): Promise<MeetingSupport["materiais"]> {
  if (!productName) return [];
  const cat = await rows(sb.from("system_a_catalog").select("id").eq("active", true).eq("name", productName).limit(1), "catalog");
  const pid = cat[0]?.id;
  if (!pid) return [];
  const [docs, vids, arts, cats] = await Promise.all([
    rows(sb.from("catalog_documents").select("document_name, file_url, document_type").eq("product_id", pid).eq("active", true).order("order_index").limit(8), "docs"),
    rows(sb.from("knowledge_videos").select("title, content_id").eq("product_id", pid).not("content_id", "is", null).order("relevance_score", { ascending: false, nullsFirst: false }).limit(6), "videos"),
    rows(sb.from("knowledge_contents").select("id, title, slug, category_id").eq("active", true).contains("recommended_products", [pid]).limit(6), "articles"),
    rows(sb.from("knowledge_categories").select("id, letter"), "categories"),
  ]);
  const letter = new Map(cats.map((c) => [c.id, String(c.letter)]));
  const vidContents = vids.length ? await rows(sb.from("knowledge_contents").select("id, slug, category_id").eq("active", true).in("id", vids.map((v) => v.content_id)), "video_contents") : [];
  const page = (c: { slug?: string; category_id?: string } | undefined) => (c?.slug && letter.get(c.category_id ?? "") ? `${SITE}/base-conhecimento/${letter.get(c.category_id!)}/${c.slug}` : "");
  const out: MeetingSupport["materiais"] = [];
  const seen = new Set<string>();
  const add = (tipo: MeetingSupport["materiais"][number]["tipo"], titulo: unknown, url: string) => { if (url && titulo && !seen.has(url)) { seen.add(url); out.push({ tipo, titulo: cut(titulo, 110), url }); } };
  for (const v of vids) add("video", v.title, page(vidContents.find((c) => c.id === v.content_id)));
  for (const d of docs) add(String(d.document_type) === "ebook" ? "ebook" : "documento", d.document_name, httpUrl(d.file_url));
  for (const a of arts) add("artigo", a.title, page(a));
  return out.slice(0, 14);
}

/** Levanta o apoio à reunião. Qualquer falha devolve listas vazias; nunca impede o briefing nem o relatório. */
export async function gatherSupport(sb: SupabaseClient, i: { leadId: string; lead: Record<string, unknown>; product: string; productName?: string | null }): Promise<MeetingSupport> {
  const L = i.lead;
  const tokens = productTokens(`${i.productName ?? ""} ${i.product}`);
  const [loc, materiais] = await Promise.all([personCity(L), materials(sb, String(i.productName ?? "")).catch(() => [])]);
  if (!loc) return { ...EMPTY_SUPPORT, materiais };
  const idx = nearIndex(loc.city, RADIUS_KM);
  const near = [...idx.values()].slice(0, 30);
  const ufs = [...new Set(near.map((c) => c.uf))];
  const cityFilter = [...new Set(near.flatMap((c) => [c.nome, noAccent(c.nome)]))].map((n) => `cidade.ilike."${n.replace(/"/g, "")}%"`).join(",");

  const [tests, profs, leads] = await Promise.all([
    rows(sb.from("v_testimonials_geo").select("title, slug, geo_city, geo_uf").in("geo_uf", ufs).not("geo_city", "is", null).limit(400), "testimonials"),
    rows(sb.from("lia_attendances").select("id, prof_display_name, instagram, prof_site, prof_youtube, prof_tiktok, pessoa_linkedin, pessoa_facebook, prof_wa_number, prof_city, prof_state, cidade, uf, especialidade, area_atuacao, produto_interesse, produto_interesse_auto, impressora_modelo, lojaintegrada_produtos_comprados").is("merged_into", null).not("prof_display_name", "is", null).limit(500), "professionals"),
    rows(sb.from("lia_attendances").select("id, nome, cidade, uf, especialidade").is("merged_into", null).or(cityFilter).order("ltv_total", { ascending: false, nullsFirst: false }).limit(1000), "city_leads"),
  ]);

  const depoimentos = tests.map((t) => ({ t, n: lookupNear(idx, t.geo_city, t.geo_uf) })).filter((x) => x.n && x.t.slug)
    .sort((a, b) => a.n!.km - b.n!.km).slice(0, 8)
    .map(({ t, n }) => ({ titulo: String(t.title), url: `${SITE}/base-conhecimento/E/${t.slug}`, cidade: n!.nome, uf: n!.uf, km: n!.km }));

  const nearLeads = leads.filter((l) => l.id !== i.leadId).map((l) => ({ l, n: lookupNear(idx, l.cidade, l.uf) })).filter((x) => x.n);
  const profNear = profs.filter((p) => p.id !== i.leadId).map((p) => ({ p, n: lookupNear(idx, p.prof_city, p.prof_state?.length === 2 ? p.prof_state : p.uf) ?? lookupNear(idx, p.cidade, p.uf) })).filter((x) => x.n);
  const ids = [...new Set([...nearLeads.map((x) => String(x.l.id)), ...profNear.map((x) => String(x.p.id))])];
  const won = (await Promise.all(chunks(ids, 100).map((c) => rows(sb.from("deals").select("id, lead_id, items_text, closed_at").eq("status", "ganha").in("lead_id", c).limit(1000), "won_deals")))).flat();
  const wonIds = [...new Set(won.map((d) => String(d.lead_id)))];
  const items = (await Promise.all(chunks(wonIds, 100).map((c) => rows(sb.from("deal_items").select("lead_id, deal_id, nome_produto, product_name").in("lead_id", c).limit(1000), "won_items")))).flat();
  const wonDealIds = new Set(won.map((d) => String(d.id)));
  const bought = new Map<string, Set<string>>();
  const push = (lead: unknown, name: unknown) => { const n = cut(String(name ?? "").trim().replace(/^\d{5,}\s*·\s*/, "").replace(/\s*·\s*x\d+\s*$/i, ""), 70); if (!n) return; const s = bought.get(String(lead)) ?? new Set<string>(); s.add(n); bought.set(String(lead), s); };
  for (const it of items) if (wonDealIds.has(String(it.deal_id))) push(it.lead_id, it.nome_produto ?? it.product_name);
  for (const d of won) for (const part of String(d.items_text ?? "").split("|")) push(d.lead_id, part);
  const boughtText = (id: unknown) => [...(bought.get(String(id)) ?? [])];

  const clientes = nearLeads.filter((x) => wonIds.includes(String(x.l.id)) && String(x.l.nome ?? "").trim())
    .map(({ l, n }) => { const b = boughtText(l.id); return { nome: cut(l.nome, 80), cidade: n!.nome, uf: n!.uf, km: n!.km, especialidade: plain(l.especialidade), comprou: b.slice(0, 4).join("; "), mesmo_produto: sameProduct(tokens, b.join(" ")) }; })
    .sort((a, b) => Number(b.mesmo_produto) - Number(a.mesmo_produto) || a.km - b.km || Number(!!b.comprou) - Number(!!a.comprou)).slice(0, 15);

  const area = fold(L.area_atuacao);
  const profissionais = profNear.map(({ p, n }) => ({
    nome: String(p.prof_display_name), cidade: n!.nome, uf: n!.uf, km: n!.km, especialidade: plain(p.especialidade), area_atuacao: plain(p.area_atuacao),
    instagram: socialUrl(p.instagram, "https://www.instagram.com/"), site: httpUrl(p.prof_site), youtube: socialUrl(p.prof_youtube, "https://www.youtube.com/@"), tiktok: socialUrl(p.prof_tiktok, "https://www.tiktok.com/@"),
    linkedin: socialUrl(p.pessoa_linkedin, "https://www.linkedin.com/in/"), facebook: socialUrl(p.pessoa_facebook, "https://www.facebook.com/"), whatsapp: waDigits(p.prof_wa_number),
    mesma_area: !!area && fold(p.area_atuacao) === area,
    mesma_solucao: sameProduct(tokens, [p.produto_interesse, p.produto_interesse_auto, p.impressora_modelo, Array.isArray(p.lojaintegrada_produtos_comprados) ? p.lojaintegrada_produtos_comprados.join(" ") : p.lojaintegrada_produtos_comprados, ...boughtText(p.id)].join(" ")),
  })).sort((a, b) => Number(b.mesma_solucao) + Number(b.mesma_area) - Number(a.mesma_solucao) - Number(a.mesma_area) || a.km - b.km).slice(0, 10);

  return { base: { cidade: loc.city.nome, uf: loc.city.uf, raio_km: RADIUS_KM, fonte: loc.fonte }, depoimentos, profissionais, clientes, materiais };
}
