export const formatBRL = (v: number | null | undefined) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(v ?? 0));

export const formatDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—";

export const formatDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

/** Complete elapsed days since the original creation timestamp, never the last update. */
export function daysSinceCreation(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  const created = new Date(iso).getTime();
  return Number.isFinite(created) ? Math.max(0, Math.floor((now - created) / 86_400_000)) : null;
}

export function initials(name: string | null | undefined): string {
  const parts = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Telefone só com dígitos, com DDI 55 quando for número brasileiro sem DDI. */
export function phoneDigits(phone: string | null | undefined): string | null {
  const d = String(phone ?? "").replace(/\D+/g, "");
  if (d.length < 10) return null;
  return d.length <= 11 ? `55${d}` : d;
}

/** Valor de <input type="datetime-local"> (horário do aparelho) → ISO. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function isOverdue(iso: string | null | undefined): boolean {
  return !!iso && new Date(iso).getTime() < Date.now();
}

/** CPF (11) ou CNPJ (14) com pontuação; outros tamanhos voltam como vieram. */
export function formatDocument(doc: string | null | undefined): string {
  const d = String(doc ?? "").replace(/\D+/g, "");
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return String(doc ?? "");
}

/** Data sem horário ("AAAA-MM-DD") → "DD/MM/AAAA", sem mudar de dia por fuso. */
export const formatDay = (day: string | null | undefined) => (day ? String(day).slice(0, 10).split("-").reverse().join("/") : "—");

/** Preço unitário depois do desconto da linha (0 a 100 %), em centavos inteiros. */
export function discountedPrice(tablePrice: number, discountPct: number): number {
  const pct = Math.min(100, Math.max(0, Number(discountPct) || 0));
  return Math.round((Number(tablePrice) || 0) * (100 - pct)) / 100;
}

/** Desconto do item salvo; não inclui o desconto adicional da forma de pagamento. */
export function itemDiscountPct(listPrice: number, unitPrice: number): number {
  if (!Number.isFinite(listPrice) || listPrice <= 0 || !Number.isFinite(unitPrice)) return 0;
  return Math.round(Math.min(100, Math.max(0, (listPrice - unitPrice) / listPrice * 100)) * 100) / 100;
}

export const formatItemDiscount = (listPrice: number, unitPrice: number) =>
  `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(itemDiscountPct(listPrice, unitPrice))}%`;

/** Variação em % contra o período anterior; sem base (anterior zerado) devolve null. */
export function deltaPct(current: number, previous: number): number | null {
  const prev = Number(previous) || 0;
  if (prev <= 0) return null;
  return Math.round(((Number(current) || 0) - prev) / prev * 1000) / 10;
}

/** Taxa de conversão = ganhos ÷ encerrados (ganhos + perdidos), em %; sem encerrados é 0. */
export function conversionRate(won: number, lost: number): number {
  const closed = (Number(won) || 0) + (Number(lost) || 0);
  return closed > 0 ? Math.round((Number(won) || 0) / closed * 1000) / 10 : 0;
}
