// Teste integrado em ambiente descartável: Postgres real (iniciado por run.sh), funções SQL reais, encaminhador em estágio,
// receptor e handler legado simulados por HTTP real. Nenhum dado real, nenhum acesso ao projeto, nenhuma mensagem enviada.
// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import postgres from "npm:postgres@3.4.4";
import { makeFanout } from "./fanout.ts";

const PORT = Number(Deno.env.get("SENTINELA_TEST_PGPORT") ?? "0");
const base = { host: "127.0.0.1", port: PORT, user: "postgres", database: "postgres", onnotice: () => {} };
const admin = postgres({ ...base, max: 6 });
const svc = postgres({ ...base, max: 12, connection: { options: "-c role=service_role" } as any });
const SERVICE_KEY = "chave-de-servico-sintetica-0001";

const flags = { rpcDown: false, misread: false, recv500: false, recvLie: false, legacy500: false, enabled: true as boolean | "erro", instancesDown: false, maxRows: 20000, maxBytes: 1073741824 };
const recvHits = new Map<string, number>(); let recvCalls = 0; let legacyCalls = 0;
const norm = (s: string) => (s ?? "").toLowerCase().replace(/[\s_-]/g, "");

// Receptor simulado com as mesmas decisões do receptor real (instância, regras fixas, monitoramento, gravação que ignora repetição).
const receiver = Deno.serve({ port: 0, onListen: () => {} }, async (req) => {
  recvCalls++;
  const body = await req.json();
  if (flags.recv500) return Response.json({ error: "x" }, { status: 500 });
  const list = flags.misread ? [{ instance_name: "smartdent_marketing", capture_groups: true, capture_direct: false }]
    : await svc`select instance_name, capture_groups, capture_direct from public.sentinela_instances where active`;
  const incoming = (typeof body?.instance === "string" ? body.instance : body?.instance?.instanceName) ?? body?.instanceName ?? body?.sender ?? "smartdent_marketing";
  const cfg = list.find((i: any) => norm(i.instance_name) === norm(incoming));
  if (!cfg) return Response.json({ skipped: "instance_not_active" });
  const data = body?.data ?? body;
  const messages: any[] = Array.isArray(data?.messages) ? data.messages : Array.isArray(data) ? data : data?.message || data?.key ? [data] : [body];
  const results: any[] = [];
  for (const raw of messages) {
    const key = raw?.key ?? {}; const jid = String(key.remoteJid ?? ""); const group = jid.endsWith("@g.us");
    if (!jid) { results.push({ skipped: "no_remote_jid" }); continue; }
    if (group && !cfg.capture_groups) { results.push({ skipped: "groups_capture_off" }); continue; }
    if (!group && (!cfg.capture_direct || !jid.includes("@s.whatsapp.net"))) { results.push({ skipped: "direct_capture_off" }); continue; }
    if (key.fromMe) { results.push({ skipped: "from_me" }); continue; }
    const off = await svc`select 1 from public.wa_groups g join public.sentinela_config c on c.group_id = g.id where g.group_jid = ${jid} and c.monitoring_active is false`;
    if (off.length) { results.push({ skipped: "monitoring_off" }); continue; }
    const k = `${cfg.instance_name}|${key.id ?? "∅"}`; recvHits.set(k, (recvHits.get(k) ?? 0) + 1);
    if (!flags.recvLie) await svc`insert into public.sentinela_group_messages (instance_name, group_jid, message_id, raw_payload)
        values (${cfg.instance_name}, ${jid}, ${key.id ?? null}, ${svc.json(raw)}) on conflict (instance_name, message_id) do nothing`;
    results.push({ saved: true });
  }
  return Response.json({ ok: true, count: results.length, saved: results.filter((r) => r.saved).length, results });
});
const legacy = Deno.serve({ port: 0, onListen: () => {} }, async (req) => { await req.text(); legacyCalls++; return flags.legacy500 ? new Response("x", { status: 500 }) : Response.json({ ok: true }); });
const url = (s: any) => `http://127.0.0.1:${(s.addr as Deno.NetAddr).port}`;

const rpc = async (fn: string, a: any) => {
  if (flags.rpcDown) throw new Error("banco indisponível");
  if (fn === "sentinela_buffer_enqueue") return (await svc`select public.sentinela_buffer_enqueue(${svc.json(a.p_items)}, ${a.p_proof}, 60, ${flags.maxRows}, ${flags.maxBytes}) r`)[0].r;
  if (fn === "sentinela_buffer_settle") return (await svc`select public.sentinela_buffer_settle(${a.p_id}, ${a.p_token}::uuid, ${a.p_note}) r`)[0].r;
  if (fn === "sentinela_buffer_claim") return (await svc`select * from public.sentinela_buffer_claim(${a.p_limit}, 120)`).map((r: any) => ({ ...r, id: Number(r.id) }));
  if (fn === "sentinela_buffer_legacy_done") return (await svc`select public.sentinela_buffer_legacy_done(${a.p_ids}::bigint[]) r`)[0].r;
  if (fn === "sentinela_buffer_prune") return (await svc`select public.sentinela_buffer_prune() r`)[0].r;
  throw new Error(fn);
};
const fanout = Deno.serve({ port: 0, onListen: () => {} }, makeFanout({
  serviceKey: SERVICE_KEY, receiverUrl: url(receiver), legacyUrl: url(legacy), rpc, deliverTimeoutMs: 700, legacyTimeoutMs: 2000,
  enabled: () => flags.enabled === "erro" ? Promise.reject(new Error("timeout")) : Promise.resolve(flags.enabled),
  instances: async () => { if (flags.instancesDown) throw new Error("timeout"); return await svc`select instance_name, capture_groups, capture_direct from public.sentinela_instances where active` as any; },
  proofOf: () => Promise.resolve("instance_key"),
}));

const msg = (id: string | null, jid = "1203630000@g.us", extra: any = {}) => ({ key: { remoteJid: jid, id, fromMe: false, participant: "111@lid" }, message: { conversation: "texto", ...extra }, pushName: "p" });
const ev = (instance: any, data: any, event = "messages.upsert") => ({ event, instance, data, apikey: "SEGREDO-DA-INSTANCIA", date_time: "2026-01-01T00:00:00Z" });
const send = async (body: any) => { const r = await fetch(url(fanout), { method: "POST", body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
const drain = async (key = SERVICE_KEY) => { const r = await fetch(`${url(fanout)}?drain=1`, { method: "POST", headers: key ? { Authorization: `Bearer ${key}` } : {} }); return { status: r.status, json: await r.json() }; };
const rows = () => admin`select id, status, reason, canonical_instance, message_id, envelope, verified_how, legacy_state, attempts, sends, last_note, lease_token from public.sentinela_ingest_buffer order by id`;
const due = () => admin`update public.sentinela_ingest_buffer set next_at = now(), lease_until = now() - interval '1 second' where status = 'pending'`;
const report = async () => (await svc`select public.sentinela_buffer_report() r`)[0].r;
const msgs = async () => (await admin`select instance_name, message_id from public.sentinela_group_messages order by 1, 2`).map((r: any) => `${r.instance_name}|${r.message_id ?? "∅"}`);
async function reset() {
  Object.assign(flags, { rpcDown: false, misread: false, recv500: false, recvLie: false, legacy500: false, enabled: true, instancesDown: false, maxRows: 20000, maxBytes: 1073741824 });
  recvHits.clear(); recvCalls = 0; legacyCalls = 0;
  await admin`truncate public.sentinela_ingest_buffer, public.sentinela_group_messages, public.sentinela_instances, public.sentinela_config, public.wa_groups`;
  await admin`insert into public.sentinela_instances (instance_name, active, capture_groups, capture_direct) values ('inst_a', true, true, false), ('inst_b', true, true, true), ('inst_off', false, true, true)`;
}
const t = (name: string, fn: () => Promise<void>) => Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: async () => { await reset(); await fn(); } });

t("grupo, conversa individual autorizada e apelido da instância: fechado só após conferência exata no banco", async () => {
  assertEquals((await send(ev("inst_a", msg("G1")))).json.states, { delivered: 1 });
  assertEquals((await send(ev("inst_b", msg("D1", "5511999990000@s.whatsapp.net")))).json.states, { delivered: 1 });
  assertEquals((await send(ev({ instanceName: "Inst-A", apikey: "SEGREDO-ANINHADO" }, [msg("G2"), msg("G3")]))).json.states, { delivered: 2 });
  assertEquals((await rows()).map((r: any) => [r.status, r.verified_how, r.envelope, r.canonical_instance, r.legacy_state]), Array(4).fill(0).map((_, i) => ["delivered", "exact", null, i === 1 ? "inst_b" : "inst_a", "done"]));
  assertEquals(await msgs(), ["inst_a|G1", "inst_a|G2", "inst_a|G3", "inst_b|D1"]); assertEquals(legacyCalls, 3);
  const rep = await report(); assertEquals([rep.expected, rep.delivered_exact, rep.unresolved, rep.delivered_now_missing], [4, 4, 0, 0]);
});

t("outras rotas seguem como hoje: sem fila, os dois destinos chamados", async () => {
  for (const b of [ev("inst_a", { state: "open" }, "connection.update"), ev("inst_a", msg("S1"), "send.message"), ev("inst_off", msg("O1")), ev("inst_a", { ...msg("F1"), key: { remoteJid: "1@g.us", id: "F1", fromMe: true } }), ev("inst_a", msg("D9", "5511999990000@s.whatsapp.net"))])
    assertEquals((await send(b)).json, { ok: true, mode: "passthrough" });
  assertEquals((await rows()).length, 0); assertEquals([legacyCalls, recvCalls], [5, 5]);
});

t("proteção desligada de forma explícita volta ao caminho atual; erro ao ler a chave NÃO desliga", async () => {
  flags.enabled = false;
  assertEquals((await send(ev("inst_a", msg("G1")))).json.mode, "passthrough"); assertEquals((await rows()).length, 0);
  flags.enabled = "erro"; flags.recv500 = true;
  assertEquals((await send(ev("inst_a", msg("G2")))).json.states, { pending: 1 });
  flags.rpcDown = true;
  assertEquals((await send(ev("inst_a", msg("G3")))).status, 503);
});

t("rota de reenvio exige a chave de serviço; visitante e usuário comum não leem nem chamam a fila", async () => {
  assertEquals((await drain("")).status, 401); assertEquals((await drain("errada")).status, 401); assertEquals((await drain(SERVICE_KEY + "x")).status, 401);
  assertEquals((await drain()).status, 200);
  for (const role of ["anon", "authenticated"]) {
    for (const q of ["select count(*) from public.sentinela_ingest_buffer", "select public.sentinela_buffer_report()", "select * from public.sentinela_buffer_claim(1, 1)", "select public.sentinela_buffer_enqueue('[]'::jsonb)", "select public.sentinela_buffer_release(1, 'x')", "select public.sentinela_buffer_prune()"]) {
      let denied = false;
      try { await admin.begin(async (tx) => { await tx.unsafe(`set local role ${role}`); await tx.unsafe(q); }); } catch (e) { denied = (e as any).code === "42501"; }
      assert(denied, `${role} deveria ser recusado: ${q}`);
    }
  }
  assertEquals((await admin`select relrowsecurity r from pg_class where oid = 'public.sentinela_ingest_buffer'::regclass`)[0].r, true);
});

t("tabela em bloqueio exclusivo: 200 só depois de guardar, nada é perdido, nada duplica, chave nunca é gravada", async () => {
  let unlock!: () => void; const hold = new Promise<void>((r) => (unlock = r));
  const locked = admin.begin(async (tx) => { await tx`lock table public.sentinela_group_messages in access exclusive mode`; await hold; });
  await new Promise((r) => setTimeout(r, 200));
  let released = false; const release = async () => { if (!released) { released = true; unlock(); await locked; } };
  try {
  const t0 = Date.now();
  const acks = await Promise.all(["L1", "L2", "L3"].map((id) => send(ev("inst_a", msg(id, "1203630000@g.us", { base64: "QUJD".repeat(2000) })))));
  assert(Date.now() - t0 < 8000, "resposta ao provedor não espera o bloqueio");
  assertEquals(acks.map((a) => [a.status, a.json.states]), Array(3).fill([200, { pending: 1 }]));
  let r = await rows();
  assertEquals(r.map((x: any) => [x.status, x.last_note]), Array(3).fill(["pending", "tabela_bloqueada"]));
  assert(r.every((x: any) => x.envelope?.data?.message?.base64?.length === 8000 && !JSON.stringify(x.envelope).includes("SEGREDO")));
  assertEquals(legacyCalls, 3);
  await due(); const hits = recvCalls;
  assertEquals((await drain()).json.claimed, 0); assertEquals(recvCalls, hits); // durante o bloqueio não reenvia nem gasta tentativa
  assertEquals((await rows()).map((x: any) => [x.status, x.attempts]), Array(3).fill(["pending", 1]));
  await release();
  for (let i = 0; i < 50 && (await msgs()).length < 3; i++) await new Promise((r) => setTimeout(r, 100)); // gravações que estavam esperando terminam
  await due();
  assertEquals((await drain()).json.claimed, 0); // já estavam salvas: o banco confere e fecha sem reenviar
  r = await rows();
  assertEquals(r.map((x: any) => [x.status, x.verified_how, x.envelope, x.last_note]), Array(3).fill(["delivered", "exact", null, "conferido_antes_do_reenvio"]));
  assertEquals(await msgs(), ["inst_a|L1", "inst_a|L2", "inst_a|L3"]);
  assertEquals([...recvHits.values()], [1, 1, 1]);
  assertEquals((await admin`select count(*)::int c from public.sentinela_group_messages where raw_payload->'message'->>'base64' = ${"QUJD".repeat(2000)}`)[0].c, 3);
  const rep = await report(); assertEquals([rep.unresolved, rep.delivered_now_missing], [0, 0]);
  } finally { await release(); }
});

t("receptor fora do ar durante o bloqueio (nada chegou a gravar): reenvio entrega depois", async () => {
  flags.recv500 = true;
  for (const id of ["R1", "R2"]) assertEquals((await send(ev("inst_a", msg(id)))).json.states, { pending: 1 });
  assertEquals(await msgs(), []);
  flags.recv500 = false; await due();
  assertEquals((await drain()).json, { ok: true, claimed: 2, states: { delivered: 2 } });
  assertEquals(await msgs(), ["inst_a|R1", "inst_a|R2"]);
});

t("repetição idêntica do provedor: sem linha nova, sem nova entrega e sem acionar o legado de novo", async () => {
  await send(ev("inst_a", msg("P1")));
  const again = await send(ev("inst_a", msg("P1")));
  assertEquals([again.json.legacy, again.json.states], ["skipped_replay", { duplicate: 1 }]);
  assertEquals([(await rows()).length, legacyCalls, recvHits.get("inst_a|P1")], [1, 1, 1]);
});

t("legado falhou na primeira vez: a repetição do provedor o aciona até confirmar, depois não mais", async () => {
  flags.legacy500 = true;
  assertEquals((await send(ev("inst_a", msg("Y1")))).json.legacy, "http_500");
  assertEquals((await rows())[0].legacy_state, "pending");
  flags.legacy500 = false;
  assertEquals((await send(ev("inst_a", msg("Y1")))).json.legacy, "ok");
  assertEquals((await send(ev("inst_a", msg("Y1")))).json.legacy, "skipped_replay");
  assertEquals([legacyCalls, (await rows()).length, recvHits.get("inst_a|Y1")], [2, 1, 1]);
});

t("receptor responde 200 sem gravar (configuração lida errado ou resposta falsa): a linha não fecha", async () => {
  flags.misread = true;
  assertEquals((await send(ev("inst_a", msg("C1")))).json.states, { pending: 1 });
  flags.misread = false; flags.recvLie = true; await due();
  assertEquals((await drain()).json.states, { pending: 1 });
  let r = (await rows())[0]; assert(r.status === "pending" && r.envelope && r.last_note === "ok");
  assertEquals((await report()).unresolved, 1);
  flags.recvLie = false; await due();
  assertEquals((await drain()).json.states, { delivered: 1 });
  r = (await rows())[0]; assertEquals([r.status, r.verified_how], ["delivered", "exact"]);
});

t("configuração mudou depois de guardar (captura desligada): conteúdo preservado, sem fechar", async () => {
  flags.recv500 = true; await send(ev("inst_b", msg("M1", "5511999990000@s.whatsapp.net"))); flags.recv500 = false;
  await admin`update public.sentinela_instances set capture_direct = false where instance_name = 'inst_b'`;
  await due(); assertEquals((await drain()).json.states, { pending: 1 });
  const r = (await rows())[0]; assert(r.status === "pending" && r.envelope);
});

t("mensagem sem ID no mesmo lote: a válida fica protegida; a sem ID nunca é reenviada e vai para quarentena com o conteúdo", async () => {
  assertEquals((await send(ev("inst_a", [msg("V1"), msg(null)]))).json.states, { delivered: 2 }); // gravada e conferida pelo conteúdo exato
  flags.recv500 = true;
  assertEquals((await send(ev("inst_a", [msg("V2"), msg(null, "1203630000@g.us", { outra: 1 })]))).json.states, { pending: 2 });
  flags.recv500 = false;
  for (let i = 0; i < 5; i++) { await due(); await drain(); }
  const r = await rows();
  assertEquals(r.map((x: any) => [x.message_id, x.status, x.reason, x.sends]), [["V1", "delivered", null, 1], [null, "delivered", null, 1], ["V2", "delivered", null, 2], [null, "quarantine", "sem_id_nao_confirmada", 1]]);
  assert(r[3].envelope?.data?.message?.outra === 1);
  assertEquals((await admin`select count(*)::int c from public.sentinela_group_messages where message_id is null`)[0].c, 1);
  // decisão explícita de quem opera: liberar para nova entrega
  assertEquals((await svc`select public.sentinela_buffer_release(${r[3].id}, 'liberado_pelo_operador') r`)[0].r, true);
  assertEquals((await drain()).json.states, { delivered: 1 });
});

t("mesmo ID com conteúdo diferente (mídia que chegou depois): variante preservada em quarentena; conteúdo já coberto fecha", async () => {
  await send(ev("inst_a", msg("K1", "1203630000@g.us", { extra: "a" })));
  const late = await send(ev("inst_a", msg("K1", "1203630000@g.us", { extra: "a", base64: "TUlESUE=" })));
  assertEquals([late.json.states, late.json.legacy], [{ quarantine: 1 }, "ok"]);
  const sub = await send(ev("inst_a", msg("K1")));
  assertEquals(sub.json.states, { delivered: 1 });
  const r = await rows();
  assertEquals(r.map((x: any) => [x.status, x.reason, x.verified_how]), [["delivered", null, "exact"], ["quarantine", "variante_de_conteudo", null], ["delivered", null, "covered"]]);
  assertEquals(r[1].envelope.data.message.base64, "TUlESUE=");
  assertEquals(await msgs(), ["inst_a|K1"]);
  const rep = await report(); assertEquals([rep.unresolved, rep.quarantine_reasons], [1, { variante_de_conteudo: 1 }]);
  await send(ev("inst_a", msg("K1", "1203630000@g.us", { extra: "a", base64: "TUlESUE=" }))); // repetição da variante não cria outra linha
  assertEquals((await rows()).length, 3);
});

t("mesmo ID em outra instância ou em outra conversa não conta como gravado", async () => {
  await send(ev("inst_a", msg("Z1")));
  assertEquals((await send(ev("inst_b", msg("Z1")))).json.states, { delivered: 1 });
  assertEquals(await msgs(), ["inst_a|Z1", "inst_b|Z1"]);
  assertEquals((await send(ev("inst_a", msg("Z1", "9999999999@g.us")))).json.states, { quarantine: 1 });
});

t("duas instâncias ativas com o mesmo nome normalizado: guardado em quarentena, sem escolher uma", async () => {
  await admin`insert into public.sentinela_instances (instance_name, active, capture_groups, capture_direct) values ('Inst A', true, true, true)`;
  const a = await send(ev("inst_a", msg("A1")));
  assertEquals([a.status, a.json.states], [200, { held: 1 }]);
  const r = (await rows())[0];
  assertEquals([r.status, r.reason, r.canonical_instance, recvCalls], ["quarantine", "instancia_ambigua", null, 0]);
  assert(r.envelope.data.key.id === "A1" && !JSON.stringify(r.envelope).includes("SEGREDO"));
});

t("configuração de instâncias ilegível: aviso inteiro guardado em quarentena, nada liberado sem proteção", async () => {
  flags.instancesDown = true;
  const a = await send(ev("inst_a", msg("Q1")));
  assertEquals([a.status, a.json.states, recvCalls, legacyCalls], [200, { held: 1 }, 0, 1]);
  assertEquals((await rows()).map((x: any) => [x.status, x.reason]), [["quarantine", "config_indisponivel"]]);
});

t("fila indisponível: 503, legado não é chamado; a repetição do provedor conclui uma vez só", async () => {
  flags.rpcDown = true;
  const a = await send(ev("inst_a", msg("X1")));
  assertEquals([a.status, a.json, legacyCalls, recvCalls], [503, { ok: false, retry: true }, 0, 0]);
  flags.rpcDown = false;
  assertEquals((await send(ev("inst_a", msg("X1")))).json.states, { delivered: 1 });
  assertEquals([legacyCalls, await msgs()], [1, ["inst_a|X1"]]);
});

t("limite da fila é atômico: lote que não cabe não grava nada; avisos simultâneos não passam do limite", async () => {
  flags.recv500 = true; flags.maxBytes = 700;
  assertEquals((await send(ev("inst_a", [msg("B1"), msg("B2"), msg("B3")]))).status, 503);
  assertEquals((await rows()).length, 0);
  flags.maxBytes = 1073741824; flags.maxRows = 3;
  const res = await Promise.all(Array.from({ length: 10 }, (_, i) => send(ev("inst_a", msg(`N${i}`)))));
  assertEquals(res.filter((r) => r.status === 200).length, 3); assertEquals(res.filter((r) => r.status === 503).length, 7);
  assertEquals((await rows()).length, 3);
});

t("monitoramento desligado para o grupo: exclusão comprovada na configuração, sem guardar o conteúdo", async () => {
  const g = (await admin`insert into public.wa_groups (group_jid) values ('1203630000@g.us') returning id`)[0].id;
  await admin`insert into public.sentinela_config (group_id, monitoring_active) values (${g}, false)`;
  assertEquals((await send(ev("inst_a", msg("O1")))).json.states, { excluded: 1 });
  const r = (await rows())[0]; assertEquals([r.status, r.reason, r.envelope], ["excluded", "monitoring_off", null]);
  assertEquals((await report()).excluded, 1);
});

t("queda logo depois de guardar: a reserva vence e o reenvio conclui; reserva antiga não age mais", async () => {
  const q: any = await rpc("sentinela_buffer_enqueue", { p_proof: "none", p_items: [{ instance_received: "inst_a", canonical_instance: "inst_a", message_id: "W1", remote_jid: "1203630000@g.us", held_reason: null, item_is_envelope: false, envelope: { event: "messages.upsert", instance: "inst_a", data: msg("W1") } }] });
  const old = q.items[0].lease_token;
  assertEquals((await drain()).json.claimed, 0); // reserva em vigor: ninguém pega em paralelo
  await due();
  const claimed: any[] = await rpc("sentinela_buffer_claim", { p_limit: 5 });
  assertEquals(claimed.length, 1);
  assertEquals(await rpc("sentinela_buffer_settle", { p_id: q.items[0].id, p_token: old, p_note: "ok" }), "ignored");
  await due();
  assertEquals((await drain()).json.states, { delivered: 1 });
  assertEquals(await rpc("sentinela_buffer_settle", { p_id: q.items[0].id, p_token: claimed[0].lease_token, p_note: "ok" }), "ignored");
});

t("duas rotinas de reenvio ao mesmo tempo: cada mensagem é entregue uma vez", async () => {
  flags.recv500 = true;
  for (let i = 0; i < 8; i++) await send(ev("inst_a", msg(`S${i}`)));
  flags.recv500 = false; recvHits.clear(); await due();
  const [a, b] = await Promise.all([drain(), drain()]);
  assertEquals(a.json.claimed + b.json.claimed, 8);
  assertEquals([...recvHits.values()], Array(8).fill(1)); assertEquals((await msgs()).length, 8);
  assertEquals((await report()).unresolved, 0);
});

t("limite de tentativas: fica dead com o conteúdo; só decisão explícita devolve à fila; limpeza nunca remove o que está aberto", async () => {
  flags.recv500 = true; await send(ev("inst_a", msg("E1"))); await send(ev("inst_a", msg("E2"))); flags.recv500 = false;
  await admin`update public.sentinela_ingest_buffer set attempts = 59 where message_id = 'E1'`;
  flags.recvLie = true; await due(); await drain(); flags.recvLie = false;
  let r = await rows();
  assertEquals(r.map((x: any) => [x.message_id, x.status, x.reason, !!x.envelope]), [["E1", "dead", "limite_de_tentativas", true], ["E2", "pending", null, true]]);
  await due(); await drain(); // E2 entregue; E1 não volta sozinho
  await admin`update public.sentinela_ingest_buffer set settled_at = now() - interval '8 days' where status = 'delivered'`;
  assertEquals((await svc`select public.sentinela_buffer_prune() r`)[0].r, 1);
  r = await rows(); assertEquals(r.map((x: any) => [x.message_id, x.status]), [["E1", "dead"]]);
  assertEquals((await svc`select public.sentinela_buffer_release(${r[0].id}, 'liberado_pelo_operador') r`)[0].r, true);
  assertEquals((await drain()).json.states, { delivered: 1 });
});

t("conferência aponta mensagem entregue que deixou de existir e notas com texto livre são recusadas", async () => {
  await send(ev("inst_a", msg("H1")));
  await admin`delete from public.sentinela_group_messages where message_id = 'H1'`; // só no banco descartável
  assertEquals((await report()).delivered_now_missing, 1);
  assertEquals((await svc`select public.sentinela_buffer_note('erro: Bearer abc.def SEGREDO') r`)[0].r, "nota_invalida");
});

Deno.test({ name: "encerra", sanitizeOps: false, sanitizeResources: false, fn: async () => { await Promise.all([receiver.shutdown(), legacy.shutdown(), fanout.shutdown()]); await admin.end(); await svc.end(); } });
