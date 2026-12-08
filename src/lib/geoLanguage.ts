/** Idioma automático pelo país do visitante. Regra única usada pela Base de Conhecimento e pelas landing pages. */
export type SiteLanguage = "pt" | "en" | "es";

const PT_COUNTRIES = new Set(["BR", "PT", "AO", "MZ", "CV", "GW", "ST", "TL"]);
const ES_COUNTRIES = new Set([
  "ES", "MX", "AR", "CO", "CL", "PE", "VE", "EC", "BO", "PY", "UY", "CR", "PA", "DO", "GT", "HN", "SV", "NI", "CU", "PR", "GQ",
]);

/** País → idioma; `null` quando o país não foi identificado. */
export function languageForCountry(country?: string | null): SiteLanguage | null {
  const code = String(country ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === "XX") return null;
  if (PT_COUNTRIES.has(code)) return "pt";
  if (ES_COUNTRIES.has(code)) return "es";
  return "en";
}

export function languageFromBrowser(browserLanguage?: string | null): SiteLanguage {
  const lang = String(browserLanguage ?? "").toLowerCase();
  if (lang.startsWith("es")) return "es";
  if (lang.startsWith("en")) return "en";
  return "pt";
}

/** País vence; sem país identificado vale o idioma do navegador e, por fim, português. */
export function resolveAutoLanguage(country?: string | null, browserLanguage?: string | null): SiteLanguage {
  return languageForCountry(country) ?? languageFromBrowser(browserLanguage);
}

const KB_PREFIX: Record<SiteLanguage, string> = {
  pt: "/base-conhecimento",
  en: "/en/knowledge-base",
  es: "/es/base-conocimiento",
};
const HOME: Record<SiteLanguage, string> = { pt: "/", en: "/en/institutional", es: "/es/institucional" };

/** Endereço equivalente de uma página em português da Base de Conhecimento no idioma pedido; `null` se não houver. */
export function kbPathForLanguage(pathname: string, lang: SiteLanguage): string | null {
  if (lang === "pt") return null;
  if (pathname === "/" || pathname === "") return HOME[lang];
  const prefix = KB_PREFIX.pt;
  if (pathname !== prefix && !pathname.startsWith(prefix + "/")) return null;
  const suffix = pathname.slice(prefix.length);
  if (suffix.startsWith("/calculadora-roi")) return null;
  return KB_PREFIX[lang] + suffix;
}

const BOT_UA = /bot\b|crawl|spider|slurp|facebookexternalhit|whatsapp|telegram|embedly|preview|lighthouse|pagespeed|gptbot|chatgpt|oai-searchbot|perplexity|claude|anthropic|bytespider|cohere|google-extended|amazonbot|diffbot|headlesschrome\/.*prerender/i;

/** Buscadores e pré-visualizações de link nunca são redirecionados nem recebem idioma automático. */
export function isBotUserAgent(userAgent?: string | null): boolean {
  return BOT_UA.test(String(userAgent ?? ""));
}

const GEO_KEY = "sd_geo_country";
const GEO_HOST = /^(?:www\.)?smartdent\.com\.br$|\.vercel\.app$/i;

export function cachedVisitorCountry(): string | null | undefined {
  try {
    const v = sessionStorage.getItem(GEO_KEY);
    if (v === null) return undefined;
    return /^[A-Z]{2}$/.test(v) ? v : null;
  } catch { return undefined; }
}

/** Código do país da visita (ex.: BR). O IP nunca chega ao navegador nem é gravado. */
export async function resolveVisitorCountry(): Promise<string | null> {
  const cached = cachedVisitorCountry();
  if (cached !== undefined) return cached;
  let country: string | null = null;
  if (GEO_HOST.test(window.location.hostname)) {
    try {
      const ctl = new AbortController();
      const timer = window.setTimeout(() => ctl.abort(), 2500);
      let res: Response;
      try { res = await fetch("/api/geo", { cache: "no-store", signal: ctl.signal }); }
      finally { window.clearTimeout(timer); }
      if (res.ok && (res.headers.get("content-type") || "").includes("json")) {
        const code = String((await res.json())?.country ?? "").toUpperCase();
        if (/^[A-Z]{2}$/.test(code)) country = code;
      }
    } catch { /* sem país: vale o idioma do navegador */ }
  }
  try { sessionStorage.setItem(GEO_KEY, country ?? ""); } catch { /* noop */ }
  return country;
}
