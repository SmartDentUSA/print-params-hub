import { assertEquals } from "jsr:@std/assert@1";
import { bearerOf, requireAdminOrService } from "./require-admin.ts";

Deno.env.set("SUPABASE_URL", "http://127.0.0.1:1");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "service-key-for-test");
const req = (auth?: string) => new Request("http://x", { method: "POST", headers: auth ? { Authorization: auth } : {} });

Deno.test("sem login é recusado", async () => {
  assertEquals((await requireAdminOrService(req()))?.status, 401);
  assertEquals((await requireAdminOrService(req("Basic abc")))?.status, 401);
});
Deno.test("chave de serviço libera chamadas internas", async () => {
  assertEquals(await requireAdminOrService(req("Bearer service-key-for-test")), null);
});
Deno.test("token qualquer (ex.: chave pública) não libera", async () => {
  const r = await requireAdminOrService(req("Bearer service-key-for-tesX"));
  assertEquals(r?.status, 401);
});
Deno.test("lê o bearer", () => assertEquals(bearerOf(req("bearer  abc ")), "abc"));
