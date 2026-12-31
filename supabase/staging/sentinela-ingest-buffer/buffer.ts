// ESTÁGIO (não importado por nenhuma função publicada): proteção da captura do Sentinela.
// O aviso é guardado numa fila durável ANTES de a Evolution receber "200". Se a tabela do Sentinela
// estiver bloqueada, lenta ou em erro, o aviso fica na fila e é reenviado ao receptor existente,
// que já ignora repetições por instância + ID da mensagem. Só o caminho do Sentinela é reenviado:
// o handler legado (caixa de entrada, leads, timeline, envios) nunca recebe reenvio desta fila.
// deno-lint-ignore-file no-explicit-any

export type InstanceCfg = { instance_name: string; capture_groups: boolean; capture_direct: boolean };
export const normalizeInstance = (s: string) => (s ?? "").toLowerCase().replace(/[\s_-]/g, "");
const MESSAGE_EVENT = /messages[._-]?upsert|MESSAGES_UPSERT|message[._-]?received/i; // igual ao receptor

/** Mesma leitura do receptor: evento, instância e lista de mensagens. */
export function readEvent(body: any): { event?: string; instance: string | null; messages: any[] } {
  const event: string | undefined = body?.event ?? body?.eventName ?? body?.type;
  const instance: string | null =
    (typeof body?.instance === "string" ? body.instance : body?.instance?.instanceName) ?? body?.instanceName ?? body?.sender ?? null;
  const data = body?.data ?? body;
  const messages: any[] = Array.isArray(data?.messages) ? data.messages : Array.isArray(data) ? data : data?.message || data?.key ? [data] : [body];
  return { event, instance, messages };
}

/** Regras do receptor que não dependem do banco: o que ele certamente ignoraria não entra na fila. */
export function capturable(cfg: InstanceCfg, raw: any): { ok: boolean; id: string | null } {
  const key = raw?.key ?? raw?.message?.key ?? {};
  const jid = key?.remoteJid ?? raw?.remoteJid ?? raw?.chatId ?? raw?.chat ?? raw?.from;
  if (!jid) return { ok: false, id: null };
  const group = String(jid).endsWith("@g.us");
  if (group ? !cfg.capture_groups : !cfg.capture_direct || !String(jid).includes("@s.whatsapp.net")) return { ok: false, id: null };
  if (key?.fromMe ?? raw?.fromMe ?? raw?.isFromMe) return { ok: false, id: null };
  const id = key?.id ?? raw?.messageId ?? raw?.id;
  return { ok: true, id: id == null || id === "" ? null : String(id) };
}

/** A chave da instância vem no corpo do aviso; ela nunca é gravada na fila. */
export function stripSecrets(body: any): any {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const { apikey: _a, apiKey: _b, token: _c, ...rest } = body;
  return rest;
}

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type Plan =
  | { buffer: false; reason: "not_message_event" | "instance_not_active" | "nothing_capturable" | "no_message_id" | "unparsed" }
  | { buffer: true; instance: string; eventKey: string; messageIds: string[]; payload: any };

export async function plan(body: any, instances: InstanceCfg[]): Promise<Plan> {
  if (!body || typeof body !== "object") return { buffer: false, reason: "unparsed" };
  const { event, instance, messages } = readEvent(body);
  if (event && !MESSAGE_EVENT.test(event)) return { buffer: false, reason: "not_message_event" };
  const cfg = instance ? instances.find((i) => normalizeInstance(i.instance_name) === normalizeInstance(instance)) : null;
  if (!cfg) return { buffer: false, reason: "instance_not_active" };
  const hits = messages.filter(Boolean).map((m) => capturable(cfg, m)).filter((c) => c.ok);
  if (!hits.length) return { buffer: false, reason: "nothing_capturable" };
  // Sem ID a repetição não é reconhecida pelo receptor: reenviar poderia duplicar. Segue pelo caminho de hoje.
  if (hits.some((h) => !h.id)) return { buffer: false, reason: "no_message_id" };
  const ids = [...new Set(hits.map((h) => h.id as string))].sort();
  return { buffer: true, instance: cfg.instance_name, eventKey: `m:${await sha256(ids.join("\n"))}`, messageIds: ids, payload: stripSecrets(body) };
}

export type Delivery = { ok: true; savedIds: string[]; skipped: number } | { ok: false; error: string };

/** Lê a resposta do receptor sem confiar no código 200: qualquer mensagem com erro mantém o aviso na fila. */
export function interpretReceiver(status: number, json: any, payload: any, instances: InstanceCfg[]): Delivery {
  if (status < 200 || status >= 300) return { ok: false, error: `http_${status}` };
  if (!json || typeof json !== "object") return { ok: false, error: "resposta_ilegivel" };
  if (json.error) return { ok: false, error: String(json.error).slice(0, 200) };
  const { instance, messages } = readEvent(payload);
  const cfg = instances.find((i) => normalizeInstance(i.instance_name) === normalizeInstance(instance ?? ""));
  // "Ignorado" só vale quando confere com as regras daqui; o receptor pode ignorar por ter lido mal a própria configuração.
  if (json.skipped) return cfg ? { ok: false, error: `ignorado_indevido: ${String(json.skipped).slice(0, 60)}` } : { ok: true, savedIds: [], skipped: 1 };
  if (!Array.isArray(json.results)) return { ok: false, error: "resposta_sem_resultados" };
  const list = messages.filter(Boolean);
  if (json.results.length !== list.length) return { ok: false, error: "resultado_incompleto" };
  const failed = json.results.find((r: any) => r?.error || (!r?.saved && !r?.skipped));
  if (failed) return { ok: false, error: String(failed?.error ?? "resultado_desconhecido").slice(0, 200) };
  const wrong = json.results.find((r: any, i: number) => r?.skipped && r.skipped !== "monitoring_off" && cfg && capturable(cfg, list[i]).ok);
  if (wrong) return { ok: false, error: `ignorado_indevido: ${String(wrong.skipped).slice(0, 60)}` };
  const savedIds: string[] = [];
  let skipped = 0;
  json.results.forEach((r: any, i: number) => {
    const id = cfg ? capturable(cfg, list[i]).id : null;
    if (r.saved && id) savedIds.push(id); else skipped++;
  });
  return { ok: true, savedIds: [...new Set(savedIds)], skipped };
}

export type Deps = {
  enabled: () => Promise<boolean>;
  instances: () => Promise<InstanceCfg[]>;
  enqueue: (p: { instance: string; eventKey: string; messageIds: string[]; payload: any; proof: string }) => Promise<{ id: number; state: "new" | "duplicate" | "already_delivered"; lease_token?: string }>;
  /** Entrega ao receptor existente do Sentinela; lança em timeout ou falha de rede. */
  deliver: (payload: any) => Promise<{ status: number; json: any }>;
  done: (id: number, token: string, savedIds: string[], skipped: number) => Promise<boolean>;
  fail: (id: number, token: string, error: string) => Promise<string>;
  claim: (limit: number) => Promise<{ id: number; payload: any; lease_token: string }[]>;
  /** Remove comprovantes de entregas confirmadas e antigas (nunca pendentes). */
  prune?: () => Promise<number>;
};

async function tryDeliver(d: Deps, payload: any, instances: InstanceCfg[]): Promise<Delivery> {
  try {
    const r = await d.deliver(payload);
    return interpretReceiver(r.status, r.json, payload, instances);
  } catch (e) {
    return { ok: false, error: `entrega: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200) };
  }
}

export type Ack = {
  /** 200 só quando o aviso está guardado ou comprovadamente salvo; 503 faz a Evolution reenviar. */
  status: 200 | 503;
  /** true: o chamador segue o fan-out de hoje para o handler legado (e, em "passthrough", também para o Sentinela). */
  legacy: boolean;
  mode: "passthrough" | "buffered" | "buffered_pending" | "duplicate" | "direct" | "refused";
  reason?: string;
};

/** Decide a resposta à Evolution para um aviso. Nunca confirma um aviso do Sentinela que não esteja guardado ou salvo. */
export async function ingest(d: Deps, body: any, proof = "none"): Promise<Ack> {
  // Falha ao ler a chave liga/desliga não vira "desligado": o aviso segue protegido (fila, entrega comprovada ou 503).
  let on = true;
  try { on = await d.enabled(); } catch { on = true; }
  if (!on) return { status: 200, legacy: true, mode: "passthrough", reason: "buffer_off" };
  let instances: InstanceCfg[];
  let p: Plan;
  try { instances = await d.instances(); p = await plan(body, instances); }
  catch (e) { return { status: 503, legacy: false, mode: "refused", reason: `config: ${String(e).slice(0, 120)}` }; }
  if (!p.buffer) return { status: 200, legacy: true, mode: "passthrough", reason: p.reason };

  let q: Awaited<ReturnType<Deps["enqueue"]>>;
  try {
    q = await d.enqueue({ instance: p.instance, eventKey: p.eventKey, messageIds: p.messageIds, payload: p.payload, proof });
  } catch (e) {
    // Fila indisponível: só confirma se o receptor comprovar que salvou agora. O legado espera o reenvio para não receber duas vezes.
    const direct = await tryDeliver(d, p.payload, instances);
    return direct.ok
      ? { status: 200, legacy: true, mode: "direct" }
      : { status: 503, legacy: false, mode: "refused", reason: `fila: ${String(e).slice(0, 120)} | ${direct.error}` };
  }
  if (q.state !== "new" || !q.lease_token) return { status: 200, legacy: true, mode: "duplicate" };

  const r = await tryDeliver(d, p.payload, instances);
  try {
    if (r.ok) { await d.done(q.id, q.lease_token, r.savedIds, r.skipped); return { status: 200, legacy: true, mode: "buffered" }; }
    await d.fail(q.id, q.lease_token, r.error);
  } catch { /* o aviso continua na fila; a reserva vence e a rotina de reenvio conclui */ }
  return { status: 200, legacy: true, mode: r.ok ? "buffered" : "buffered_pending", reason: r.ok ? undefined : r.error };
}

/** Uma rodada de reenvio: pega avisos pendentes, entrega ao receptor e confirma ou devolve à fila. */
export async function drainOnce(d: Deps, limit = 10, budgetMs = 40_000, now: () => number = Date.now) {
  const out = { claimed: 0, delivered: 0, failed: 0, lost_lease: 0 };
  const start = now();
  const instances = await d.instances();
  const rows = await d.claim(limit);
  out.claimed = rows.length;
  for (const row of rows) {
    if (now() - start > budgetMs) break; // o restante fica reservado até a reserva vencer e volta sozinho
    const r = await tryDeliver(d, row.payload, instances);
    if (r.ok) { (await d.done(row.id, row.lease_token, r.savedIds, r.skipped)) ? out.delivered++ : out.lost_lease++; }
    else { await d.fail(row.id, row.lease_token, r.error); out.failed++; }
  }
  try { await d.prune?.(); } catch { /* limpeza fica para a próxima rodada */ }
  return out;
}
