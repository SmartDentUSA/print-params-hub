// Rastreabilidade dos eventos: regras puras compartilhadas pelo encurtador, pelo
// cadastro de leads e pelo painel de links (sem acesso a rede ou banco).

/** Canais de divulgação aceitos (mesma lista de src/lib/eventTracking.ts e da regra do banco). */
export const TRACKING_CHANNELS = [
  "grupos_whatsapp", "whatsapp_individual", "instagram", "facebook", "linkedin", "email", "site", "ecommerce",
  "midia_paga", "palestrante", "kol", "distribuidor", "vendedor", "impresso", "bancada", "testeira_led", "outro",
] as const;
export type TrackingChannel = (typeof TRACKING_CHANNELS)[number];

export const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
export type UtmKey = (typeof UTM_KEYS)[number];

/** Código de link ou QR Code rastreável: sempre 8 caracteres (os links curtos de formulário usam menos). */
export function normalizeTrackedCode(v: unknown): string | null {
  const s = String(v ?? "").trim().toLowerCase();
  return /^[a-z0-9]{8}$/.test(s) ? s : null;
}

/** Valor de UTM seguro para gravar: texto simples, sem caracteres de controle, até 200 caracteres. */
export function cleanUtm(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  // deno-lint-ignore no-control-regex
  const s = String(v).replace(/[\u0000-\u001f\u007f<>]/g, "").trim().slice(0, 200);
  return s || null;
}

export type TrackedLinkTarget = {
  code: string; target: string; form_slug: string;
  utm_source: string | null; utm_medium: string | null; utm_campaign: string | null; utm_content: string | null; utm_term: string | null;
};

/** Endereço aberto pelo link/QR: formulário ou página do formulário, com os cinco UTMs e o código do link. */
export function trackedLinkPath(link: TrackedLinkTarget): string {
  const base = link.target === "landing_page" ? `/lp/${link.form_slug}` : `/f/${link.form_slug}`;
  const q = new URLSearchParams();
  for (const k of UTM_KEYS) { const v = cleanUtm(link[k]); if (v) q.set(k, v); }
  q.set("tl", link.code);
  return `${base}?${q.toString()}`;
}

/** Parâmetros de rastreio que chegam com o cadastro (todos opcionais). */
export function trackingFromPayload(payload: Record<string, unknown>) {
  return {
    utm_source: cleanUtm(payload.utm_source), utm_medium: cleanUtm(payload.utm_medium), utm_campaign: cleanUtm(payload.utm_campaign),
    utm_content: cleanUtm(payload.utm_content), utm_term: cleanUtm(payload.utm_term),
    link_code: normalizeTrackedCode(payload.tracked_link_code ?? payload.tl),
  };
}

/**
 * Chave única da interação: o mesmo envio (reenvio, clique duplo, reentrega) gera a mesma chave
 * e é registrado uma única vez.
 */
export function touchpointKey(p: { submissionId?: unknown; conversionKey?: string | null; leadId: string; formName?: string | null; nowMs?: number }): string {
  const sub = String(p.submissionId ?? "").trim();
  if (sub) return `sub:${sub}`.slice(0, 300);
  if (p.conversionKey) return `conv:${p.conversionKey}`.slice(0, 300);
  const bucket = Math.floor((p.nowMs ?? Date.now()) / 600000);
  return `lead:${p.leadId}:${String(p.formName ?? "").trim().toLowerCase()}:${bucket}`.slice(0, 300);
}
