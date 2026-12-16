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

export type PriceProduct = { name: string; price?: unknown; category?: unknown; product_category?: unknown; product_subcategory?: unknown };
export type PriceVariation = { presentation_qty?: unknown; unidade?: unknown; color?: unknown; sku?: unknown; price_brl?: unknown };
export type TableOffer = { name: string; quantity?: unknown; market_unit_price?: unknown; promotional_unit_price?: unknown };
export type BottleYield = { grams: number; application: string; count: number };
/** Only a verified, product-eligible coupon may be passed by the caller. */
export type SdrCoupon = { code: string; discount_type: "percentage" | "fixed"; discount_value: number; valid_from: string | null; valid_until: string | null; verified: boolean; eligible: boolean };
export type SdrCouponResource = { code: string; valid_until: string | null; discount_type?: "percentage" | "fixed"; discount_value?: number; valid_from?: string | null; verified?: boolean; scope?: "insumos" };

/** Eligibility comes from the catalog, not customer text or the model. Unknown families are denied. */
export function sdrProductCoupon(p: PriceProduct, coupons: SdrCouponResource[]): SdrCoupon | null {
  const cat = String(p.category ?? "").toLowerCase();
  const family = String(p.product_category ?? "");
  const sub = String(p.product_subcategory ?? "");
  const insumo = ["resin", "resinas", "consumables"].includes(cat)
    || (/^\s*3\./.test(family) && /^\s*3\.[12]\b/.test(sub))
    || (/^\s*4\./.test(family) && /^\s*4\.2\b/.test(sub))
    || (/^\s*5\./.test(family) && /^\s*5\.[12]\b/.test(sub))
    || (/^\s*6\.\s*DENT/i.test(family) && /^\s*6\.[23]\b/.test(sub))
    || (/^\s*7\./.test(family) && /^\s*7\.2\b/.test(sub));
  if (!insumo) return null;
  const c = coupons.find((c) => c.verified === true && c.scope === "insumos" && c.discount_type && Number.isFinite(c.discount_value) && c.code.trim());
  return c ? { ...c, discount_type: c.discount_type!, discount_value: c.discount_value!, valid_from: c.valid_from ?? null, verified: true, eligible: true } : null;
}

export function sdrCouponOffer(fullPrice: number, coupon: SdrCoupon | null, now = Date.now()): { price: number; text: string } | null {
  if (!coupon?.verified || !coupon.eligible || !coupon.code.trim() || !Number.isFinite(fullPrice) || fullPrice <= 0) return null;
  const start = coupon.valid_from ? Date.parse(`${coupon.valid_from}T00:00:00-03:00`) : -Infinity;
  const end = coupon.valid_until ? Date.parse(`${coupon.valid_until}T23:59:59.999-03:00`) : Infinity;
  if (Number.isNaN(start) || Number.isNaN(end) || now < start || now > end) return null;
  const discount = coupon.discount_value;
  if (!Number.isFinite(discount) || discount <= 0 || (coupon.discount_type === "percentage" ? discount >= 100 : discount >= fullPrice)) return null;
  const full = Math.round(fullPrice * 100);
  const reduction = Math.round(coupon.discount_type === "percentage" ? full * discount / 100 : discount * 100);
  if (reduction <= 0 || reduction >= full) return null;
  const price = (full - reduction) / 100;
  return { price, text: [
    `De ${brl(full / 100)}`, `Por ${brl(price)}`, `Economize ${brl(reduction / 100)}`,
    "", "🌐 https://loja.smartdent.com.br/", `🎟️ Utilizando o cupom: ${coupon.code.trim()}`,
    ...(coupon.valid_until ? [`📅 Cupom válido até: ${ddmm(coupon.valid_until)}`] : []),
  ].join("\n") };
}

const grams = (value: unknown, unit: unknown = "g") => {
  const text = `${String(value ?? "").trim()} ${String(unit ?? "g").trim()}`.trim();
  const m = text.match(/^(\d+(?:[.,]\d+)?)\s*(kg|g|gr|grs|gramas?)$/i);
  return m ? Number(m[1].replace(",", ".")) * (m[2].toLowerCase() === "kg" ? 1000 : 1) : 0;
};

/** Only consumes the controlled catalog yield lines, never numbers from chat or RAG prose. */
export function sdrBottleYields(knowledge: string[]): BottleYield[] {
  return knowledge.flatMap((line) => {
    const m = line.match(/^Rendimento por frasco \(catálogo Smart Dent\): .+ — (.+) — (.+): aproximadamente (\d+) unidades por frasco\.$/);
    if (!m) return [];
    const weight = grams(m[1], "");
    const count = Number(m[3]);
    return weight > 0 && count > 0 ? [{ grams: weight, application: m[2], count }] : [];
  });
}

/** Linhas de preço do produto para o SDR: preço da Tabela vigente pelo SKU, senão o do catálogo; ofertas da tabela à parte. */
export function sdrPriceLines(p: PriceProduct, variations: PriceVariation[], table: any | null, bySku: Map<string, TablePrice>, offers: TableOffer[] = [], yields: BottleYield[] = [], coupon: SdrCoupon | null = null, now = Date.now()): string[] {
  const tableLabel = table ? `Tabela vigente "${String(table.name ?? "").trim()}"${ddmm(table.valid_until) ? `, válida até ${ddmm(table.valid_until)}` : ""}` : "";
  const out: string[] = [];
  const line = (label: string, unit: number, list: number, fromTable: boolean) =>
    `Preço atual (${fromTable ? tableLabel : "preço de tabela do catálogo"}): ${label} — ${brl(unit)}${list > unit + 0.009 ? ` (preço cheio ${brl(list)})` : ""}.`;
  const sellable = variations.filter((v) => !isFreeSample(p.product_category, p.product_subcategory, v.presentation_qty));
  if (!variations.length) {
    const base = Number(p.price) || 0;
    if (base > 0) {
      out.push(line(p.name, base, base, false));
      const offer = sdrCouponOffer(base, coupon, now);
      if (offer) out.push(`Oferta com cupom para ${p.name}:\n${offer.text}`);
    }
  }
  for (const v of sellable) {
    const size = [v.presentation_qty, v.unidade].filter((x) => x != null && String(x).trim()).join(" ");
    const label = [p.name, [size, v.color].filter(Boolean).join(" · ")].filter(Boolean).join(" — ");
    const base = Number(v.price_brl) || 0;
    const hit = v.sku ? bySku.get(String(v.sku).trim()) : undefined;
    const unit = hit ? hit.unit : base;
    if (unit > 0) {
      const full = hit ? Math.max(hit.list, base) : base;
      out.push(line(label, unit, full, !!hit));
      const couponOffer = sdrCouponOffer(full, coupon, now);
      if (couponOffer) out.push(`Oferta com cupom para ${label}:\n${couponOffer.text}`);
      const materialPrice = couponOffer?.price ?? unit;
      const weight = grams(v.presentation_qty, v.unidade);
      const matches = yields.filter((y) => weight > 0 && y.grams === weight);
      for (const y of matches) {
        // Conflicting counts for one application must not produce a fabricated estimate.
        if (matches.some((other) => other.application === y.application && other.count !== y.count)) continue;
        out.push(`Custo de material já calculado: ${label} — ${brl(materialPrice)} ÷ ${y.count} = aproximadamente ${brl(materialPrice / y.count)} por peça (${y.application})${couponOffer ? ` usando o cupom ${coupon!.code}` : ""}. Rendimento aproximado: ${y.count} peças por frasco. Somente resina; não inclui mão de obra, acabamento, outros materiais ou frete.`);
      }
    }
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
export async function loadSdrPrices(sb: any, productId: string, now = Date.now(), knowledge: string[] = [], coupons: SdrCouponResource[] = []): Promise<string[]> {
  const [{ data: p, error }, { data: vars, error: vErr }, current] = await Promise.all([
    sb.from("system_a_catalog").select("name, price, category, product_category, product_subcategory").eq("id", productId).maybeSingle(),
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
  return sdrPriceLines(p, (vars ?? []) as PriceVariation[], current.table, current.bySku, offers, sdrBottleYields(knowledge), sdrProductCoupon(p, coupons), now);
}
