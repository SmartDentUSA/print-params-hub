import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { BodySchema, shouldCreateDrive, summarize } from "./logic.ts";

const id = "1987fd7b-7a9f-4e57-975f-b3330ae3a133";

Deno.test("estrutura: segunda execução sem nada a criar é completa e não cria nada", () => {
  const r = summarize([{ resource: "cadastro", result: "skipped" }, { resource: "fases", result: "skipped" }, { resource: "drive", result: "skipped" }]);
  assertEquals(r, { created: 0, skipped: 3, pending: 0, errors: 0, complete: true });
});

Deno.test("estrutura: falha parcial não é dada como completa", () => {
  const r = summarize([{ resource: "fases", result: "created" }, { resource: "formularios", result: "error", error: "x" }]);
  assertEquals(r.complete, false);
  assertEquals(r.errors, 1);
});

Deno.test("estrutura: Drive só é criado quando pendente", () => {
  assertEquals(shouldCreateDrive([{ resource: "drive", result: "pending" }], "feira_congresso", null), true);
  assertEquals(shouldCreateDrive([{ resource: "drive", result: "skipped" }], "feira_congresso", null), false);
});

Deno.test("estrutura: Drive não é criado para campanha promocional nem quando marcado não aplicável", () => {
  assertEquals(shouldCreateDrive([{ resource: "drive", result: "pending" }], "campanha_promocional", null), false);
  assertEquals(shouldCreateDrive([{ resource: "drive", result: "pending" }], "feira_congresso", "nao_aplicavel"), false);
});

Deno.test("estrutura: situação manual aceita só os três estados e recurso conhecido", () => {
  assertEquals(BodySchema.safeParse({ action: "set_state", event_id: id, resource: "tv", state: "homologado" }).success, true);
  assertEquals(BodySchema.safeParse({ action: "set_state", event_id: id, resource: "tv", state: null }).success, true);
  assertEquals(BodySchema.safeParse({ action: "set_state", event_id: id, resource: "tv", state: "configurado" }).success, false);
  assertEquals(BodySchema.safeParse({ action: "set_state", event_id: id, resource: "outro", state: "homologado" }).success, false);
  assertEquals(BodySchema.safeParse({ action: "complete", event_id: "abc" }).success, false);
});
