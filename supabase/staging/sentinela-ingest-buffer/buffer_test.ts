// Testes sintéticos: nenhum dado real, nenhuma chamada de rede, nenhum acesso ao banco do projeto.
// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { Deps, drainOnce, ingest, InstanceCfg, interpretReceiver, normalizeInstance, plan, stripSecrets } from "./buffer.ts";

const INST: InstanceCfg[] = [
  { instance_name: "inst_a", capture_groups: true, capture_direct: false },
  { instance_name: "inst_b", capture_groups: true, capture_direct: true },
];
const msg = (id: string | null, jid = "1203630000@g.us", fromMe = false) => ({ key: { remoteJid: jid, id, fromMe, participant: "111@lid" }, message: { conversation: "x" }, pushName: "p" });
const ev = (instance: string, data: any, event = "messages.upsert") => ({ event, instance, data, apikey: "SEGREDO-DA-INSTANCIA", sender: "s" });

/** Fila e tabela do Sentinela em memória, com as mesmas regras do SQL (chave única, reserva, repetição ignorada). */
function world(opts: { enabled?: boolean } = {}) {
  const rows: any[] = []; const table = new Map<string, any>(); const legacyCalls: any[] = [];
  let seq = 0; let tok = 0;
  const w = {
    rows, table, legacyCalls, locked: false, enqueueDown: false, doneDown: false, deliveries: 0, clock: 0,
    receiver: (payload: any) => {
      w.deliveries++;
      if (w.locked) throw new Error("timeout 15000ms"); // tabela bloqueada: o receptor não responde a tempo
      const list = Array.isArray(payload.data) ? payload.data : [payload.data];
      const cfg = INST.find((i) => normalizeInstance(i.instance_name) === normalizeInstance(payload.instance))!;
      const results = list.map((m: any) => {
        if (m.key.fromMe) return { skipped: "from_me" };
        if (m.key.id === "ERR") return { error: "upsert failed" };
        table.set(`${cfg.instance_name}|${m.key.id}`, m); // repetição: mesma chave, uma linha só
        return { saved: true };
      });
      return { status: 200, json: { ok: true, count: results.length, saved: results.filter((r: any) => r.saved).length, results } };
    },
  };
  const deps: Deps = {
    enabled: () => Promise.resolve(opts.enabled ?? true),
    instances: () => Promise.resolve(INST),
    enqueue: (p) => {
      if (w.enqueueDown) return Promise.reject(new Error("banco indisponível"));
      const hit = rows.find((r) => r.instance === p.instance && r.eventKey === p.eventKey);
      if (hit) return Promise.resolve({ id: hit.id, state: hit.status === "delivered" ? "already_delivered" : "duplicate" });
      const row = { id: ++seq, ...p, status: "pending", attempts: 1, lease_token: `t${++tok}`, lease_until: w.clock + 60 };
      rows.push(row);
      return Promise.resolve({ id: row.id, state: "new", lease_token: row.lease_token });
    },
    deliver: (payload) => Promise.resolve().then(() => w.receiver(payload)),
    done: (id, token) => {
      if (w.doneDown) return Promise.reject(new Error("queda antes de confirmar"));
      const r = rows.find((x) => x.id === id && x.status === "pending" && x.lease_token === token);
      if (!r) return Promise.resolve(false);
      r.status = "delivered"; r.payload = null; r.lease_token = null; return Promise.resolve(true);
    },
    fail: (id, token, error) => {
      const r = rows.find((x) => x.id === id && x.status === "pending" && x.lease_token === token);
      if (!r) return Promise.resolve("ignored");
      r.lease_token = null; r.lease_until = null; r.last_error = error; return Promise.resolve("pending");
    },
    claim: (limit) => {
      const due = rows.filter((r) => r.status === "pending" && (!r.lease_until || r.lease_until < w.clock)).slice(0, limit);
      for (const r of due) { r.attempts++; r.lease_token = `t${++tok}`; r.lease_until = w.clock + 120; }
      return Promise.resolve(due.map((r) => ({ id: r.id, payload: r.payload, lease_token: r.lease_token })));
    },
  };
  return { w, deps };
}

Deno.test("outras rotas seguem como hoje: nada entra na fila", async () => {
  const { w, deps } = world();
  for (const b of [
    ev("inst_a", { state: "open" }, "connection.update"),
    ev("inst_a", msg("S1"), "send.message"),
    ev("inst_a", msg("D1", "5511999990000@s.whatsapp.net")),   // conversa individual com captura desligada
    ev("inst_a", msg("F1", "1203630000@g.us", true)),            // enviada pela própria instância
    ev("outra_instancia", msg("O1")),
    ev("inst_a", msg("B1", "status@broadcast")),
  ]) assertEquals(await ingest(deps, b), { status: 200, legacy: true, mode: "passthrough", reason: (await plan(b, INST) as any).reason });
  assertEquals(w.rows.length, 0); assertEquals(w.deliveries, 0);
});

Deno.test("proteção desligada: comportamento atual, sem fila", async () => {
  const { w, deps } = world({ enabled: false });
  assertEquals((await ingest(deps, ev("inst_a", msg("G1")))).mode, "passthrough");
  assertEquals(w.rows.length, 0);
});

Deno.test("grupo e conversa individual autorizada entram na fila; a chave da instância nunca é gravada", async () => {
  const { w, deps } = world();
  assertEquals((await ingest(deps, ev("inst_a", msg("G1")), "instance_key")).mode, "buffered");
  assertEquals((await ingest(deps, ev("inst_b", msg("D1", "5511999990000@s.whatsapp.net")))).mode, "buffered");
  assertEquals((await ingest(deps, ev("Inst-A", [msg("G2"), msg("G3")]))).mode, "buffered"); // apelido da instância e lote
  assertEquals(w.rows.map((r) => [r.instance, r.status, r.payload, r.proof]), [["inst_a", "delivered", null, "instance_key"], ["inst_b", "delivered", null, "none"], ["inst_a", "delivered", null, "none"]]);
  assertEquals(w.table.size, 4);
  const p: any = await plan(ev("inst_a", msg("G9")), INST);
  assert(!JSON.stringify(p.payload).includes("SEGREDO")); assertEquals(p.payload.data.key.participant, "111@lid"); // identidade e conteúdo preservados
  assertEquals(stripSecrets({ apiKey: "x", token: "y", a: 1 }), { a: 1 });
});

Deno.test("tabela bloqueada: confirma só depois de guardar, e o reenvio recupera tudo sem duplicar", async () => {
  const { w, deps } = world();
  w.locked = true;
  for (const id of ["L1", "L2", "L3"]) assertEquals(await ingest(deps, ev("inst_a", msg(id))), { status: 200, legacy: true, mode: "buffered_pending", reason: "entrega: timeout 15000ms" });
  assertEquals(w.table.size, 0); assertEquals(w.rows.filter((r) => r.status === "pending").length, 3);
  assertEquals(await drainOnce(deps), { claimed: 3, delivered: 0, failed: 3, lost_lease: 0 }); // ainda bloqueada
  w.locked = false;
  assertEquals(await drainOnce(deps), { claimed: 3, delivered: 3, failed: 0, lost_lease: 0 });
  assertEquals([...w.table.keys()].sort(), ["inst_a|L1", "inst_a|L2", "inst_a|L3"]);
  assertEquals(await drainOnce(deps), { claimed: 0, delivered: 0, failed: 0, lost_lease: 0 });
});

Deno.test("mesmo aviso repetido pela Evolution: uma linha na fila e uma mensagem na tabela", async () => {
  const { w, deps } = world();
  w.locked = true;
  await ingest(deps, ev("inst_a", msg("R1")));
  assertEquals((await ingest(deps, ev("inst_a", msg("R1")))).mode, "duplicate");
  w.locked = false; await drainOnce(deps);
  assertEquals((await ingest(deps, ev("inst_a", msg("R1")))).mode, "duplicate"); // já entregue
  assertEquals(w.rows.length, 1); assertEquals(w.table.size, 1);
});

Deno.test("queda depois de salvar e antes de confirmar: reenvio é ignorado pelo receptor e a fila fecha", async () => {
  const { w, deps } = world();
  w.doneDown = true;
  assertEquals((await ingest(deps, ev("inst_a", msg("C1")))).status, 200);
  assertEquals(w.rows[0].status, "pending"); assertEquals(w.table.size, 1);
  assertEquals((await drainOnce(deps)).claimed, 0); // reserva ainda válida: ninguém pega em paralelo
  w.doneDown = false; w.clock = 61;
  assertEquals(await drainOnce(deps), { claimed: 1, delivered: 1, failed: 0, lost_lease: 0 });
  assertEquals(w.table.size, 1);
});

Deno.test("fila indisponível: só confirma se o receptor comprovar; senão 503 e o legado espera o reenvio", async () => {
  const { w, deps } = world();
  w.enqueueDown = true;
  assertEquals(await ingest(deps, ev("inst_a", msg("X1"))), { status: 200, legacy: true, mode: "direct" });
  w.locked = true;
  const r = await ingest(deps, ev("inst_a", msg("X2")));
  assertEquals([r.status, r.legacy, r.mode], [503, false, "refused"]);
  w.enqueueDown = false; w.locked = false; // reenvio da Evolution
  assertEquals((await ingest(deps, ev("inst_a", msg("X2")))).mode, "buffered");
  assertEquals(w.table.size, 2);
});

Deno.test("resposta 200 com erro do receptor não confirma entrega", async () => {
  const { w, deps } = world();
  assertEquals((await ingest(deps, ev("inst_a", [msg("E1"), msg("ERR")]))).mode, "buffered_pending");
  assertEquals(w.rows[0].status, "pending");
  const pl = ev("inst_a", msg("Z1"));
  assertEquals(interpretReceiver(500, { error: "x" }, pl, INST).ok, false);
  assertEquals(interpretReceiver(401, { error: "Login necessário." }, pl, INST), { ok: false, error: "http_401" }); // acesso recusado mantém na fila
  assertEquals(interpretReceiver(200, { ok: true, results: [] }, pl, INST).ok, false);
  assertEquals(interpretReceiver(200, { ok: true, results: [{}] }, pl, INST).ok, false);
  assertEquals(interpretReceiver(200, "ok", pl, INST).ok, false);
  // o receptor leu mal a própria configuração e "ignorou": o aviso continua na fila
  assertEquals(interpretReceiver(200, { skipped: "instance_not_active" }, pl, INST).ok, false);
  assertEquals(interpretReceiver(200, { ok: true, results: [{ skipped: "direct_capture_off" }] }, ev("inst_b", msg("Z2", "5511999990000@s.whatsapp.net")), INST).ok, false);
  assertEquals(interpretReceiver(200, { ok: true, results: [{ skipped: "groups_capture_off" }] }, pl, INST).ok, false);
  // instância que deixou de estar ativa depois de guardada: fecha sem salvar
  assertEquals(interpretReceiver(200, { skipped: "instance_not_active" }, pl, []), { ok: true, savedIds: [], skipped: 1 });
  // lote misto: a enviada pela própria instância é ignorada de forma legítima
  assertEquals(interpretReceiver(200, { ok: true, results: [{ saved: true }, { skipped: "from_me" }] }, ev("inst_a", [msg("Z3"), msg("Z4", "1203630000@g.us", true)]), INST), { ok: true, savedIds: ["Z3"], skipped: 1 });
  assertEquals(interpretReceiver(200, { ok: true, results: [{ skipped: "monitoring_off" }] }, pl, INST), { ok: true, savedIds: [], skipped: 1 });
  assertEquals(interpretReceiver(200, { ok: true, results: [{ saved: true }] }, pl, INST), { ok: true, savedIds: ["Z1"], skipped: 0 });
});

Deno.test("mensagem sem ID não entra na fila (reenvio poderia duplicar)", async () => {
  assertEquals(await plan(ev("inst_a", msg(null)), INST), { buffer: false, reason: "no_message_id" });
});

Deno.test("mesmo ID em instâncias diferentes são avisos diferentes; a chave não depende da ordem", async () => {
  const a: any = await plan(ev("inst_a", [msg("K1"), msg("K2")]), INST), b: any = await plan(ev("inst_a", [msg("K2"), msg("K1")]), INST), c: any = await plan(ev("inst_b", [msg("K1"), msg("K2")]), INST);
  assertEquals(a.eventKey, b.eventKey); assertEquals(a.eventKey, c.eventKey); assert(a.instance !== c.instance);
});

Deno.test("reenvio respeita o tempo da rodada", async () => {
  const { w, deps } = world();
  w.locked = true; for (const id of ["T1", "T2", "T3"]) await ingest(deps, ev("inst_a", msg(id)));
  w.locked = false; let t = 0;
  const r = await drainOnce(deps, 10, 100, () => (t += 60));
  assertEquals([r.claimed, r.delivered], [3, 1]);
});

Deno.test("falha ao ler a chave liga/desliga não libera confirmação sem guardar", async () => {
  const { w, deps } = world();
  deps.enabled = () => Promise.reject(new Error("timeout"));
  w.locked = true;
  assertEquals((await ingest(deps, ev("inst_a", msg("Q1")))).mode, "buffered_pending");
  w.enqueueDown = true;
  assertEquals((await ingest(deps, ev("inst_a", msg("Q2")))).status, 503);
  assertEquals(w.rows.length, 1);
});

Deno.test("a rodada de reenvio também limpa comprovantes antigos", async () => {
  const { deps } = world(); let n = 0;
  deps.prune = () => Promise.resolve(++n);
  await drainOnce(deps); assertEquals(n, 1);
});
