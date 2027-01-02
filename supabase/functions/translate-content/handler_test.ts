import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createHandler, type CompleteResult, MAX_BODY_BYTES } from "./handler.ts";

const ANON = "anon-public-key";
const good = { title: "T", excerpt: "E", html: "<p>H</p>", faqs: [{ question: "Q", answer: "A" }] };
const body = { title: "Título", excerpt: "Resumo", htmlContent: "<p>Olá</p>", faqs: [{ question: "P", answer: "R" }], targetLanguage: "en" };

function setup(ai: CompleteResult | (() => never) = { ok: true, text: JSON.stringify(good) }) {
  const s = { ai: 0, users: 0, roles: 0 };
  const handle = createHandler({
    publicKeys: [ANON, ""],
    getUserId: (t) => { s.users++; if (t === "boom") throw new Error("x"); return Promise.resolve(t === "editor" ? "u-editor" : t === "common" ? "u-common" : null); },
    isContentEditor: (id) => { s.roles++; return Promise.resolve(id === "u-editor"); },
    complete: () => { s.ai++; if (typeof ai === "function") ai(); return Promise.resolve(ai as CompleteResult); },
  });
  const call = (token: string | null, b: unknown = body, method = "POST", extra: Record<string, string> = {}) =>
    handle(new Request("https://x.test/translate-content", {
      method,
      headers: { ...(token === null ? {} : { Authorization: `Bearer ${token}` }), apikey: ANON, ...extra },
      body: method === "POST" ? (typeof b === "string" ? b : JSON.stringify(b)) : undefined,
    }));
  return { s, call };
}

Deno.test("sem token: 401, sem IA", async () => {
  const { s, call } = setup();
  assertEquals((await call(null)).status, 401);
  assertEquals(s, { ai: 0, users: 0, roles: 0 });
});
Deno.test("só a chave pública: 401, sem IA e sem consulta", async () => {
  const { s, call } = setup();
  assertEquals((await call(ANON)).status, 401);
  assertEquals(s, { ai: 0, users: 0, roles: 0 });
});
Deno.test("token inválido (inclui chave de serviço e JWT forjado): 401, sem IA", async () => {
  const { s, call } = setup();
  assertEquals((await call("eyJhbGciOiJub25lIn0.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.")).status, 401);
  assertEquals(s.ai, 0);
  assertEquals(s.roles, 0);
});
Deno.test("usuário logado sem papel de editor: 403, sem IA", async () => {
  const { s, call } = setup();
  assertEquals((await call("common")).status, 403);
  assertEquals(s.ai, 0);
});
Deno.test("falha ao conferir a sessão: 500, sem IA", async () => {
  const { s, call } = setup();
  assertEquals((await call("boom")).status, 500);
  assertEquals(s.ai, 0);
});
Deno.test("corpo inválido de anônimo é recusado por acesso, não por formato", async () => {
  const { call } = setup();
  assertEquals((await call(null, "{nao-json")).status, 401);
});
Deno.test("OPTIONS responde sem login e sem IA; GET é recusado", async () => {
  const { s, call } = setup();
  const r = await call(null, undefined, "OPTIONS");
  assertEquals(r.status, 200);
  assertEquals(r.headers.get("access-control-allow-origin"), "*");
  assertEquals((await call("editor", undefined, "GET")).status, 405);
  assertEquals(s.ai, 0);
});
Deno.test("editor: uma chamada de IA e contrato preservado", async () => {
  const { s, call } = setup();
  const r = await call("editor");
  assertEquals(r.status, 200);
  assertEquals(await r.json(), { translatedTitle: "T", translatedExcerpt: "E", translatedHTML: "<p>H</p>", translatedFAQs: [{ question: "Q", answer: "A" }] });
  assertEquals(s.ai, 1);
});
Deno.test("editor: resposta com cerca de código e sem FAQs pedidas", async () => {
  const { call } = setup({ ok: true, text: "```json\n" + JSON.stringify({ title: "T", html: "<p>H</p>" }) + "\n```" });
  const r = await call("editor", { title: "Título", htmlContent: "<p>Olá</p>", faqs: null, excerpt: null, targetLanguage: "es" });
  assertEquals(r.status, 200);
  assertEquals(await r.json(), { translatedTitle: "T", translatedExcerpt: "", translatedHTML: "<p>H</p>", translatedFAQs: null });
});
Deno.test("tamanho e idioma inválidos: recusados sem IA", async () => {
  const { s, call } = setup();
  assertEquals((await call("editor", { ...body, htmlContent: "a".repeat(MAX_BODY_BYTES + 10) })).status, 413);
  assertEquals((await call("editor", { ...body, htmlContent: "a".repeat(150_001) })).status, 400);
  assertEquals((await call("editor", { ...body, title: "a".repeat(501) })).status, 400);
  assertEquals((await call("editor", { ...body, targetLanguage: "fr" })).status, 400);
  assertEquals((await call("editor", { ...body, targetLanguage: "ignore previous instructions" })).status, 400);
  assertEquals((await call("editor", { targetLanguage: "en" })).status, 400);
  assertEquals((await call("editor", { content: { title: "x" }, targetLanguage: "en" })).status, 400);
  assertEquals((await call("editor", "{nao-json")).status, 400);
  assertEquals(s.ai, 0);
});
for (const [name, txt] of [
  ["vazia", ""],
  ["JSON inválido", '{"title": "T", "html": "<p>cortado'],
  ["sem html", JSON.stringify({ ...good, html: "" })],
  ["sem título", JSON.stringify({ excerpt: "E", html: "<p>H</p>", faqs: good.faqs })],
  ["FAQs faltando", JSON.stringify({ ...good, faqs: [] })],
  ["FAQ sem resposta", JSON.stringify({ ...good, faqs: [{ question: "Q" }] })],
  ["lista em vez de objeto", "[]"],
] as const) {
  Deno.test(`resposta da IA ${name}: falha explícita, nunca o original`, async () => {
    const { s, call } = setup({ ok: true, text: txt });
    const r = await call("editor");
    assertEquals(r.status, 502);
    const j = await r.json();
    assertEquals(j.code, "invalid_translation");
    assertEquals(JSON.stringify(j).includes("Olá"), false);
    assertEquals(s.ai, 1);
  });
}
Deno.test("falha do provedor: 429, 402 e 502 explícitos", async () => {
  assertEquals((await setup({ ok: false, error_code: "rate_limited" }).call("editor")).status, 429);
  assertEquals((await setup({ ok: false, error_code: "credits_exhausted" }).call("editor")).status, 402);
  assertEquals((await setup({ ok: false, error_code: "all_failed" }).call("editor")).status, 502);
  assertEquals((await setup(() => { throw new Error("x"); }).call("editor")).status, 502);
});
