/**
 * Rastreabilidade dos eventos: canais de divulgação, endereço curto de cada link/QR Code
 * e parâmetros de campanha que acompanham o visitante até o cadastro.
 * A lista de canais é a mesma de supabase/functions/_shared/event-tracking.ts e da regra do banco.
 */
export const TRACKING_CHANNELS = [
  { key: "grupos_whatsapp", label: "Grupos de WhatsApp", hint: "Nome do grupo" },
  { key: "whatsapp_individual", label: "WhatsApp individual", hint: "Quem envia" },
  { key: "instagram", label: "Instagram", hint: "Post, stories, bio…" },
  { key: "facebook", label: "Facebook", hint: "Post ou página" },
  { key: "linkedin", label: "LinkedIn", hint: "Post ou perfil" },
  { key: "email", label: "E-mail marketing", hint: "Nome do envio" },
  { key: "site", label: "Site institucional", hint: "Página ou banner" },
  { key: "ecommerce", label: "E-commerce", hint: "Banner ou página da loja" },
  { key: "midia_paga", label: "Mídia paga", hint: "Anúncio ou conjunto" },
  { key: "palestrante", label: "Palestrantes", hint: "Nome do palestrante" },
  { key: "kol", label: "KOLs", hint: "Nome do KOL" },
  { key: "distribuidor", label: "Distribuidores", hint: "Nome do distribuidor" },
  { key: "vendedor", label: "Vendedores", hint: "Nome do vendedor" },
  { key: "impresso", label: "Materiais impressos", hint: "Folder, banner, crachá…" },
  { key: "bancada", label: "Bancadas do estande", hint: "Bancada 1, 2…" },
  { key: "testeira_led", label: "Testeira LED", hint: "Tela ou posição" },
  { key: "outro", label: "Outro canal", hint: "Nome do canal (obrigatório)" },
] as const;
export type TrackingChannelKey = (typeof TRACKING_CHANNELS)[number]["key"];

const LABELS: Record<string, string> = Object.fromEntries(TRACKING_CHANNELS.map((c) => [c.key, c.label]));
export function trackingChannelLabel(key: string | null | undefined): string {
  if (!key || key === "sem_link") return "Sem link rastreável";
  return LABELS[key] ?? key;
}

/** Endereço curto oficial de um link ou QR Code rastreável. */
export function trackedShortUrl(code: string): string {
  return `https://s.smartdent.com.br/${code}`;
}

export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
export type EventTracking = Partial<Record<(typeof UTM_KEYS)[number] | "tracked_link_code", string>>;

const STORE_KEY = "sd_event_tracking";
const clean = (v: string | null) => (v ?? "").replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 200);
const cleanCode = (v: string | null) => { const s = (v ?? "").trim().toLowerCase(); return /^[a-z0-9]{8}$/.test(s) ? s : ""; };

/** Parâmetros presentes no endereço (os cinco UTMs e o código do link em `tl`). */
export function trackingFromSearch(search: string): EventTracking {
  const q = new URLSearchParams(search);
  const out: EventTracking = {};
  for (const k of UTM_KEYS) { const v = clean(q.get(k)); if (v) out[k] = v; }
  const code = cleanCode(q.get("tl"));
  if (code) out.tracked_link_code = code;
  return out;
}

type Store = Pick<Storage, "getItem" | "setItem">;

/**
 * Parâmetros que seguem com o cadastro. O endereço atual sempre vence; quem chegou por um
 * link/QR rastreável e navegou (página → formulário → conversa) mantém os dados daquele link
 * durante a sessão. Sem link rastreável, nada é reaproveitado de páginas anteriores.
 */
export function resolveEventTracking(search: string, store?: Store | null): EventTracking {
  const fromUrl = trackingFromSearch(search);
  if (fromUrl.tracked_link_code) {
    try { store?.setItem(STORE_KEY, JSON.stringify(fromUrl)); } catch { /* sem sessão */ }
    return fromUrl;
  }
  let stored: EventTracking = {};
  try {
    const raw = store?.getItem(STORE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === "object" && cleanCode(parsed.tracked_link_code ?? null)) {
      stored.tracked_link_code = cleanCode(parsed.tracked_link_code);
      for (const k of UTM_KEYS) { const v = clean(typeof parsed[k] === "string" ? parsed[k] : null); if (v) stored[k] = v; }
    }
  } catch { stored = {}; }
  return { ...stored, ...fromUrl };
}

/** Parâmetros da página atual no navegador (guarda o link rastreável na sessão). */
export function currentEventTracking(): EventTracking {
  try { return resolveEventTracking(window.location.search, window.sessionStorage); } catch { return {}; }
}

const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
export const formatBRL = (v: number | null | undefined) => brl.format(Number(v ?? 0));
