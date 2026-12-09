import { discountedPrice } from "./format.ts";

export type TemplateItem = { key: string; name: string; product?: string | null; variation?: string | null; sku?: string | null; group?: string | null; quantity: number; discount_pct: number; list_price: number };
type CatalogProduct = { key: string; unit_price: number; list_price: number; price_source?: string | null };
export const TEMPLATE_SAVED_PRICE = "Template (preço salvo)";

/**
 * Itens de um template viram linhas de proposta: quantidade e desconto vêm do template; o preço é o do catálogo de hoje.
 * Só quando o item saiu do catálogo ou está sem preço vale o preço gravado no template.
 */
export function templateLines(items: TemplateItem[], products: CatalogProduct[]) {
  const byKey = new Map(products.map((p) => [p.key, p]));
  return items.map((it) => {
    const p = byKey.get(it.key);
    const current = p && p.unit_price > 0;
    const table = current ? p.unit_price : Number(it.list_price) || 0;
    return {
      key: it.key, source: current ? p.price_source ?? null : TEMPLATE_SAVED_PRICE, name: it.name, product: it.product ?? it.name, variation: it.variation ?? null,
      sku: it.sku ?? null, group: it.group ?? null, quantity: it.quantity, table_price: table, discount_pct: it.discount_pct,
      unit_price: discountedPrice(table, it.discount_pct), list_price: current ? Math.max(p.list_price, table) : table,
    };
  });
}

/** Validade da proposta = hoje + dias do template, como data local "AAAA-MM-DD". */
export function validUntilFromDays(days: number | null | undefined, today: Date = new Date()): string {
  if (!days) return "";
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
