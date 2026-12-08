import { test } from "node:test";
import assert from "node:assert/strict";
import { hasLandingTranslation, localizeLandingContent } from "./landingI18n";

const content = { hero: { headline: "Ative seu exocad", primaryCta: "Quero ativar", bullets: ["Suporte em português"] }, faq: { items: [{ q: "Como funciona?", a: "Assim." }] } };
const i18n = { en: { strings: {
  "hero.headline": { src: "Ative seu exocad", text: "Activate your exocad" },
  "hero.bullets.0": { src: "Suporte em português", text: "Support in Portuguese" },
  "hero.primaryCta": { src: "Texto antigo", text: "Old text" },
} } };

test("visitante em português vê o conteúdo original", () => {
  assert.equal(localizeLandingContent(content, i18n, "pt"), content);
});

test("sem tradução pronta a página mostra o português", () => {
  assert.equal(localizeLandingContent(content, i18n, "es"), content);
  assert.equal(hasLandingTranslation(i18n, "es"), false);
  assert.equal(localizeLandingContent(content, {}, "en"), content);
});

test("textos traduzidos são aplicados sem alterar o conteúdo salvo", () => {
  const en = localizeLandingContent(content, i18n, "en");
  assert.equal(en.hero.headline, "Activate your exocad");
  assert.equal(en.hero.bullets[0], "Support in Portuguese");
  assert.equal(content.hero.headline, "Ative seu exocad");
});

test("texto editado depois da tradução volta ao português até ser traduzido de novo", () => {
  assert.equal(localizeLandingContent(content, i18n, "en").hero.primaryCta, "Quero ativar");
});

test("títulos padrão do modelo aparecem no idioma do visitante", () => {
  assert.equal((localizeLandingContent(content, i18n, "en") as any).faq.title, "Frequently asked questions");
});
