import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { requireStaffOrService } from "./require-staff.ts";

const call = (auth?: string, method = "POST") =>
  requireStaffOrService(new Request("https://x.test/fn", { method, headers: auth ? { Authorization: auth } : {} }));

Deno.test("função interna: sem login é recusada, preflight passa, chave de serviço entra", async () => {
  Deno.env.set("SUPABASE_URL", "https://x.test");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-key-de-teste");
  Deno.env.set("SUPABASE_ANON_KEY", "anon-key-de-teste");
  assertEquals((await call())?.status, 401);
  assertEquals((await call("Bearer anon-key-de-teste"))?.status, 401);
  assertEquals(await call(undefined, "OPTIONS"), null);
  assertEquals(await call("Bearer service-key-de-teste"), null);
});

Deno.test("função interna: token que diz ser de serviço só entra se o servidor de login confirmar", async () => {
  Deno.env.set("SUPABASE_URL", "https://x.test");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-key-de-teste");
  Deno.env.set("SUPABASE_ANON_KEY", "anon-key-de-teste");
  const fake = `h.${btoa(JSON.stringify({ role: "service_role" }))}.s`;
  const original = globalThis.fetch;
  try {
    globalThis.fetch = () => Promise.resolve(new Response("{}", { status: 401 }));
    assertEquals((await call(`Bearer ${fake}`))?.status, 401);
    globalThis.fetch = () => Promise.resolve(new Response("{}", { status: 200 }));
    assertEquals(await call(`Bearer ${fake}`), null);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test("função interna: usuário logado só entra se o banco disser que é da equipe", async () => {
  Deno.env.set("SUPABASE_URL", "https://x.test");
  Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-key-de-teste");
  Deno.env.set("SUPABASE_ANON_KEY", "anon-key-de-teste");
  const user = `h.${btoa(JSON.stringify({ role: "authenticated", sub: "u1" }))}.s`;
  const original = globalThis.fetch;
  const stub = (staff: unknown) => (input: Request | URL | string) => {
    const u = String(input instanceof Request ? input.url : input);
    if (u.includes("/auth/v1/user")) return Promise.resolve(new Response(JSON.stringify({ id: "u1", aud: "authenticated", email: "a@b.c" }), { status: 200, headers: { "Content-Type": "application/json" } }));
    if (u.includes("/rpc/fn_is_internal_staff")) return Promise.resolve(new Response(JSON.stringify(staff), { status: 200, headers: { "Content-Type": "application/json" } }));
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  try {
    globalThis.fetch = stub(false) as typeof fetch;
    assertEquals((await call(`Bearer ${user}`))?.status, 403);
    globalThis.fetch = stub(true) as typeof fetch;
    assertEquals(await call(`Bearer ${user}`), null);
  } finally {
    globalThis.fetch = original;
  }
});
