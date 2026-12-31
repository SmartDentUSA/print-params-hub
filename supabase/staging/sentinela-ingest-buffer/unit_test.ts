// Regras puras de leitura do aviso, com dados sintéticos e sem rede nem banco. A elegibilidade é decidida no banco (teste integrado).
// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { factsOf, instanceOf, planEvent, pool, stripCredentials } from "./buffer.ts";

const msg = (id: string | null, jid: string | null = "1203630000@g.us", fromMe = false) => ({ key: { ...(jid ? { remoteJid: jid } : {}), id, fromMe, participant: "111@lid" }, message: { conversation: "x", token: "conteudo-da-mensagem" } });
const plan = async (body: any) => { const p = await planEvent(body, JSON.stringify(body)); if (!p.candidate) throw new Error(p.reason); return p; };

Deno.test("chaves de acesso saem do topo e do bloco instance; o conteúdo da mensagem fica intacto", async () => {
  const body = { event: "messages.upsert", apikey: "SEGREDO1", token: "SEGREDO2", instance: { instanceName: "inst_a", apikey: "SEGREDO3", token: "SEGREDO4" }, data: msg("A1") };
  const clean = stripCredentials(body);
  assert(!JSON.stringify(clean).includes("SEGREDO"));
  assertEquals(clean.data.message.token, "conteudo-da-mensagem"); assertEquals(clean.instance, { instanceName: "inst_a" });
  const p = await plan(body);
  assert(!JSON.stringify(p).includes("SEGREDO")); assertEquals(p.items[0].envelope.data, body.data); assertEquals(p.items[0].instance_received, "inst_a");
});

Deno.test("instância nunca é inferida: ausente fica nula; sender e instanceId não são nome de instância", () => {
  assertEquals(instanceOf({ instance: "inst_a" }), "inst_a"); assertEquals(instanceOf({ instance: { instanceName: "Inst-A" } }), "Inst-A"); assertEquals(instanceOf({ instanceName: "x" }), "x");
  for (const b of [{}, { instance: "" }, { instance: "  " }, { instance: {} }, { sender: "5516000000000@s.whatsapp.net" }, { instanceId: "3f0c1a52-0000-4000-8000-000000000000" }, { instance: 7 }])
    assertEquals(instanceOf(b), null);
});

Deno.test("lote misto: uma entrada por mensagem, com os mesmos campos que o receptor lê; nada é descartado aqui", async () => {
  const p = await plan({ event: "messages.upsert", instance: "inst_b", data: [msg("G1"), msg(null), msg("F1", "1203630000@g.us", true), msg("D1", "5511999990000@s.whatsapp.net"), msg("J1", null), null, { foo: 1, remoteJid: "1203630000@g.us", id: "X1" }, "texto"] });
  assertEquals(p.items.map((i) => [i.message_id, i.remote_jid, i.from_me, i.held_reason]), [
    ["G1", "1203630000@g.us", false, null], [null, "1203630000@g.us", false, null], ["F1", "1203630000@g.us", true, null],
    ["D1", "5511999990000@s.whatsapp.net", false, null], ["J1", null, false, null],
    ["X1", "1203630000@g.us", false, "formato_desconhecido"], [null, null, false, "formato_desconhecido"]]);
  assertEquals(p.items[0].envelope, { event: "messages.upsert", instance: "inst_b", data: msg("G1") });
  assertEquals(factsOf({ message: { key: { remoteJid: "9@g.us", id: "N1" } } }), { message_id: "N1", remote_jid: "9@g.us", from_me: false });
});

Deno.test("só o que o receptor ignora pelo NOME do evento segue sem fila; aviso sem evento é candidato", async () => {
  for (const event of ["connection.update", "send.message", "contacts.update", "Message", "messages.update"])
    assertEquals(await planEvent({ event, instance: "inst_a", data: msg("S1") }, "{}"), { candidate: false, reason: "not_message_event" });
  assertEquals((await planEvent(undefined, "  ")), { candidate: false, reason: "empty_body" });
  for (const event of [undefined, "messages.upsert", "MESSAGES_UPSERT", "message.received"]) assertEquals((await plan({ event, instance: "inst_a", data: msg("S1") })).items.length, 1);
});

Deno.test("corpo ilegível é guardado inteiro; se parecer conter chave de acesso, só o resumo; lista vazia não some", async () => {
  const a = await planEvent(undefined, "isto não é json");
  assert(a.candidate && a.items[0].held_reason === "corpo_ilegivel" && new TextDecoder().decode(Uint8Array.from(atob(a.clean.raw_b64), (c) => c.charCodeAt(0))) === "isto não é json");
  const b = await planEvent(undefined, "apikey=SEGREDO texto");
  assert(b.candidate && b.items[0].held_reason === "corpo_ilegivel_com_chave" && b.clean.content_kept === false && !JSON.stringify(b).includes("SEGREDO") && b.clean.sha256.length === 64);
  const c = await planEvent([1, 2], "[1,2]"); assert(c.candidate && c.items[0].held_reason === "corpo_ilegivel");
  const d = await planEvent({ event: "messages.upsert", instance: "inst_a", data: { messages: [] } }, "{...}");
  assert(d.candidate && d.items.length === 1 && d.items[0].held_reason === "aviso_sem_mensagem");
});

Deno.test("execução em paralelo limitado respeita o orçamento e não soma os tempos em série", async () => {
  let running = 0, peak = 0; const t0 = Date.now();
  const n = await pool(Array.from({ length: 12 }, (_, i) => i), 4, 10_000, async () => { peak = Math.max(peak, ++running); await new Promise((r) => setTimeout(r, 100)); running--; });
  assertEquals([n, peak], [12, 4]); assert(Date.now() - t0 < 700, "12 itens de 100 ms em 4 vias levam ~300 ms, não 1200 ms");
  let clock = 0; const started = await pool([1, 2, 3, 4], 1, 150, () => { clock += 100; return Promise.resolve(); }, () => clock);
  assertEquals(started, 2); // o restante fica para a rotina de reenvio
});
