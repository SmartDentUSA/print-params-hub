import { test } from "node:test";
import assert from "node:assert/strict";
import handler from "../../api/geo";
import type { VercelRequest, VercelResponse } from "@vercel/node";

function response() {
  const state = { status: 0, headers: {} as Record<string, string>, body: undefined as unknown };
  const res = {
    setHeader(k: string, v: string) { state.headers[k] = v; return res; },
    status(v: number) { state.status = v; return res; },
    json(body: unknown) { state.body = body; return res; },
    end() { return res; },
  };
  return { state, res: res as unknown as VercelResponse };
}

test("país da hospedagem é devolvido sem IP e sem cache compartilhado", () => {
  const { state, res } = response();
  handler({ method: "GET", headers: { "x-vercel-ip-country": "BR", "x-forwarded-for": "192.0.2.1" } } as unknown as VercelRequest, res);
  assert.equal(state.status, 200);
  assert.deepEqual(state.body, { country: "BR" });
  assert.equal(state.headers["Cache-Control"], "private, no-store");
});

test("sem país identificado devolve null, não deduz pelo IP", () => {
  const { state, res } = response();
  handler({ method: "GET", headers: { "x-forwarded-for": "192.0.2.1" } } as unknown as VercelRequest, res);
  assert.deepEqual(state.body, { country: null });
});
