// ESTÁGIO: como o encaminhador da Evolution ficaria com a proteção ligada. Não é importado por nenhuma função publicada.
// Ordem: (1) lê o aviso; (2) confere a origem com a MESMA regra de hoje (`evolutionProof`); (3) guarda na fila numa única chamada
// ao banco; (4) responde 200 na hora; (5) em segundo plano, e em paralelo, aciona o caminho de leads (uma vez, com reserva) e
// entrega ao receptor do Sentinela. Sem origem comprovada nada é gravado na fila: o aviso segue exatamente como hoje.
// O protocolo de produção não muda: mesma URL, mesmos campos, mesmo 200. Só a rota de reenvio (`?drain=1`) exige a chave de serviço.
// deno-lint-ignore-file no-explicit-any
import { Item, Plan, planEvent, pool, unreadable } from "./buffer.ts";

export type Rpc = (fn: string, args: Record<string, unknown>, timeoutMs: number) => Promise<any>;
export type FanoutCfg = {
  serviceKey: string; receiverUrl: string; legacyUrl: string; rpc: Rpc;
  /** A mesma função que os handlers publicados usam. "none" = origem não comprovada. */
  proofOf: (req: Request, body: any) => Promise<string>;
  /** Mantém o trabalho vivo depois da resposta (em produção: EdgeRuntime.waitUntil). */
  background: (p: Promise<unknown>) => void;
  /** Trabalho que o encaminhador atual já faz em segundo plano (captura imediata). Não muda. */
  extra?: (rawBody: string) => Promise<unknown>;
  deliverTimeoutMs?: number; legacyTimeoutMs?: number; rpcTimeoutMs?: number; concurrency?: number; budgetMs?: number;
  log?: (level: "warning" | "error", code: string, counts?: Record<string, unknown>) => void;
};

const same = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function makeFanout(cfg: FanoutCfg) {
  const T = { deliver: cfg.deliverTimeoutMs ?? 15_000, legacy: cfg.legacyTimeoutMs ?? 15_000, rpc: cfg.rpcTimeoutMs ?? 8_000, n: cfg.concurrency ?? 4, budget: cfg.budgetMs ?? 40_000 };
  const post = async (url: string, body: string, ms: number): Promise<string> => {
    try {
      const r = await fetch(url, { method: "POST", body, signal: AbortSignal.timeout(ms),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.serviceKey}`, apikey: cfg.serviceKey } });
      await r.body?.cancel();
      return r.ok ? "ok" : `http_${r.status}`;
    } catch (e) { return (e as any)?.name === "TimeoutError" ? "timeout" : "rede"; }
  };
  /** O handler legado responde 200 até quando engole um erro no meio do trabalho: esse 200 não é confirmação. */
  const postLegacy = async (body: string): Promise<string> => {
    try {
      const r = await fetch(cfg.legacyUrl, { method: "POST", body, signal: AbortSignal.timeout(T.legacy),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.serviceKey}`, apikey: cfg.serviceKey } });
      const text = await r.text();
      if (!r.ok) return `http_${r.status}`;
      let handled: unknown; try { handled = JSON.parse(text)?.handled; } catch { return "resposta_ilegivel"; }
      return handled === "error_suppressed" ? "erro_suprimido" : "ok";
    } catch (e) { return (e as any)?.name === "TimeoutError" ? "timeout" : "rede"; }
  };
  const rpc = (fn: string, args: Record<string, unknown>) => cfg.rpc(fn, args, T.rpc);

  /** Exatamente o comportamento atual: os dois destinos em paralelo, sempre 200. */
  const passthrough = async (rawBody: string, reason: string) => {
    const [legacy, sentinela] = await Promise.all([post(cfg.legacyUrl, rawBody, T.legacy), post(cfg.receiverUrl, rawBody, T.deliver)]);
    if (legacy !== "ok" || sentinela !== "ok") cfg.log?.("warning", "fanout_target_failed", { legacy, sentinela });
    return json(200, { ok: true, mode: "passthrough", reason });
  };

  /** Caminho de leads: só quem tem a reserva envia, e marca "saiu" antes de sair. Resultado sem confirmação clara fica ambíguo no banco. */
  const legacyOnce = async (eventId: number, token: string, payload: string): Promise<string> => {
    let began = false;
    try { began = (await rpc("sentinela_buffer_legacy_begin", { p_event_id: eventId, p_token: token })) === true; }
    catch { return "inicio_nao_registrado"; }        // não saiu: a rotina de reenvio faz o primeiro envio depois
    if (!began) return "sem_reserva";
    const code = await postLegacy(payload);
    try { await rpc("sentinela_buffer_legacy_finish", { p_event_id: eventId, p_token: token, p_code: code }); }
    catch { cfg.log?.("warning", "legacy_sem_registro_do_resultado"); } // fica "sending": vira ambíguo, sem reenvio automático
    if (code !== "ok") cfg.log?.("warning", "legacy_ambiguo", { code });
    return code;
  };

  /** Entrega ao receptor em paralelo limitado; quem fecha cada linha é o banco. O que não começar dentro do orçamento fica para o reenvio. */
  const deliverRows = async (rows: { id: number; lease_token: string; envelope: any }[], counted: boolean) => {
    const states: Record<string, number> = {};
    const bump = (s: string) => (states[s] = (states[s] ?? 0) + 1);
    if (!rows.length) return states;
    if (!counted) {
      let free = false;
      try { free = (await rpc("sentinela_buffer_begin", { p_ids: rows.map((r) => r.id), p_tokens: rows.map((r) => r.lease_token) })) === true; } catch { /* fica pendente */ }
      if (!free) { states.pending = rows.length; return states; }
    }
    const started = await pool(rows, T.n, T.budget, async (row) => {
      let state = "pending";
      try { state = await rpc("sentinela_buffer_settle", { p_id: row.id, p_token: row.lease_token, p_note: await post(cfg.receiverUrl, JSON.stringify(row.envelope), T.deliver) }); } catch { /* a reserva vence e a linha volta */ }
      bump(state);
    });
    if (started < rows.length) states.pending = (states.pending ?? 0) + rows.length - started;
    return states;
  };

  const drain = async (limit = 20) => {
    const rows: any[] = await rpc("sentinela_buffer_claim", { p_limit: limit });
    const [states, legacy] = await Promise.all([
      deliverRows(rows.map((r) => ({ id: Number(r.id), lease_token: r.lease_token, envelope: r.envelope })), true),
      (async () => {
        const out: Record<string, number> = {};
        const evs: any[] = await rpc("sentinela_buffer_legacy_claim", { p_limit: limit });
        await pool(evs, T.n, T.budget, async (e) => { const c = await legacyOnce(Number(e.id), e.legacy_token, JSON.stringify(e.body)); out[c] = (out[c] ?? 0) + 1; });
        return out;
      })(),
    ]);
    try { await rpc("sentinela_buffer_prune", {}); } catch { /* fica para a próxima rodada */ }
    return { claimed: rows.length, states, legacy };
  };

  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return json(405, { error: "method" });
    if (new URL(req.url).searchParams.get("drain") === "1") {
      const bearer = (req.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim();
      if (!same(bearer, cfg.serviceKey)) return json(401, { error: "unauthorized" });
      try { return json(200, { ok: true, ...(await drain()) }); }
      catch { cfg.log?.("error", "drain_falhou"); return json(500, { ok: false }); }
    }

    const rawBody = await req.text();
    let body: any = undefined;
    try { body = JSON.parse(rawBody); } catch { /* corpo ilegível: tratado abaixo */ }
    if (cfg.extra) cfg.background(cfg.extra(rawBody).catch(() => {}));

    const first = await planEvent(body, rawBody);
    if (!first.candidate) return passthrough(rawBody, first.reason);
    let plan: Plan & { candidate: true } = first;

    let proof = "none";
    try { proof = await cfg.proofOf(req, body); }
    catch { cfg.log?.("error", "prova_indisponivel"); return json(503, { ok: false, retry: true }); }
    // Sem origem comprovada a fila não aceita gravação: segue como hoje, sem proteção, e fica registrado.
    if (proof === "none") { cfg.log?.("warning", "candidato_sem_prova"); return passthrough(rawBody, "origem_nao_comprovada"); }

    const enqueue = (p: Plan & { candidate: true }) => rpc("sentinela_buffer_enqueue", { p_body: p.clean, p_items: p.items as Item[], p_proof: proof });
    let q: any;
    try { q = await enqueue(plan); }
    catch (e) {
      if ((e as any)?.code !== "22P05") { cfg.log?.("error", (e as any)?.code === "53400" ? "fila_cheia" : "fila_indisponivel"); return json(503, { ok: false, retry: true }); }
      // Caractere que o banco não aceita em JSON: guarda o aviso inteiro (sem chaves de acesso) em base64, em quarentena.
      try { plan = await unreadable(JSON.stringify(plan.clean), "caractere_nao_aceito", true); q = await enqueue(plan); }
      catch { cfg.log?.("error", "fila_indisponivel"); return json(503, { ok: false, retry: true }); }
    }
    if (q?.mode === "off") return passthrough(rawBody, "buffer_off");
    if (q?.mode !== "protected") { cfg.log?.("error", "fila_resposta_desconhecida"); return json(503, { ok: false, retry: true }); }

    // A partir daqui tudo está guardado. Resposta imediata; os dois destinos rodam em paralelo, fora da resposta.
    const items = plan.items;
    const fresh = (q.items as any[]).map((r, i) => ({ r, i })).filter(({ r }) => r.state === "new" && r.lease_token)
      .map(({ r, i }) => ({ id: Number(r.id), lease_token: r.lease_token as string, envelope: items[i].envelope }));
    const work = Promise.all([
      q.legacy_token ? legacyOnce(Number(q.event_id), q.legacy_token, rawBody) : Promise.resolve("skipped_replay"),
      deliverRows(fresh, false),
    ]).then(([legacy, states]) => {
      if (Object.keys(states).some((s) => s !== "delivered")) cfg.log?.("warning", "sentinela_pendente", states);
      return { legacy, states };
    }).catch(() => { cfg.log?.("warning", "trabalho_interrompido"); });
    cfg.background(work);

    const counts: Record<string, number> = {};
    for (const r of q.items as any[]) counts[r.state] = (counts[r.state] ?? 0) + 1;
    return json(200, { ok: true, mode: "protected", event: q.event_id, replay: q.replay, legacy: q.legacy_token ? "reserved" : "skipped_replay", counts });
  };
}
