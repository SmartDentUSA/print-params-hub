/** Textos traduzíveis do conteúdo estruturado de uma landing page (apresentação apenas). */
export type LandingString = { path: string; text: string };

const SKIP_KEYS = new Set([
  "url", "logoUrl", "theme", "icon", "anchor", "type", "brandName", "author",
  "sectionsEnabled", "sectionsOrder",
]);
const PRICE_ONLY = /^\s*(?:R\$|US\$|U\$|\$|€)?\s*[\d.,]+\s*%?\s*$/;

function translatable(value: string): boolean {
  const v = value.trim();
  if (!v || v.length > 4000) return false;
  if (/^(?:https?:)?\/\//i.test(v) || /^(?:#|\/|data:|mailto:|tel:)/i.test(v)) return false;
  if (PRICE_ONLY.test(v)) return false;
  return /\p{L}{2,}/u.test(v);
}

/** Lista caminho → texto de todas as frases visíveis; ignora endereços, marcas, nomes de pessoas, ícones e preços puros. */
export function extractLandingStrings(content: unknown): LandingString[] {
  const out: LandingString[] = [];
  const walk = (node: unknown, path: string) => {
    if (typeof node === "string") {
      if (translatable(node)) out.push({ path, text: node });
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, i) => walk(item, path ? `${path}.${i}` : String(i)));
      return;
    }
    if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (SKIP_KEYS.has(key) || /url$/i.test(key) || key.includes(".")) continue;
        walk(value, path ? `${path}.${key}` : key);
      }
    }
  };
  walk(content, "");
  return out;
}

export type LandingI18nEntry = { src: string; text: string };
export type LandingI18nLang = { strings: Record<string, LandingI18nEntry>; updated_at?: string };

/** Separa o que já está traduzido (inclusive correções manuais) do que precisa de tradução. */
export function planLandingTranslation(
  strings: LandingString[],
  previous: Record<string, LandingI18nEntry> | undefined,
  force = false,
): { kept: Record<string, LandingI18nEntry>; pending: LandingString[] } {
  const kept: Record<string, LandingI18nEntry> = {};
  const pending: LandingString[] = [];
  for (const s of strings) {
    const prev = previous?.[s.path];
    if (!force && prev && prev.src === s.text && typeof prev.text === "string" && prev.text.trim()) kept[s.path] = prev;
    else pending.push(s);
  }
  return { kept, pending };
}

/** Removes numeric values (including prices) before copy reaches AI; restores them verbatim afterward. */
export function protectLandingValues(text: string): { text: string; restore: (translated: string) => string | null } {
  const values: string[] = [];
  const masked = text.replace(/(?:R\$|US\$|U\$|\$|€)\s*\d[\d.,]*|\d[\d.,]*(?:\s*%)?/g, (value) => {
    values.push(value);
    return `__VALUE_${values.length - 1}__`;
  });
  return {
    text: masked,
    restore: (translated) => {
      if (values.some((_, i) => translated.split(`__VALUE_${i}__`).length !== 2)) return null;
      return translated.replace(/__VALUE_(\d+)__/g, (_, i) => values[Number(i)] ?? "");
    },
  };
}
