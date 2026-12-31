// Regras puras, com dados sintéticos e sem rede nem banco.
// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { capturable, InstanceCfg, planItems, resolveInstance, stripCredentials } from "./buffer.ts";

const INST: InstanceCfg[] = [
  { instance_name: "inst_a", capture_groups: true, capture_direct: false },
  { instance_name: "inst_b", capture_groups: true, capture_direct: true },
];
const msg = (id: string | null, jid = "1203630000@g.us", fromMe = false) => ({ key: { remoteJid: jid, id, fromMe, participant: "111@lid" }, message: { conversation: "x", token: "conteudo-da-mensagem" } });

Deno.test("chaves de acesso saem do topo e do bloco instance; o conteúdo da mensagem fica intacto", () => {
  const body = { event: "messages.upsert", apikey: "SEGREDO1", token: "SEGREDO2", instance: { instanceName: "inst_a", apikey: "SEGREDO3", token: "SEGREDO4" }, data: msg("A1") };
  const clean = stripCredentials(body);
  assert(!JSON.stringify(clean).includes("SEGREDO"));
  assertEquals(clean.data.message.token, "conteudo-da-mensagem"); assertEquals(clean.instance, { instanceName: "inst_a" });
  const p = planItems(body, INST);
  assert(!JSON.stringify(p.items).includes("SEGREDO")); assertEquals(p.items[0].envelope.data, body.data);
});

Deno.test("instância: uma só pelo nome normalizado; duas com o mesmo nome normalizado não são desempatadas", () => {
  assertEquals(resolveInstance(INST, "Inst-A").kind, "one");
  assertEquals(resolveInstance(INST, "outra").kind, "none");
  const dup = [...INST, { instance_name: "Inst A", capture_groups: true, capture_direct: true }];
  assertEquals(resolveInstance(dup, "inst_a").kind, "ambiguous");
  const p = planItems({ event: "messages.upsert", instance: "inst_a", apikey: "S", data: msg("A1") }, dup);
  assertEquals(p.items.map((i) => [i.held_reason, i.canonical_instance, i.item_is_envelope]), [["instancia_ambigua", null, true]]);
});

Deno.test("lote misto: cada mensagem elegível vira uma linha; a sem ID não tira a proteção das outras", () => {
  const p = planItems({ event: "messages.upsert", instance: "inst_b", data: [msg("G1"), msg(null), msg("F1", "1203630000@g.us", true), msg("D1", "5511999990000@s.whatsapp.net"), msg("B1", "status@broadcast"), { foo: 1, remoteJid: "1203630000@g.us", id: "X1" }] }, INST);
  assertEquals(p.items.map((i) => [i.message_id, i.remote_jid, i.held_reason, i.canonical_instance]), [
    ["G1", "1203630000@g.us", null, "inst_b"], [null, "1203630000@g.us", null, "inst_b"], ["D1", "5511999990000@s.whatsapp.net", null, "inst_b"],
    ["X1", "1203630000@g.us", "formato_desconhecido", null]]);
  assertEquals(p.skipped, { from_me: 1, not_supported_jid: 1 });
  assertEquals(p.items[0].envelope, { event: "messages.upsert", instance: "inst_b", data: msg("G1") });
});

Deno.test("o que o receptor ignora por regra não entra na fila, com motivo explícito", () => {
  assertEquals(planItems({ event: "connection.update", instance: "inst_a", data: {} }, INST).reason, "not_message_event");
  assertEquals(planItems({ event: "send.message", instance: "inst_a", data: msg("S1") }, INST).reason, "not_message_event");
  assertEquals(planItems({ event: "messages.upsert", instance: "outra", data: msg("O1") }, INST).reason, "instance_not_active");
  assertEquals(planItems({ event: "messages.upsert", instance: "inst_a", data: msg("D1", "5511999990000@s.whatsapp.net") }, INST), { items: [], skipped: { direct_capture_off: 1 }, reason: "nothing_capturable" });
  assertEquals(capturable(INST[0], msg("F", "1@g.us", true)), { ok: false, why: "from_me" });
  assertEquals(planItems("texto", INST).reason, "unparsed");
});
