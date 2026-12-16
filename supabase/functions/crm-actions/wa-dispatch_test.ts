import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { dealBlock, estimatedCost, leadBlock, targetKey, waDispatchActions } from "./wa-dispatch.ts";

Deno.test("lead sem telefone, bloqueado ou que respondeu SAIR não recebe disparo", () => {
  assertEquals(leadBlock({ telefone_normalized: "+5516999999999" }, false), null);
  assertEquals(typeof leadBlock(null, false), "string");
  assertEquals(typeof leadBlock({ telefone_normalized: "" }, false), "string");
  assertEquals(typeof leadBlock({ telefone_normalized: "+5516999999999", do_not_contact: true }, false), "string");
  assertEquals(typeof leadBlock({ telefone_normalized: "+5516999999999", whatsapp_opt_out: true }, false), "string");
  assertEquals(typeof leadBlock({ telefone_normalized: "+5516999999999" }, true), "string");
});

Deno.test("card de negócio ganho, perdido ou excluído não dispara", () => {
  assertEquals(dealBlock({ status: "aberta", is_deleted: false }), null);
  assertEquals(typeof dealBlock({ status: "ganha" }), "string");
  assertEquals(typeof dealBlock({ status: "perdida" }), "string");
  assertEquals(typeof dealBlock({ status: "aberta", is_deleted: true }), "string");
  assertEquals(typeof dealBlock(null), "string");
});

Deno.test("mesmo alvo gera a mesma chave, em qualquer ordem de etapas", () => {
  assertEquals(targetKey({ kind: "pipeline", pipeline_id: 18784, stage_ids: ["b", "a"] as never }), targetKey({ kind: "pipeline", pipeline_id: 18784, stage_ids: ["a", "b"] as never }));
  assertEquals(targetKey({ kind: "pipeline", pipeline_id: 18784 }), "pipeline:18784:all");
  assertEquals(targetKey({ kind: "deal", deal_id: "x" as never }), "deal:x");
});

Deno.test("custo estimado só existe com custo por mensagem informado", () => {
  assertEquals(estimatedCost(10, 0.35), 3.5);
  assertEquals(estimatedCost(10, null), null);
  assertEquals(estimatedCost(10, ""), null);
});

class HttpError extends Error { constructor(m: string, public status = 400) { super(m); } }
const deps = (over: Record<string, unknown> = {}) => ({
  sb: new Proxy({}, { get: () => () => { throw new Error("o banco não deveria ser consultado"); } }),
  HttpError, parse: (_s: unknown, d: unknown) => d as never, loadDeal: () => Promise.resolve(null), canonicalLeadId: () => Promise.resolve(null),
  ownerScope: () => Promise.resolve({ all: false, ownerId: 1, ownerName: "Lucas", sellers: [] }), pipelinesWithStages: () => Promise.resolve([]),
  supabaseUrl: "http://x", serviceKey: "k", ...over,
});

Deno.test("vendedor não retira modelos do CRM", async () => {
  const acts = waDispatchActions(deps() as never);
  await assertRejects(() => acts.wa_template_remove({ actor: { isAdmin: false } }, { template_id: "t" }), HttpError, "administradores");
});

Deno.test("login sem cadastro na equipe não dispara", async () => {
  const acts = waDispatchActions(deps() as never);
  await assertRejects(() => acts.wa_template_send({ tm: null, actor: { isAdmin: true }, userId: "u" }, { template_id: "t", target: { kind: "deal", deal_id: "d" } }), HttpError, "cadastro da equipe");
});
