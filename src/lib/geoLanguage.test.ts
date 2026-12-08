import { test } from "node:test";
import assert from "node:assert/strict";
import { isBotUserAgent, kbPathForLanguage, languageForCountry, resolveAutoLanguage } from "./geoLanguage";

test("Brasil, Portugal e países de língua portuguesa veem português", () => {
  for (const c of ["BR", "PT", "AO", "MZ"]) assert.equal(languageForCountry(c), "pt");
});

test("Espanha e América Latina de língua espanhola veem espanhol", () => {
  for (const c of ["ES", "MX", "AR", "CO", "CL", "PE"]) assert.equal(languageForCountry(c), "es");
});

test("demais países veem inglês", () => {
  for (const c of ["US", "DE", "JP", "FR"]) assert.equal(languageForCountry(c), "en");
});

test("país não identificado usa o idioma do navegador e, por fim, português", () => {
  assert.equal(resolveAutoLanguage(null, "es-MX"), "es");
  assert.equal(resolveAutoLanguage("", "en-US"), "en");
  assert.equal(resolveAutoLanguage(undefined, "fr-FR"), "pt");
  assert.equal(resolveAutoLanguage("XX", "pt-BR"), "pt");
});

test("país identificado vence o idioma do navegador", () => {
  assert.equal(resolveAutoLanguage("BR", "en-US"), "pt");
  assert.equal(resolveAutoLanguage("MX", "pt-BR"), "es");
});

test("endereço em português vira o equivalente, mantendo categoria e artigo", () => {
  assert.equal(kbPathForLanguage("/base-conhecimento", "en"), "/en/knowledge-base");
  assert.equal(kbPathForLanguage("/base-conhecimento/b/resina-vitality", "es"), "/es/base-conocimiento/b/resina-vitality");
  assert.equal(kbPathForLanguage("/", "en"), "/en/institutional");
  assert.equal(kbPathForLanguage("/", "es"), "/es/institucional");
});

test("português e páginas fora da Base de Conhecimento não são redirecionados", () => {
  assert.equal(kbPathForLanguage("/base-conhecimento", "pt"), null);
  assert.equal(kbPathForLanguage("/lp/exocad", "en"), null);
  assert.equal(kbPathForLanguage("/base-conhecimento-x", "en"), null);
});

test("buscadores e pré-visualizações de link não são redirecionados", () => {
  assert.equal(isBotUserAgent("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true);
  assert.equal(isBotUserAgent("WhatsApp/2.23.20 A"), true);
  assert.equal(isBotUserAgent("facebookexternalhit/1.1"), true);
  assert.equal(isBotUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1"), false);
});
