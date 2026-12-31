// ESTÁGIO: como o encaminhador da Evolution ficaria com a proteção ligada. Não é importado por nenhuma função publicada.
// A autenticação dos avisos não muda: o que hoje é encaminhado continua sendo; só a rota de reenvio (`?drain=1`) exige
// a chave de serviço. `captureNow` e o registro de saúde do encaminhador atual ficam como estão quando isto for ligado.
// deno-lint-ignore-file no-explicit-any
import { Deps, drainOnce, ingest, InstanceCfg } from "./buffer.ts";

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<any>;
export type FanoutCfg = {
  serviceKey: string; receiverUrl: string; legacyUrl: string; rpc: Rpc;
  enabled: () => Promise<boolean>; instances: () => Promise<InstanceCfg[]>;
  proofOf?: (req: Request, body: any) => Promise<string>;
  deliverTimeoutMs?: number; legacyTimeoutMs?: number; log?: (level: "warning" | "error", code: string, counts?: Record<string, unknown>) => void;
};

const same = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export function makeFanout(cfg: FanoutCfg) {
  const post = async (url: string, body: string, ms: number): Promise<string> => {
    try {
      const r = await fetch(url, { method: "POST", body, signal: AbortSignal.timeout(ms),
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.serviceKey}`, apikey: cfg.serviceKey } });
      await r.body?.cancel();
      return r.ok ? "ok" : `http_${r.status}`;
    } catch (e) { return (e as any)?.name === "TimeoutError" ? "timeout" : "rede"; }
  };
  const deps: Deps = {
    enabled: cfg.enabled, instances: cfg.instances,
    enqueue: (items, proof) => cfg.rpc("sentinela_buffer_enqueue", { p_items: items, p_proof: proof }),
    deliver: (envelope) => post(cfg.receiverUrl, JSON.stringify(envelope), cfg.deliverTimeoutMs ?? 15_000),
    settle: (id, token, note) => cfg.rpc("sentinela_buffer_settle", { p_id: id, p_token: token, p_note: note }),
    claim: (limit) => cfg.rpc("sentinela_buffer_claim", { p_limit: limit }),
    legacyDone: (ids) => cfg.rpc("sentinela_buffer_legacy_done", { p_ids: ids }),
    prune: () => cfg.rpc("sentinela_buffer_prune", {}),
  };

  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return json(405, { error: "method" });
    if (new URL(req.url).searchParams.get("drain") === "1") {
      const bearer = (req.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim();
      if (!same(bearer, cfg.serviceKey)) return json(401, { error: "unauthorized" });
      try { return json(200, { ok: true, ...(await drainOnce(deps)) }); }
      catch { cfg.log?.("error", "drain_falhou"); return json(500, { ok: false }); }
    }

    const rawBody = await req.text();
    let body: any = null;
    try { body = JSON.parse(rawBody); } catch { /* segue como hoje */ }
    const ack = await ingest(deps, body, cfg.proofOf ? await cfg.proofOf(req, body).catch(() => "none") : "none");

    if (ack.mode === "refused") { cfg.log?.("error", ack.reason); return json(503, { ok: false, retry: true }); }
    if (ack.mode === "passthrough") {
      // Exatamente o comportamento atual: os dois destinos, sempre 200.
      const [legacy, sentinela] = await Promise.all([post(cfg.legacyUrl, rawBody, cfg.legacyTimeoutMs ?? 15_000), post(cfg.receiverUrl, rawBody, cfg.deliverTimeoutMs ?? 15_000)]);
      if (legacy !== "ok" || sentinela !== "ok") cfg.log?.("warning", "fanout_target_failed", { legacy, sentinela });
      return json(200, { ok: true, mode: "passthrough" });
    }
    let legacy = "skipped_replay";
    if (ack.legacy) {
      legacy = await post(cfg.legacyUrl, rawBody, cfg.legacyTimeoutMs ?? 15_000);
      if (legacy === "ok") await deps.legacyDone(ack.ids).catch(() => cfg.log?.("warning", "legacy_done_falhou"));
      else cfg.log?.("warning", "fanout_target_failed", { legacy });
    }
    if (Object.keys(ack.states).some((s) => s !== "delivered" && s !== "duplicate" && s !== "excluded")) cfg.log?.("warning", "sentinela_pendente", ack.states);
    return json(200, { ok: true, mode: "protected", legacy, states: ack.states });
  };
}
