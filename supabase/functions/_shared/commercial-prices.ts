// Preços comerciais de hoje: "Tabela vigente" (mesma regra da Agenda, das propostas do CRM e do SDR) com a
// lista de preços que ela anexa; sem tabela vigente, vale o preço do cadastro do catálogo. Somente leitura.
// deno-lint-ignore-file no-explicit-any
import { pickCommercialTables } from "./commercial-price-table.ts";

export type TablePrice = { unit: number; list: number };
export type CurrentTablePrices = { rows: any[]; table: any | null; bySku: Map<string, TablePrice> };

/** Tabela vigente e o preço por SKU da lista anexada (própria da promoção ou de um distribuidor, padrão Loja Oficial). */
export async function loadCurrentTablePrices(sb: any, now = Date.now()): Promise<CurrentTablePrices> {
  const { data: rows } = await sb.from("promotional_tables")
    .select("id, name, status, commercial_active, valid_from, valid_until, updated_at, price_table_mode, price_table_distributor_id")
    .eq("commercial_active", true).eq("status", "active");
  const t = (pickCommercialTables((rows ?? []) as any[], now).current?.row ?? null) as any;
  const bySku = new Map<string, TablePrice>();
  if (t) {
    const own = t.price_table_mode === "exclusive" || t.price_table_mode === "clone";
    let list: any = null;
    if (own) {
      list = (await sb.from("dealer_price_lists").select("id").eq("promotional_table_id", t.id).maybeSingle()).data;
    } else {
      let distId: string | null = t.price_table_distributor_id ?? null;
      if (!distId) distId = (await sb.from("distributors").select("id").ilike("nome_fantasia", "%Loja Oficial%").limit(1).maybeSingle()).data?.id ?? null;
      if (distId) {
        list = (await sb.from("dealer_price_lists").select("id").eq("distributor_id", distId).is("promotional_table_id", null)
          .order("version", { ascending: false }).limit(1).maybeSingle()).data;
      }
    }
    if (list) {
      const { data: items } = await sb.from("dealer_price_items").select("sku, price_base, price_dealer, is_active").eq("price_list_id", list.id).limit(2000);
      for (const i of items ?? []) {
        const base = Number(i.price_base) || 0;
        const unit = own ? (Number(i.price_dealer) || base) : base;
        if (i.sku && i.is_active !== false && unit > 0) bySku.set(String(i.sku).trim(), { unit, list: Math.max(base, unit) });
      }
    }
  }
  return { rows: (rows ?? []) as any[], table: t, bySku };
}

/** Amostra grátis (100 g das resinas 3.1) nunca é vendida: mesma regra das propostas. */
export const isFreeSample = (cat: unknown, sub: unknown, qty: unknown) =>
  /^\s*3\./.test(String(cat ?? "")) && /^\s*3\.1\b/.test(String(sub ?? "")) && Number(String(qty ?? "").replace(",", ".").replace(/[^\d.]/g, "")) === 100;

const brl = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n);
const ddmm = (iso: unknown) => { const m = String(iso ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };

export type PriceProduct = { name: string; price?: unknown; product_category?: unknown; product_subcategory?: unknown };
export type PriceVariation = { presentation_qty?: unknown; unidade?: unknown; color?: unknown; sku?: unknown; price_brl?: unknown };
export type TableOffer = { name: string; quantity?: unknown; market_unit_price?: unknown; promotional_unit_price?: unknown };

/** Linhas de preço do produto para o SDR: preço da Tabela vigente pelo SKU, senão o do catálogo; ofertas da tabela à parte. */
export function sdrPriceLines(p: PriceProduct, variations: PriceVariation[], table: any | null, bySku: Map<string, TablePrice>, offers: TableOffer[] = []): string[] {
  const tableLabel = table ? `Tabela vigente "${String(table.name ?? "").trim()}"${ddmm(table.valid_until) ? `, válida até ${ddmm(table.valid_until)}` : ""}` : "";
  const out: string[] = [];
  const line = (label: string, unit: number, list: number, fromTable: boolean) =>
    `Preço atual (${fromTable ? tableLabel : "preço de tabela do catálogo"}): ${label} — ${brl(unit)}${list > unit + 0.009 ? ` (preço cheio ${brl(list)})` : ""}.`;
  const sellable = variations.filter((v) => !isFreeSample(p.product_category, p.product_subcategory, v.presentation_qty));
  if (!variations.length) {
    const base = Number(p.price) || 0;
    if (base > 0) out.push(line(p.name, base, base, false));
  }
  for (const v of sellable) {
    const size = [v.presentation_qty, v.unidade].filter((x) => x != null && String(x).trim()).join(" ");
    const label = [p.name, [size, v.color].filter(Boolean).join(" · ")].filter(Boolean).join(" — ");
    const base = Number(v.price_brl) || 0;
    const hit = v.sku ? bySku.get(String(v.sku).trim()) : undefined;
    const unit = hit ? hit.unit : base;
    if (unit > 0) out.push(line(label, unit, hit ? Math.max(hit.list, base) : base, !!hit));
  }
  for (const o of offers) {
    const unit = Number(o.promotional_unit_price) || 0;
    if (!table || unit <= 0) continue;
    const qty = Number(o.quantity) || 1;
    const market = Number(o.market_unit_price) || 0;
    out.push(`Oferta da ${tableLabel}: ${String(o.name).trim()}${qty > 1 ? ` (${qty} unidades)` : ""} — ${brl(unit)} por unidade${market > unit + 0.009 ? ` (preço cheio ${brl(market)})` : ""}.`);
  }
  return [...new Set(out)];
}

/** Preços de hoje do produto em conversa, para o SDR. */
export async function loadSdrPrices(sb: any, productId: string, now = Date.now()): Promise<string[]> {
  const [{ data: p, error }, { data: vars, error: vErr }, current] = await Promise.all([
    sb.from("system_a_catalog").select("name, price, product_category, product_subcategory").eq("id", productId).maybeSingle(),
    sb.from("catalog_product_variations").select("presentation_qty, unidade, color, sku, price_brl, sort_order").eq("catalog_product_id", productId).order("sort_order").limit(100),
    loadCurrentTablePrices(sb, now),
  ]);
  if (error) throw new Error(error.message);
  if (vErr) throw new Error(vErr.message);
  if (!p?.name) return [];
  let offers: TableOffer[] = [];
  if (current.table) {
    const { data: secs } = await sb.from("promotional_table_sections").select("id").eq("promotional_table_id", current.table.id);
    const ids = (secs ?? []).map((s: any) => s.id);
    if (ids.length) offers = ((await sb.from("promotional_table_items").select("name, quantity, market_unit_price, promotional_unit_price, catalog_product_id")
      .in("section_id", ids).eq("catalog_product_id", productId).limit(50)).data ?? []) as TableOffer[];
  }
  return sdrPriceLines(p, (vars ?? []) as PriceVariation[], current.table, current.bySku, offers);
}
