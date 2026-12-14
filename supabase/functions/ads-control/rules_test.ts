import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { budgetProblem, buildZernioWrite, refusalMessage, safeId } from "./rules.ts";

Deno.test("pausar campanha escreve só a chave da campanha", () => {
  assertEquals(
    buildZernioWrite({ action: "campaign_status", campaignId: "120243831378910470", platform: "facebook", status: "paused" }),
    { path: "/ads/campaigns/120243831378910470/status", body: { status: "paused", platform: "facebook" } },
  );
});

Deno.test("ativar anúncio escreve só a chave do anúncio", () => {
  assertEquals(
    buildZernioWrite({ action: "ad_status", adId: "6b180b5d037d9606c0da4109", status: "active" }),
    { path: "/ads/6b180b5d037d9606c0da4109/status", body: { status: "active" } },
  );
});

Deno.test("mudar orçamento preserva o tipo (diário ou total) e não mexe no status", () => {
  assertEquals(
    buildZernioWrite({ action: "campaign_budget", campaignId: "1", platform: "google", amount: 80, budgetType: "daily" }),
    { path: "/ads/campaigns/1", body: { platform: "google", budget: { amount: 80, type: "daily" } } },
  );
  assertEquals(
    buildZernioWrite({ action: "adset_budget", adSetId: "9", platform: "facebook", amount: 864.5, budgetType: "lifetime" }),
    { path: "/ads/ad-sets/9", body: { platform: "facebook", budget: { amount: 864.5, type: "lifetime" } } },
  );
});

Deno.test("orçamento inválido é recusado antes de chegar à plataforma", () => {
  assertEquals(budgetProblem(50), null);
  assertEquals(budgetProblem(49.9), null);
  assertEquals(budgetProblem(0), "O orçamento precisa ser de pelo menos 1.");
  assertEquals(budgetProblem(-10), "O orçamento precisa ser de pelo menos 1.");
  assertEquals(budgetProblem(Number.NaN), "Informe o valor do orçamento.");
  assertEquals(budgetProblem("50"), "Informe o valor do orçamento.");
  assertEquals(budgetProblem(2_000_000), "Valor acima do limite aceito pelo sistema.");
  assertEquals(budgetProblem(10.123), "Use no máximo duas casas decimais.");
});

Deno.test("identificador não pode carregar outro caminho", () => {
  assertEquals(safeId("120243831378910470"), true);
  assertEquals(safeId("../accounts"), false);
  assertEquals(safeId("1/status?x=1"), false);
  assertEquals(safeId(""), false);
});

Deno.test("recusas viram mensagens claras", () => {
  assertEquals(
    refusalMessage("campaign_budget", 409, { code: "invalid_field_value" }),
    "O orçamento desta campanha é definido nos conjuntos de anúncios, não na campanha.",
  );
  assertEquals(
    refusalMessage("ad_status", 401, { code: "reconnect_required" }),
    "A conexão da conta de anúncios expirou. Reconecte a conta na Zernio e tente de novo.",
  );
  assertEquals(refusalMessage("ad_status", 400, { error: "Ad was deleted" }), "A plataforma recusou a alteração: Ad was deleted");
});
