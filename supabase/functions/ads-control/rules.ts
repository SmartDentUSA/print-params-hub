// Regras do controle de anúncios (pausar, ativar, mudar orçamento) enviadas à Zernio.
// Puro: monta o pedido e valida os valores; quem chama confere a permissão.

export const AD_PLATFORMS = [
  "facebook", "instagram", "tiktok", "linkedin", "pinterest", "google", "twitter",
  "openai", "reddit", "microsoft", "amazon", "tradedesk", "snapchat", "apple",
] as const;
export type AdPlatform = typeof AD_PLATFORMS[number];

export type AdControlInput =
  | { action: "campaign_status"; campaignId: string; platform: AdPlatform; status: "active" | "paused" }
  | { action: "ad_status"; adId: string; status: "active" | "paused" }
  | { action: "campaign_budget"; campaignId: string; platform: AdPlatform; amount: number; budgetType: "daily" | "lifetime" }
  | { action: "adset_budget"; adSetId: string; platform: AdPlatform; amount: number; budgetType: "daily" | "lifetime" };

export const MAX_BUDGET = 1_000_000;

/** Motivo para recusar o valor, ou null quando ele pode ser enviado. */
export function budgetProblem(amount: unknown): string | null {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return "Informe o valor do orçamento.";
  if (amount < 1) return "O orçamento precisa ser de pelo menos 1.";
  if (amount > MAX_BUDGET) return "Valor acima do limite aceito pelo sistema.";
  if (Math.round(amount * 100) !== amount * 100 && Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6) {
    return "Use no máximo duas casas decimais.";
  }
  return null;
}

const ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;
export function safeId(id: unknown): id is string {
  return typeof id === "string" && ID_RE.test(id);
}

export interface ZernioWrite { path: string; body: Record<string, unknown> }

/** Um único pedido por ação; nunca muda status e orçamento juntos. */
export function buildZernioWrite(input: AdControlInput): ZernioWrite {
  switch (input.action) {
    case "campaign_status":
      return {
        path: `/ads/campaigns/${encodeURIComponent(input.campaignId)}/status`,
        body: { status: input.status, platform: input.platform },
      };
    case "ad_status":
      return { path: `/ads/${encodeURIComponent(input.adId)}/status`, body: { status: input.status } };
    case "campaign_budget":
      return {
        path: `/ads/campaigns/${encodeURIComponent(input.campaignId)}`,
        body: { platform: input.platform, budget: { amount: input.amount, type: input.budgetType } },
      };
    case "adset_budget":
      return {
        path: `/ads/ad-sets/${encodeURIComponent(input.adSetId)}`,
        body: { platform: input.platform, budget: { amount: input.amount, type: input.budgetType } },
      };
  }
}

/** Traduz a recusa da Zernio/plataforma para uma frase que a equipe entende. */
export function refusalMessage(action: AdControlInput["action"], status: number, payload: unknown): string {
  const p = (payload ?? {}) as { error?: unknown; code?: unknown; details?: { hint?: unknown } };
  const code = typeof p.code === "string" ? p.code : "";
  if (status === 401 || code === "reconnect_required") {
    return "A conexão da conta de anúncios expirou. Reconecte a conta na Zernio e tente de novo.";
  }
  if (code === "ad_account_unusable") return "A conta de anúncios está bloqueada para alterações na plataforma.";
  if (status === 409 && action === "campaign_budget") {
    return "O orçamento desta campanha é definido nos conjuntos de anúncios, não na campanha.";
  }
  if (status === 409 && action === "adset_budget") {
    return "O orçamento deste anúncio é definido na campanha. Altere pela linha da campanha.";
  }
  if (status === 501) return "Esta plataforma não permite essa alteração por aqui.";
  const detail = typeof p.details?.hint === "string" ? p.details.hint : typeof p.error === "string" ? p.error : "";
  return detail ? `A plataforma recusou a alteração: ${detail}` : "A plataforma recusou a alteração.";
}
