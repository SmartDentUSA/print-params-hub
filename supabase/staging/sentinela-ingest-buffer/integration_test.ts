// Teste integrado em ambiente descartável (run.sh): Postgres e PostgREST próprios, funções SQL reais, encaminhador em estágio e os
// MÓDULOS REAIS do receptor do Sentinela, do handler legado e da conferência de origem (evolutionProof), carregados sem alteração.
// Um roteador local faz o papel do endereço do projeto: /rest/v1 → PostgREST, /functions/v1 → handlers reais, e simula só o que é
// externo (servidor da Evolution, Dra. LIA). A rede do processo é restrita a 127.0.0.1. Nenhum dado real, nenhuma mensagem enviada.
// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import postgres from "npm:postgres@3.4.4";
import { createClient } from "npm:@supabase/supabase-js@2";
import { makeFanout, Rpc } from "./fanout.ts";
import { messagesOf } from "./buffer.ts";

const PORT = Number(Deno.env.get("SENTINELA_TEST_PGPORT") ?? "0");
const REST = Deno.env.get("SENTINELA_TEST_REST")!;
const SECRET = Deno.env.get("SENTINELA_TEST_JWT_SECRET")!;
const admin = postgres({ host: "127.0.0.1", port: PORT, user: "postgres", database: "postgres", onnotice: () => {}, max: 6 });

const b64u = (b: Uint8Array | string) => btoa(typeof b === "string" ? b : String.fromCharCode(...b)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
async function jwt(role: string) {
  const head = `${b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64u(JSON.stringify({ role, iss: "teste-descartavel" }))}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `${head}.${b64u(new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(head))))}`;
}
const SERVICE_KEY = await jwt("service_role"); const ANON_KEY = await jwt("anon");
const INSTANCE_KEY = "CHAVE-SINTETICA-DA-INSTANCIA-A-0001"; const SERVER_OK_KEY = "CHAVE-SINTETICA-ACEITA-PELO-SERVIDOR";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const flags = { recv: "ok" as "ok" | "500" | "lie" | number, legacy: "ok" as "ok" | "500" | "suppressed" | number, rpcFail: new Set<string>(), proofDown: false, maxRows: 20000, maxBytes: 1073741824 };
const recvHits = new Map<string, number>(); let recvCalls = 0, legacyCalls = 0, liaCalls = 0, evoChecks = 0;
let receiverReal: (req: Request) => Promise<Response>; let legacyReal: (req: Request) => Promise<Response>;

const realServe = Deno.serve.bind(Deno) as typeof Deno.serve;
const router = realServe({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, async (req) => {
  const u = new URL(req.url); const p = u.pathname;
  if (p.startsWith("/rest/v1/")) {
    const h = new Headers(req.headers); h.delete("host"); h.delete("content-length");
    const r = await fetch(REST + p.slice(8) + u.search, { method: req.method, headers: h, body: ["GET", "HEAD"].includes(req.method) ? undefined : await req.arrayBuffer() });
    const out = new Headers(); for (const k of ["content-type", "content-range", "preference-applied"]) if (r.headers.get(k)) out.set(k, r.headers.get(k)!);
    const buf = await r.arrayBuffer();
    return new Response([204, 304].includes(r.status) ? null : buf, { status: r.status, headers: out });
  }
  if (p === "/functions/v1/sentinela-webhook-receiver") {
    recvCalls++; const text = await req.text();
    try { for (const m of messagesOf(JSON.parse(text))) { const k = String(m?.key?.id ?? "∅"); recvHits.set(k, (recvHits.get(k) ?? 0) + 1); } } catch { /* corpo ilegível */ }
    if (flags.recv === "500") return Response.json({ error: "x" }, { status: 500 });
    if (flags.recv === "lie") return Response.json({ ok: true, count: 1, saved: 1 }); // resposta falsa: 200 sem gravar
    if (typeof flags.recv === "number") await sleep(flags.recv);
    return receiverReal(new Request(req.url, { method: "POST", headers: req.headers, body: text }));
  }
  if (p === "/functions/v1/evolution-webhook-handler") {
    legacyCalls++; const text = await req.text();
    if (flags.legacy === "500") return new Response("x", { status: 500 });
    if (flags.legacy === "suppressed") return Response.json({ ok: true, handled: "error_suppressed" }); // o 200 que o handler real dá ao engolir um erro
    if (typeof flags.legacy === "number") await sleep(flags.legacy);
    return legacyReal(new Request(req.url, { method: "POST", headers: req.headers, body: text }));
  }
  if (p === "/functions/v1/lia-whatsapp-webhook") { liaCalls++; await req.text(); return Response.json({ ok: true }); }
  if (p.startsWith("/instance/connectionState/")) { evoChecks++; return req.headers.get("apikey") === SERVER_OK_KEY ? Response.json({ instance: { state: "open" } }) : new Response("no", { status: 401 }); }
  return new Response("not found", { status: 404 });
});
const BASE = `http://127.0.0.1:${(router.addr as Deno.NetAddr).port}`;
Deno.env.set("SUPABASE_URL", BASE); Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", SERVICE_KEY); Deno.env.set("EVOLUTION_API_URL", BASE); Deno.env.delete("EVOLUTION_API_KEY");

// Carrega os handlers publicados sem alterar uma linha: só intercepta o Deno.serve deles para montá-los no roteador local.
let captured: any;
(Deno as any).serve = (...a: any[]) => { captured = a.find((x) => typeof x === "function"); return { finished: Promise.resolve(), shutdown: () => Promise.resolve() }; };
await import("../../functions/sentinela-webhook-receiver/index.ts"); receiverReal = captured; captured = undefined;
await import("../../functions/evolution-webhook-handler/index.ts"); legacyReal = captured;
(Deno as any).serve = realServe;
assert(typeof receiverReal === "function" && typeof legacyReal === "function", "handlers reais carregados");
const { evolutionProof } = await import("../../functions/_shared/evolution-webhook-auth.ts");

const sb = createClient(BASE, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const rpc: Rpc = async (fn, args, ms) => {
  if (flags.rpcFail.has(fn) || flags.rpcFail.has("*")) throw new Error("banco indisponível");
  const a = fn === "sentinela_buffer_enqueue" ? { ...args, p_max_rows: flags.maxRows, p_max_bytes: flags.maxBytes } : args;
  const { data, error } = await sb.rpc(fn, a).abortSignal(AbortSignal.timeout(ms));
  if (error) throw Object.assign(new Error("rpc"), { code: error.code });
  return data;
};
const work: Promise<unknown>[] = []; const logs: string[] = [];
const fanout = realServe({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, makeFanout({
  serviceKey: SERVICE_KEY, receiverUrl: `${BASE}/functions/v1/sentinela-webhook-receiver`, legacyUrl: `${BASE}/functions/v1/evolution-webhook-handler`, rpc,
  proofOf: (req, body) => flags.proofDown ? Promise.reject(new Error("x")) : evolutionProof(req, body),
  background: (p) => { work.push(p); }, deliverTimeoutMs: 1500, legacyTimeoutMs: 1500, rpcTimeoutMs: 6000, concurrency: 4, budgetMs: 20_000,
  log: (_l, code) => { logs.push(code); },
}));
const URL_F = `http://127.0.0.1:${(fanout.addr as Deno.NetAddr).port}`;
const idle = async () => { while (work.length) await Promise.all(work.splice(0)); };

const G = "120363000000000001@g.us"; const D = "5511999990000@s.whatsapp.net";
const msg = (id: string | null, jid: string | null = G, extra: any = {}) => ({ key: { ...(jid ? { remoteJid: jid } : {}), id, fromMe: false, participant: "111@lid" }, message: { conversation: "texto", ...extra }, pushName: "p", messageTimestamp: 1798761600 });
const ev = (instance: any, data: any, event: string | undefined = "messages.upsert") => ({ ...(event ? { event } : {}), ...(instance === undefined ? {} : { instance }), data, destination: "https://exemplo.invalid/hook", date_time: "2026-12-31T00:00:00Z", sender: "5516000000000@s.whatsapp.net", server_url: "https://exemplo.invalid", apikey: INSTANCE_KEY });
const sendRaw = async (text: string, headers: Record<string, string> = {}) => { const t0 = performance.now(); const r = await fetch(URL_F, { method: "POST", body: text, headers }); return { status: r.status, json: await r.json(), ms: performance.now() - t0 }; };
const send = (body: any, headers: Record<string, string> = {}) => sendRaw(JSON.stringify(body), headers);
const go = async (body: any) => { const r = await send(body); await idle(); return r; };
const drain = async (key = SERVICE_KEY) => { const r = await fetch(`${URL_F}?drain=1`, { method: "POST", headers: key ? { Authorization: `Bearer ${key}` } : {} }); return { status: r.status, json: await r.json() }; };
const rows = () => admin`select id, status, reason, canonical_instance, instance_received, message_id, envelope, snapshot, verified_how, attempts, sends, last_note, proof from public.sentinela_ingest_buffer order by id`;
const events = () => admin`select id, legacy_state, legacy_note, legacy_calls, replays, body, proof from public.sentinela_ingest_event order by id`;
const due = async () => { await admin`update public.sentinela_ingest_buffer set next_at = now(), lease_until = now() - interval '1 second' where status = 'pending'`; await admin`update public.sentinela_ingest_event set legacy_until = now() - interval '1 second' where legacy_state in ('reserved','sending')`; };
const report = async () => await rpc("sentinela_buffer_report", {}, 6000);
const msgs = async () => (await admin`select instance_name, message_id from public.sentinela_group_messages order by 1, 2`).map((r: any) => `${r.instance_name}|${r.message_id ?? "∅"}`);
const inbox = async () => (await admin`select count(*)::int c from public.whatsapp_inbox`)[0].c;
const leaked = async () => (await admin`select (select count(*) from public.sentinela_ingest_buffer where envelope::text ~ 'CHAVE-|SEGREDO' or snapshot::text ~ 'CHAVE-|SEGREDO')::int + (select count(*) from public.sentinela_ingest_event where body::text ~ 'CHAVE-|SEGREDO')::int c`)[0].c;
async function reset() {
  await idle();
  Object.assign(flags, { recv: "ok", legacy: "ok", proofDown: false, maxRows: 20000, maxBytes: 1073741824 }); flags.rpcFail.clear();
  recvHits.clear(); recvCalls = 0; legacyCalls = 0; liaCalls = 0; evoChecks = 0; logs.length = 0;
  await admin`truncate public.sentinela_ingest_buffer, public.sentinela_ingest_event, public.sentinela_group_messages, public.sentinela_instances, public.sentinela_config, public.wa_groups, public.whatsapp_inbox, public.system_health_logs, public.sentinela_archive_control`;
  await admin`insert into public.sentinela_instances (instance_name, active, capture_groups, capture_direct) values ('inst_a', true, true, false), ('inst_b', true, true, true), ('smartdent_marketing', true, true, true), ('inst_off', false, true, true)`;
  await admin`insert into public.sentinela_archive_control (key, value) values ('ingest_buffer', '{"enabled": true}')`;
  await admin`insert into public.team_members (evolution_instance_name, evolution_api_key) select 'inst_a', ${INSTANCE_KEY} where not exists (select 1 from public.team_members)`;
}
const t = (name: string, fn: () => Promise<void>) => Deno.test({ name, sanitizeOps: false, sanitizeResources: false, fn: async () => { await reset(); await fn(); await idle(); } });
const measures: string[] = [];

t("módulos reais: grupo, conversa individual e apelido da instância fecham só após conferência exata; leads uma vez por aviso", async () => {
  assertEquals((await go(ev("inst_a", msg("G1")))).json.counts, { new: 1 });
  await go(ev("inst_b", msg("D1", D)));
  await go(ev({ instanceName: "Inst-A", apikey: "SEGREDO-ANINHADO" }, [msg("G2"), msg("G3")]));
  assertEquals((await rows()).map((r: any) => [r.status, r.verified_how, r.envelope, r.canonical_instance, r.proof]), Array(4).fill(0).map((_, i) => ["delivered", "exact", null, i === 1 ? "inst_b" : "inst_a", "instance_key"]));
  assertEquals(await msgs(), ["inst_a|G1", "inst_a|G2", "inst_a|G3", "inst_b|D1"]);
  assertEquals([legacyCalls, await inbox(), await leaked()], [3, 1, 0]);                    // handler legado real gravou a conversa individual
  assertEquals((await events()).map((e: any) => [e.legacy_state, e.body, e.legacy_calls]), Array(3).fill(["done", null, 1]));
  const rep: any = await report(); assertEquals([rep.expected, rep.delivered_exact, rep.unresolved, rep.delivered_now_missing, rep.legacy_unconfirmed], [4, 4, 0, 0, 0]);
});

t("resposta rápida: o 200 sai depois de guardar e não espera nenhum destino; os destinos rodam em paralelo, não em série", async () => {
  flags.recv = 800; flags.legacy = 800;
  const t0 = performance.now();
  const a = await send(ev("inst_a", Array.from({ length: 12 }, (_, i) => msg(`P${i}`))));
  assertEquals([a.status, a.json.counts, (await rows()).length, recvCalls], [200, { new: 12 }, 12, 0]);   // já guardado quando o 200 sai
  await idle(); const total = performance.now() - t0;
  assert(a.ms < 800, `resposta em ${a.ms} ms`); assert(total < 12 * 800, `12 entregas de 0,8 s + leads em ${total} ms`);
  assertEquals([(await msgs()).length, legacyCalls, (await report() as any).unresolved], [12, 1, 0]);
  measures.push(`lote_12_destinos_lentos_0.8s: resposta_ms=${a.ms.toFixed(0)} conclusao_ms=${total.toFixed(0)} (em serie seriam ${12 * 800 + 800})`);
});

t("tabela em bloqueio exclusivo: resposta não espera o bloqueio, nada é entregue às cegas, nada se perde nem duplica", async () => {
  let unlock!: () => void; const hold = new Promise<void>((r) => (unlock = r));
  const locked = admin.begin(async (tx) => { await tx`lock table public.sentinela_group_messages in access exclusive mode`; await hold; });
  await sleep(200);
  let released = false; const release = async () => { if (!released) { released = true; unlock(); await locked; } };
  try {
    const big = "QUJD".repeat(2000);
    const a = await send(ev("inst_a", Array.from({ length: 20 }, (_, i) => msg(`L${i}`, G, { base64: big }))));
    assertEquals([a.status, a.json.counts], [200, { new: 20 }]);
    const t0 = performance.now(); await idle(); const bg = performance.now() - t0;
    let r = await rows();
    assertEquals([...new Set(r.map((x: any) => `${x.status}|${x.last_note}|${x.attempts}|${x.sends}`))], ["pending|tabela_bloqueada|0|0"]);
    assert(r.every((x: any) => x.envelope?.data?.message?.base64 === big));
    assertEquals([recvCalls, legacyCalls, await leaked()], [0, 1, 0]);                       // leads seguiu; Sentinela esperou
    await due(); assertEquals((await drain()).json.claimed, 0);                             // durante o bloqueio não reenvia nem gasta tentativa
    measures.push(`lote_20_tabela_bloqueada: resposta_ms=${a.ms.toFixed(0)} segundo_plano_ms=${bg.toFixed(0)}`);
    await release(); await due();
    const d = await drain(); assertEquals([d.json.claimed, d.json.states], [20, { delivered: 20 }]);
    r = await rows(); assertEquals([...new Set(r.map((x: any) => `${x.status}|${x.verified_how}|${x.envelope}`))], ["delivered|exact|null"]);
    assertEquals([(await msgs()).length, [...recvHits.values()].every((n) => n === 1), (await report() as any).unresolved], [20, true, 0]);
    assertEquals((await admin`select count(*)::int c from public.sentinela_group_messages where raw_payload->'message'->>'base64' = ${big}`)[0].c, 20);
  } finally { await release(); }
});

t("bloqueio que começa depois de a entrega sair: a gravação presa termina sozinha e o banco fecha sem reenviar", async () => {
  flags.recv = 900;
  const a = await send(ev("inst_a", msg("H1")));
  for (let i = 0; i < 80 && (await rows())[0]?.sends !== 1; i++) await sleep(10);            // a entrega já saiu rumo ao receptor
  let unlock!: () => void; const hold = new Promise<void>((r) => (unlock = r));
  const locked = admin.begin(async (tx) => { await tx`lock table public.sentinela_group_messages in access exclusive mode`; await hold; });
  try {
    assertEquals(a.status, 200); await idle();
    assertEquals((await rows()).map((x: any) => [x.status, x.last_note, x.sends]), [["pending", "tabela_bloqueada", 1]]);
  } finally { unlock(); await locked; }
  for (let i = 0; i < 60 && (await msgs()).length < 1; i++) await sleep(100);
  await due(); assertEquals((await drain()).json.claimed, 0);
  assertEquals([(await rows()).map((x: any) => [x.status, x.verified_how, x.last_note]), recvHits.get("H1")], [[["delivered", "exact", "conferido_antes_do_reenvio"]], 1]);
});

t("receptor fora do ar e provedor que NÃO reenvia: a rotina de reenvio entrega depois, sem depender do provedor", async () => {
  flags.recv = "500";
  for (const id of ["R1", "R2"]) await go(ev("inst_a", msg(id)));
  assertEquals([await msgs(), (await rows()).map((x: any) => x.status), legacyCalls], [[], ["pending", "pending"], 2]);
  flags.recv = "ok"; await due();
  const d = await drain(); assertEquals([d.json.claimed, d.json.states, d.json.legacy], [2, { delivered: 2 }, {}]);
  assertEquals([await msgs(), legacyCalls], [["inst_a|R1", "inst_a|R2"], 2]);
});

t("mesmo aviso 10 vezes ao mesmo tempo e depois de novo: leads acionado UMA vez (reserva no banco), uma linha, uma entrega", async () => {
  const body = ev("inst_b", msg("C1", D));
  const res = await Promise.all(Array.from({ length: 10 }, () => send(body))); await idle();
  assertEquals(res.map((r) => r.status), Array(10).fill(200));
  assertEquals(res.filter((r) => r.json.legacy === "reserved").length, 1);
  assertEquals([legacyCalls, await inbox(), (await rows()).length, recvHits.get("C1"), await msgs()], [1, 1, 1, 1, ["inst_b|C1"]]);
  const late = await go(body);
  assertEquals([late.json.legacy, late.json.replay, late.json.counts, legacyCalls], ["skipped_replay", true, { duplicate: 1 }, 1]);
  assertEquals((await events()).map((e: any) => [e.legacy_state, e.legacy_calls, e.replays]), [["done", 1, 10]]);
});

t("leads sem confirmação clara (erro ou tempo esgotado): fica ambíguo com o corpo guardado, sinalizado, sem reenvio automático", async () => {
  flags.legacy = "500";
  await go(ev("inst_b", msg("Y1", D)));
  flags.legacy = 2200;                                                                      // passa do tempo limite, mas o handler real termina
  await go(ev("inst_b", msg("Y2", D)));
  let e = await events();
  assertEquals(e.map((x: any) => [x.legacy_state, x.legacy_note, !!x.body]), [["ambiguous", "http_500", true], ["ambiguous", "timeout", true]]);
  for (let i = 0; i < 40 && (await inbox()) < 1; i++) await sleep(100);
  assertEquals(await inbox(), 1);                                                           // Y2 teve efeito apesar de "sem confirmação": por isso não reenvia
  flags.legacy = "suppressed"; await go(ev("inst_b", msg("Y3", D)));                         // 200 com erro engolido não é confirmação
  assertEquals((await events()).map((x: any) => x.legacy_note)[2], "erro_suprimido");
  await admin`delete from public.sentinela_ingest_event where legacy_note = 'erro_suprimido'`; // só no banco descartável, para os números abaixo
  flags.legacy = "ok";
  await go(ev("inst_b", msg("Y1", D))); await go(ev("inst_b", msg("Y2", D)));               // repetição do provedor não aciona de novo
  await due(); assertEquals((await drain()).json.legacy, {});
  assertEquals([legacyCalls, (await report() as any).legacy_unconfirmed, logs.includes("legacy_ambiguo")], [3, 2, true]);
  assertEquals(await rpc("sentinela_buffer_legacy_release", { p_event_id: Number(e[0].id), p_note: "liberado_pelo_operador" }, 6000), true); // decisão explícita
  assertEquals((await drain()).json.legacy, { ok: 1 });
  e = await events(); assertEquals([e[0].legacy_state, e[0].body, e[0].legacy_calls, legacyCalls, await inbox()], ["done", null, 2, 4, 2]);
  assertEquals((await report() as any).legacy_unconfirmed, 1);
});

t("queda logo após o 200: o que comprovadamente não saiu é enviado pela rotina (primeiro envio); o que saiu sem registro fica parado", async () => {
  flags.rpcFail.add("sentinela_buffer_legacy_begin"); flags.rpcFail.add("sentinela_buffer_begin");   // processo morre antes de acionar os destinos
  await go(ev("inst_b", msg("Q1", D)));
  assertEquals([recvCalls, legacyCalls, (await rows()).map((x: any) => [x.status, x.sends]), (await events()).map((x: any) => x.legacy_state)], [0, 0, [["pending", 0]], ["reserved"]]);
  flags.rpcFail.clear();
  assertEquals((await drain()).json, { ok: true, claimed: 0, states: {}, legacy: {} });      // reservas em vigor: ninguém pega em paralelo
  await due();
  assertEquals((await drain()).json, { ok: true, claimed: 1, states: { delivered: 1 }, legacy: { ok: 1 } });
  assertEquals([legacyCalls, await inbox(), await msgs()], [1, 1, ["inst_b|Q1"]]);
  flags.rpcFail.add("sentinela_buffer_legacy_finish");                                       // processo morre depois de acionar o leads
  await go(ev("inst_b", msg("Q2", D)));
  assertEquals((await events()).map((x: any) => x.legacy_state), ["done", "sending"]);
  flags.rpcFail.clear(); await due();
  assertEquals((await drain()).json.legacy, {});
  assertEquals([(await events()).map((x: any) => [x.legacy_state, x.legacy_note]), legacyCalls, (await report() as any).legacy_unconfirmed], [[["done", "ok"], ["ambiguous", "sem_confirmacao"]], 2, 1]);
});

t("receptor responde 200 sem gravar: a linha não fecha; o 200 não vale nada", async () => {
  flags.recv = "lie";
  await go(ev("inst_a", msg("F1")));
  await due(); assertEquals((await drain()).json.states, { pending: 1 });
  const r = (await rows())[0]; assert(r.status === "pending" && r.envelope && r.last_note === "ok");
  assertEquals((await report() as any).unresolved, 1);
  flags.recv = "ok"; await due(); assertEquals((await drain()).json.states, { delivered: 1 });
});

t("monitoramento: desligado NO INGRESSO é exclusão com evidência; desligado DEPOIS de receber vai para quarentena com o conteúdo", async () => {
  const g = (await admin`insert into public.wa_groups (group_jid, name) values (${G}, 'Grupo sintético') returning id`)[0].id;
  await admin`insert into public.sentinela_config (group_id, monitoring_active) values (${g}, false)`;
  assertEquals((await go(ev("inst_a", msg("O1")))).json.counts, { excluded: 1 });
  let r = await rows();
  assertEquals([r[0].status, r[0].reason, r[0].envelope, r[0].snapshot.rule, r[0].snapshot.group_id, r[0].snapshot.monitoring_active, recvCalls], ["excluded", "monitoring_off_no_ingresso", null, "monitoring_off_no_ingresso", g, false, 0]);
  await admin`update public.sentinela_config set monitoring_active = true`;
  flags.recv = "500"; await go(ev("inst_a", msg("O2"))); flags.recv = "ok";
  await admin`update public.sentinela_config set monitoring_active = false`;                 // desligado depois de a mensagem chegar
  await due(); await drain();
  r = await rows();
  assertEquals([r[1].status, r[1].reason, r[1].envelope.data.key.id, await msgs()], ["quarantine", "monitoramento_desligado_apos_receber", "O2", []]);
  await admin`update public.sentinela_config set monitoring_active = true`;                  // voltou: a mesma mensagem reenviada passa a ser guardada
  assertEquals((await go(ev("inst_a", msg("O1")))).json.counts, { new: 1 });
  assertEquals([(await rows())[0].status, await msgs()], ["delivered", ["inst_a|O1"]]);
  const rep: any = await report(); assertEquals([rep.excluded, rep.quarantine_reasons], [0, { monitoramento_desligado_apos_receber: 1 }]);
});

t("configuração mudou depois de guardar (captura desligada ou instância desativada): quarentena com o conteúdo, sem reenvios inúteis", async () => {
  flags.recv = "500"; await go(ev("inst_b", msg("M1", D))); await go(ev("inst_a", msg("M2"))); flags.recv = "ok";
  await admin`update public.sentinela_instances set capture_direct = false where instance_name = 'inst_b'`;
  await admin`update public.sentinela_instances set active = false where instance_name = 'inst_a'`;
  await due(); const calls = recvCalls; assertEquals((await drain()).json.claimed, 0);
  assertEquals([(await rows()).map((x: any) => [x.status, x.reason, !!x.envelope]), recvCalls - calls], [Array(2).fill(["quarantine", "configuracao_mudou_apos_receber", true]), 0]);
});

t("instância ausente, desconhecida ou inativa: nunca vira smartdent_marketing; sem prova de inelegibilidade, guarda tudo em quarentena", async () => {
  assertEquals((await go({ ...ev(undefined, msg("I1")), instanceId: "3f0c1a52-0000-4000-8000-000000000000" })).json.counts, { held: 1 });
  assertEquals((await go(ev("instancia_nova", msg("I2")))).json.counts, { held: 1 });
  assertEquals((await go(ev("inst_off", msg("I3")))).json.counts, { excluded: 1 });
  const r = await rows();
  assertEquals(r.map((x: any) => [x.status, x.reason, x.canonical_instance, x.envelope?.data?.key?.id ?? null]), [["quarantine", "instancia_ausente", null, "I1"], ["quarantine", "instancia_desconhecida", null, "I2"], ["excluded", "instance_inactive", null, null]]);
  assertEquals([r[2].snapshot.rule, r[2].snapshot.inactive_matches, await msgs(), recvCalls, legacyCalls, await leaked()], ["instance_inactive", 1, [], 0, 3, 0]);
  assertEquals(await rpc("sentinela_buffer_release", { p_id: Number(r[0].id), p_note: "x" }, 6000), false); // sem instância confirmada não há entrega
});

t("sem JID, sem ID, formato desconhecido e aviso sem nome de evento: a válida do lote fica protegida; o resto é guardado, não liberado", async () => {
  const a = await go(ev("inst_a", [msg("V1"), msg(null), msg("J1", null), { foo: 1, remoteJid: G, id: "X1" }]));
  assertEquals(a.json.counts, { new: 2, held: 2 });
  let r = await rows();
  assertEquals(r.map((x: any) => [x.message_id, x.status, x.reason]), [["V1", "delivered", null], [null, "delivered", null], ["J1", "quarantine", "sem_jid"], ["X1", "quarantine", "formato_desconhecido"]]);
  assert(r[2].envelope.data.key.id === "J1" && r[3].envelope.data.foo === 1);
  assertEquals((await go(ev("inst_a", msg("V2"), undefined))).json.counts, { new: 1 });      // sem "event": o receptor trata como mensagem
  flags.recv = "500"; await go(ev("inst_a", msg(null, G, { outra: 1 }))); flags.recv = "ok";
  for (let i = 0; i < 5; i++) { await due(); await drain(); }
  r = await rows();
  assertEquals([r[5].status, r[5].reason, r[5].sends, r[5].envelope.data.message.outra], ["quarantine", "sem_id_nao_confirmada", 1, 1]); // sem ID nunca é reenviada sozinha
  assertEquals(await msgs(), ["inst_a|V1", "inst_a|V2", "inst_a|∅"]);
  assertEquals(await rpc("sentinela_buffer_release", { p_id: Number(r[5].id), p_note: "liberado_pelo_operador" }, 6000), true);
  assertEquals((await drain()).json.states, { delivered: 1 });
});

t("o que o receptor ignora pelo nome do evento segue como hoje (inclui o formato Evolution GO); enviada por mim e captura desligada ficam como exclusão com evidência", async () => {
  for (const b of [ev("inst_a", { state: "open" }, "connection.update"), ev("inst_a", msg("S1"), "send.message"), { event: "Message", instanceName: "inst_a", data: { Info: { Chat: G, ID: "GO1", IsGroup: true }, Text: "x" }, apikey: INSTANCE_KEY }])
    assertEquals((await go(b)).json, { ok: true, mode: "passthrough", reason: "not_message_event" });
  assertEquals([(await rows()).length, (await events()).length, legacyCalls, recvCalls, await msgs()], [0, 0, 3, 3, []]);
  const mine = { ...msg("F1"), key: { remoteJid: G, id: "F1", fromMe: true } };
  assertEquals((await go(ev("inst_a", [mine, msg("D9", D), msg("B1", "status@broadcast"), { ...msg("F2"), key: { remoteJid: G, id: "F2", fromMe: "sim" } }]))).json.counts, { excluded: 3, held: 1 });
  const r = await rows();
  assertEquals(r.map((x: any) => [x.message_id, x.status, x.reason, !!x.envelope, x.snapshot?.rule ?? null]), [["F1", "excluded", "from_me", false, "from_me"], ["D9", "excluded", "direct_capture_off", false, "direct_capture_off"], ["B1", "excluded", "direct_capture_off", false, "direct_capture_off"], ["F2", "quarantine", "from_me_nao_confirmado", true, null]]);
  assertEquals((await go(ev("inst_b", msg("B2", "status@broadcast")))).json.counts, { excluded: 1 });
  assertEquals([recvCalls, (await report() as any).excluded_reasons], [3, { from_me: 1, direct_capture_off: 2, not_supported_jid: 1 }]);
});

t("corpo que não é JSON, corpo com chave à vista e caractere que o banco não aceita: guardados em quarentena, nunca liberados em silêncio", async () => {
  const h = { apikey: INSTANCE_KEY };
  assertEquals((await sendRaw("isto não é json", h)).json.counts, { held: 1 });
  assertEquals((await sendRaw("token=SEGREDO-EM-TEXTO", h)).json.counts, { held: 1 });
  assertEquals((await send(ev("inst_a", msg("N1", G, { conversation: "a\u0000b" })))).json.counts, { held: 1 });
  await idle();
  const r = await rows();
  assertEquals(r.map((x: any) => [x.status, x.reason, x.envelope.unreadable, x.envelope.content_kept ?? true]), [["quarantine", "corpo_ilegivel", true, true], ["quarantine", "corpo_ilegivel_com_chave", true, false], ["quarantine", "caractere_nao_aceito", true, true]]);
  assertEquals(new TextDecoder().decode(Uint8Array.from(atob(r[0].envelope.raw_b64), (c) => c.charCodeAt(0))), "isto não é json");
  assert(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(r[2].envelope.raw_b64), (c) => c.charCodeAt(0)))).data.message.conversation === "a\u0000b");
  assertEquals([await leaked(), legacyCalls, recvCalls, (await sendRaw("   ", h)).json.reason], [0, 3, 0, "empty_body"]);
});

t("origem: sem prova nada entra na fila (segue como hoje); chave da instância e chave aceita pelo servidor entram, sem serem guardadas; o banco recusa origem não comprovada", async () => {
  const noKey = ({ apikey: _k, ...rest }: any) => rest;
  const a = await go(noKey(ev("inst_a", msg("A1"))));
  assertEquals([a.json, (await rows()).length, (await events()).length, logs.includes("candidato_sem_prova")], [{ ok: true, mode: "passthrough", reason: "origem_nao_comprovada" }, 0, 0, true]);
  assertEquals(await msgs(), ["inst_a|A1"]);                                                // comportamento atual de produção, inalterado
  const b = await go({ ...ev("inst_a", msg("A2")), apikey: "CHAVE-ERRADA-0000000000" });
  assertEquals([b.json.mode, (await rows()).length, evoChecks >= 1], ["passthrough", 0, true]);
  assertEquals((await go({ ...ev("inst_a", msg("A3")), apikey: SERVER_OK_KEY })).json.counts, { new: 1 });
  assertEquals((await go(noKey(ev("inst_a", msg("A4"))))).json.mode, "passthrough");
  assertEquals((await send(noKey(ev("inst_a", msg("A5"))), { Authorization: `Bearer ${SERVICE_KEY}` })).json.counts, { new: 1 }); await idle();
  assertEquals([(await rows()).map((x: any) => [x.message_id, x.proof]), await leaked()], [[["A3", "instance_verified"], ["A5", "service"]], 0]);
  flags.proofDown = true; const calls = legacyCalls;
  assertEquals([(await send(ev("inst_a", msg("A6")))).status, legacyCalls - calls], [503, 0]); flags.proofDown = false;
  for (const proof of ["none", "qualquer", null]) {
    let code = ""; try { await rpc("sentinela_buffer_enqueue", { p_body: { event: "messages.upsert" }, p_items: [{ envelope: { data: msg("Z") } }], p_proof: proof }, 6000); } catch (e) { code = (e as any).code; }
    assertEquals(code, "42501");
  }
});

t("visitante e usuário comum não gravam, não leem e não chamam a fila (REST real e SQL); a rota de reenvio exige a chave de serviço", async () => {
  assertEquals([(await drain("")).status, (await drain("errada")).status, (await drain(ANON_KEY)).status, (await drain(SERVICE_KEY + "x")).status, (await drain()).status], [401, 401, 401, 401, 200]);
  for (const key of [ANON_KEY, await jwt("authenticated"), ""]) {
    const h: Record<string, string> = { "Content-Type": "application/json", ...(key ? { apikey: key, Authorization: `Bearer ${key}` } : {}) };
    const calls = [
      fetch(`${BASE}/rest/v1/rpc/sentinela_buffer_enqueue`, { method: "POST", headers: h, body: JSON.stringify({ p_body: { event: "messages.upsert" }, p_items: [{ envelope: { data: msg("Z") } }], p_proof: "service" }) }),
      fetch(`${BASE}/rest/v1/rpc/sentinela_buffer_report`, { method: "POST", headers: h, body: "{}" }),
      fetch(`${BASE}/rest/v1/rpc/sentinela_buffer_claim`, { method: "POST", headers: h, body: "{}" }),
      fetch(`${BASE}/rest/v1/sentinela_ingest_buffer?select=id`, { headers: h }),
      fetch(`${BASE}/rest/v1/sentinela_ingest_event?select=id`, { headers: h }),
      fetch(`${BASE}/rest/v1/sentinela_ingest_buffer`, { method: "POST", headers: h, body: JSON.stringify({ content_sha: "x", proof: "service", envelope: {} }) }),
    ];
    for (const r of await Promise.all(calls)) { await r.body?.cancel(); assert([401, 403].includes(r.status), `recusado, veio ${r.status}`); }
  }
  for (const role of ["anon", "authenticated"]) {
    for (const q of ["select count(*) from public.sentinela_ingest_buffer", "select count(*) from public.sentinela_ingest_event", "select public.sentinela_buffer_report()", "select * from public.sentinela_buffer_claim(1, 1)", "select * from public.sentinela_buffer_legacy_claim(1, 1)", "select public.sentinela_buffer_legacy_release(1, 'x')", "select public.sentinela_buffer_release(1, 'x')", "select public.sentinela_buffer_prune()", "select public.sentinela_buffer_begin('{}', '{}')"]) {
      let denied = false;
      try { await admin.begin(async (tx) => { await tx.unsafe(`set local role ${role}`); await tx.unsafe(q); }); } catch (e) { denied = (e as any).code === "42501"; }
      assert(denied, `${role} deveria ser recusado: ${q}`);
    }
  }
  assertEquals((await admin`select count(*)::int c from pg_class where relname in ('sentinela_ingest_buffer','sentinela_ingest_event') and relrowsecurity`)[0].c, 2);
  assertEquals([(await rows()).length, (await events()).length], [0, 0]);
});

t("chave liga/desliga: só 'desligado' lido com sucesso volta ao caminho atual; linha ausente mantém a proteção; fila indisponível responde 503 sem acionar leads", async () => {
  await admin`update public.sentinela_archive_control set value = '{"enabled": false}' where key = 'ingest_buffer'`;
  assertEquals([(await go(ev("inst_a", msg("E1")))).json, (await rows()).length, (await events()).length, await msgs()], [{ ok: true, mode: "passthrough", reason: "buffer_off" }, 0, 0, ["inst_a|E1"]]);
  await admin`delete from public.sentinela_archive_control where key = 'ingest_buffer'`;
  assertEquals((await go(ev("inst_a", msg("E2")))).json.counts, { new: 1 });
  flags.rpcFail.add("*"); const calls = [legacyCalls, recvCalls];
  const a = await send(ev("inst_a", msg("E3")));
  assertEquals([a.status, a.json, legacyCalls, recvCalls], [503, { ok: false, retry: true }, ...calls]);
  flags.rpcFail.clear();
  assertEquals((await go(ev("inst_a", msg("E3")))).json.counts, { new: 1 });                 // a repetição do provedor conclui uma vez só
  assertEquals(await msgs(), ["inst_a|E1", "inst_a|E2", "inst_a|E3"]);
});

t("mesmo ID com conteúdo diferente (mídia que chegou depois): variante preservada em quarentena; conteúdo já coberto fecha", async () => {
  await go(ev("inst_a", msg("K1", G, { extra: "a" })));
  await go(ev("inst_a", msg("K1", G, { extra: "a", base64: "TUlESUE=" })));
  await go(ev("inst_a", msg("K1")));
  const r = await rows();
  assertEquals(r.map((x: any) => [x.status, x.reason, x.verified_how]), [["delivered", null, "exact"], ["quarantine", "variante_de_conteudo", null], ["delivered", null, "covered"]]);
  assertEquals([r[1].envelope.data.message.base64, await msgs()], ["TUlESUE=", ["inst_a|K1"]]);
  await go({ ...ev("inst_a", msg("K1", G, { extra: "a", base64: "TUlESUE=" })), date_time: "2026-12-31T00:00:09Z" }); // a variante repetida não cria outra linha
  assertEquals([(await rows()).length, (await report() as any).quarantine_reasons], [3, { variante_de_conteudo: 1 }]);
});

t("mesmo ID em outra instância ou em outra conversa não conta como gravado; nomes que colidem não são desempatados", async () => {
  await go(ev("inst_a", msg("Z1"))); await go(ev("inst_b", msg("Z1")));
  assertEquals(await msgs(), ["inst_a|Z1", "inst_b|Z1"]);
  await go(ev("inst_a", msg("Z1", "120363999999999999@g.us")));
  assertEquals((await rows()).map((x: any) => [x.status, x.reason]), [["delivered", null], ["delivered", null], ["quarantine", "variante_de_conteudo"]]);
  await admin`insert into public.sentinela_instances (instance_name, active, capture_groups, capture_direct) values ('Inst A', true, true, true)`;
  const calls = recvCalls;
  assertEquals((await go(ev("inst_a", msg("A1")))).json.counts, { held: 1 });
  const r = (await rows())[3]; assertEquals([r.status, r.reason, r.canonical_instance, r.envelope.data.key.id, recvCalls - calls], ["quarantine", "instancia_ambigua", null, "A1", 0]);
});

t("limite da fila é atômico: lote que não cabe não grava nada (nem o aviso); avisos simultâneos não passam do limite", async () => {
  flags.recv = "500"; flags.maxBytes = 900;
  assertEquals((await send(ev("inst_a", [msg("B1"), msg("B2"), msg("B3")]))).status, 503);
  assertEquals([(await rows()).length, (await events()).length, legacyCalls], [0, 0, 0]);
  flags.maxBytes = 1073741824; flags.maxRows = 3;
  const res = await Promise.all(Array.from({ length: 10 }, (_, i) => send(ev("inst_a", msg(`N${i}`))))); await idle();
  assertEquals([res.filter((r) => r.status === 200).length, res.filter((r) => r.status === 503).length, (await rows()).length, legacyCalls], [3, 7, 3, 3]);
});

t("duas rotinas de reenvio ao mesmo tempo e reserva vencida: cada mensagem é entregue uma vez; reserva antiga não age mais", async () => {
  flags.recv = "500";
  await go(ev("inst_a", Array.from({ length: 8 }, (_, i) => msg(`S${i}`))));
  flags.recv = "ok"; recvHits.clear(); await due();
  const [a, b] = await Promise.all([drain(), drain()]);
  assertEquals([a.json.claimed + b.json.claimed, [...recvHits.values()], (await msgs()).length, (await report() as any).unresolved], [8, Array(8).fill(1), 8, 0]);
  flags.rpcFail.add("sentinela_buffer_begin"); const q = await send(ev("inst_a", msg("W1"))); await idle(); flags.rpcFail.clear();
  const row = (await admin`select id, lease_token from public.sentinela_ingest_buffer where message_id = 'W1'`)[0];
  await due();
  const claimed: any[] = await rpc("sentinela_buffer_claim", { p_limit: 5 }, 6000);
  assertEquals([q.status, claimed.length, await rpc("sentinela_buffer_settle", { p_id: Number(row.id), p_token: row.lease_token, p_note: "ok" }, 6000)], [200, 1, "ignored"]);
});

t("limite de tentativas: fica dead com o conteúdo; só decisão explícita devolve à fila; a limpeza nunca remove o que está aberto ou sem confirmação", async () => {
  flags.recv = "500"; await go(ev("inst_a", msg("E1"))); await go(ev("inst_a", msg("E2"))); flags.legacy = "500"; await go(ev("inst_a", msg("E3")));
  await admin`update public.sentinela_ingest_buffer set attempts = 59 where message_id = 'E1'`;
  flags.recv = "lie"; flags.legacy = "ok"; await due(); await drain(); flags.recv = "ok";
  let r = await rows();
  assertEquals(r.map((x: any) => [x.message_id, x.status, x.reason, !!x.envelope]), [["E1", "dead", "limite_de_tentativas", true], ["E2", "pending", null, true], ["E3", "pending", null, true]]);
  await due(); await drain();
  await admin`update public.sentinela_ingest_buffer set settled_at = now() - interval '8 days' where status = 'delivered'`;
  await admin`update public.sentinela_ingest_event set legacy_at = now() - interval '8 days', received_at = now() - interval '8 days'`;
  assertEquals(await rpc("sentinela_buffer_prune", {}, 6000), 3);                             // 2 linhas entregues + 1 aviso concluído sem linha aberta
  r = await rows(); assertEquals(r.map((x: any) => [x.message_id, x.status]), [["E1", "dead"]]);
  assertEquals((await events()).map((x: any) => x.legacy_state), ["done", "ambiguous"]);     // aviso da linha aberta e aviso ambíguo ficam
  assertEquals(await rpc("sentinela_buffer_release", { p_id: Number(r[0].id), p_note: "liberado_pelo_operador" }, 6000), true);
  assertEquals((await drain()).json.states, { delivered: 1 });
});

t("conferência aponta mensagem entregue que deixou de existir e notas com texto livre são recusadas", async () => {
  await go(ev("inst_a", msg("H1")));
  await admin`delete from public.sentinela_group_messages where message_id = 'H1'`; // só no banco descartável
  assertEquals((await report() as any).delivered_now_missing, 1);
  assertEquals((await admin`select public.sentinela_buffer_note('erro: Bearer abc.def SEGREDO') r`)[0].r, "nota_invalida");
});

Deno.test({ name: "encerra", sanitizeOps: false, sanitizeResources: false, fn: async () => {
  await idle(); for (const m of measures) console.log(`MEDIDA ${m}`);
  await Promise.all([router.shutdown(), fanout.shutdown()]); await admin.end();
} });
