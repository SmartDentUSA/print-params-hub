import { assertEquals, assertRejects } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isAdminUser } from "./admin-role.ts";

function client(result: { data: Array<{ role: string }> | null; error: { message: string } | null }) {
  const query = {
    select: () => query,
    eq: () => query,
    limit: () => Promise.resolve(result),
  };
  return { from: (table: string) => {
    if (table !== "user_roles") throw new Error("tabela errada");
    return query;
  } };
}

Deno.test("admin: reconhece o papel gravado para o usuário autenticado", async () => {
  assertEquals(await isAdminUser(client({ data: [{ role: "admin" }], error: null }), "admin-id"), true);
});

Deno.test("admin: ausência do papel continua sem permissão", async () => {
  assertEquals(await isAdminUser(client({ data: [], error: null }), "seller-id"), false);
});

Deno.test("admin: falha de leitura não vira ausência de permissão", async () => {
  await assertRejects(
    () => isAdminUser(client({ data: null, error: { message: "statement timeout" } }), "admin-id"),
    Error,
    "Não foi possível confirmar a permissão de administrador.",
  );
});
