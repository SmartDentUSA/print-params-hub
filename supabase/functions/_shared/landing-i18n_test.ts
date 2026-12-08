import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { extractLandingStrings, planLandingTranslation } from "./landing-i18n.ts";

Deno.test("extrai só frases visíveis: sem endereços, marca, autor, ícones e preços puros", () => {
  const strings = extractLandingStrings({
    brandName: "Smart Dent", logoUrl: "https://x/logo.png", theme: "purple",
    hero: { headline: "Ative seu exocad", pricePill: { label: "A partir de", value: "R$ 499,00" }, audio: { url: "https://x/a.mp3", label: "Ouvir" } },
    nav: { items: [{ label: "Como funciona", anchor: "#como-funciona" }] },
    testimonials: { items: [{ quote: "Excelente suporte", author: "Dra. Ana", instagram_url: "https://instagram.com/a" }] },
    benefits: { items: [{ icon: "shield", title: "Licença original", desc: "Emitida pela exocad GmbH." }] },
  });
  assertEquals(strings.map((s) => s.path), [
    "hero.headline", "hero.pricePill.label", "hero.audio.label", "nav.items.0.label",
    "testimonials.items.0.quote", "benefits.items.0.title", "benefits.items.0.desc",
  ]);
});

Deno.test("mantém traduções existentes e correções manuais; só o texto alterado é traduzido de novo", () => {
  const strings = [{ path: "hero.headline", text: "Novo título" }, { path: "hero.sub", text: "Mesmo texto" }];
  const prev = { "hero.headline": { src: "Título antigo", text: "Old title" }, "hero.sub": { src: "Mesmo texto", text: "Reviewed text" } };
  const plan = planLandingTranslation(strings, prev);
  assertEquals(plan.pending.map((s) => s.path), ["hero.headline"]);
  assertEquals(plan.kept["hero.sub"].text, "Reviewed text");
  assertEquals(planLandingTranslation(strings, prev, true).pending.length, 2);
});
