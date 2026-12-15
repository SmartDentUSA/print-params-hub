import { test } from "node:test";
import assert from "node:assert/strict";
import { BdAuthenticationError, bdAuthenticatedRequest } from "./beyondDigitalRequest";

function harness(statuses: number[], initial: string | null = "old", renewed: string | null = "new") {
  const tokens: string[] = [];
  let refreshes = 0;
  const session = (token: string | null) => ({ data: { session: token ? { access_token: token } : null } });
  const deps = {
    url: "https://example.invalid/beyond-digital", anonKey: "public",
    auth: { getSession: async () => session(initial), refreshSession: async () => { refreshes++; return session(renewed); } },
    fetch: (async (_url: unknown, init: RequestInit) => {
      tokens.push((init.headers as Record<string, string>).Authorization);
      const status = statuses.shift()!;
      return new Response(JSON.stringify(status === 200 ? { ok: true, events: [] } : { ok: false, error: "recusado" }), { status });
    }) as typeof fetch,
  };
  return { deps, tokens, refreshes: () => refreshes };
}

test("admin sem sessão pede login sem enviar chave pública", async () => {
  const h = harness([], null);
  await assert.rejects(bdAuthenticatedRequest({ action: "admin_events" }, h.deps), BdAuthenticationError);
  assert.equal(h.tokens.length, 0);
});
test("admin renova sessão recusada e repete uma vez com novo token", async () => {
  const h = harness([401, 200]);
  assert.deepEqual(await bdAuthenticatedRequest({ action: "admin_events" }, h.deps), { ok: true, events: [] });
  assert.deepEqual(h.tokens, ["Bearer old", "Bearer new"]);
  assert.equal(h.refreshes(), 1);
});
test("sessão ainda recusada não entra em loop", async () => {
  const h = harness([401, 401]);
  await assert.rejects(bdAuthenticatedRequest({ action: "admin_overview" }, h.deps), BdAuthenticationError);
  assert.equal(h.tokens.length, 2);
  assert.equal(h.refreshes(), 1);
});
test("renovação sem sessão pede login sem repetir ação", async () => {
  const h = harness([401], "old", null);
  await assert.rejects(bdAuthenticatedRequest({ action: "admin_publish" }, h.deps), BdAuthenticationError);
  assert.equal(h.tokens.length, 1);
});
test("permissão negada não renova nem repete a ação", async () => {
  const h = harness([403]);
  await assert.rejects(bdAuthenticatedRequest({ action: "admin_publish" }, h.deps), /recusado/);
  assert.equal(h.refreshes(), 0);
  assert.equal(h.tokens.length, 1);
});
test("contexto público continua sem login", async () => {
  const h = harness([200], null);
  await bdAuthenticatedRequest({ action: "context" }, h.deps);
  assert.deepEqual(h.tokens, ["Bearer public"]);
  assert.equal(h.refreshes(), 0);
});
test("código WhatsApp inválido não é tratado como sessão da equipe expirada", async () => {
  const h = harness([401], null);
  await assert.rejects(bdAuthenticatedRequest({ action: "verify_code" }, h.deps), /recusado/);
  assert.equal(h.refreshes(), 0);
  assert.equal(h.tokens.length, 1);
});