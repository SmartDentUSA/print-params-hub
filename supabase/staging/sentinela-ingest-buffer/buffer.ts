// ESTÁGIO (não importado por nenhuma função publicada): proteção da captura do Sentinela.
// Cada mensagem elegível é guardada numa fila durável ANTES de o provedor receber "200". Quem fecha uma linha é o
// banco, depois de conferir que a mensagem existe com a instância exata, o ID e o conteúdo; a resposta do receptor
// serve só para saber se a entrega chegou. O que não pode ser identificado sem adivinhar fica em quarentena, com o
// conteúdo guardado. Só o caminho do Sentinela é reenviado: o handler legado nunca recebe reenvio desta fila.
// deno-lint-ignore-file no-explicit-any

export type InstanceCfg = { instance_name: string; capture_groups: boolean; capture_direct: boolean };
export const normalizeInstance = (s: string) => (s ?? "").toLowerCase().replace(/[\s_-]/g, "");
const MESSAGE_EVENT = /messages[._-]?upsert|MESSAGES_UPSERT|message[._-]?received/i; // igual ao receptor
const RECEIVER_DEFAULT_INSTANCE = "smartdent_marketing"; // o receptor assume esta instância quando o aviso não traz nenhuma
const CREDENTIAL_KEYS = ["apikey", "apiKey", "api_key", "token", "authorization", "Authorization"];

const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
const without = (o: any) => Object.fromEntries(Object.entries(o).filter(([k]) => !CREDENTIAL_KEYS.includes(k)));

/** Remove as chaves de acesso conhecidas do aviso (topo e bloco `instance`). O conteúdo da mensagem não é tocado. */
export function stripCredentials(body: any): any {
  if (!isObj(body)) return body;
  const out: any = without(body);
  if (isObj(out.instance)) out.instance = without(out.instance);
  return out;
}

export const isMessageEvent = (body: any) => {
  const event = body?.event ?? body?.eventName ?? body?.type;
  return !event || MESSAGE_EVENT.test(String(event));
};

/** Mesma leitura do receptor: instância e lista de mensagens. */
export function readEvent(body: any): { instance: string; messages: any[] } {
  const instance: string =
    (typeof body?.instance === "string" ? body.instance : body?.instance?.instanceName) ?? body?.instanceName ?? body?.sender ?? RECEIVER_DEFAULT_INSTANCE;
  const data = body?.data ?? body;
  const messages: any[] = Array.isArray(data?.messages) ? data.messages : Array.isArray(data) ? data : data?.message || data?.key ? [data] : [body];
  return { instance: String(instance), messages };
}

/** Instância pelo nome normalizado, como o receptor; duas instâncias com o mesmo nome normalizado não são desempatadas. */
export function resolveInstance(list: InstanceCfg[], incoming: string): { kind: "one"; cfg: InstanceCfg } | { kind: "none" } | { kind: "ambiguous" } {
  const hits = list.filter((i) => normalizeInstance(i.instance_name) === normalizeInstance(incoming));
  return hits.length === 1 ? { kind: "one", cfg: hits[0] } : hits.length ? { kind: "ambiguous" } : { kind: "none" };
}

/** Regras fixas do receptor: o que ele ignoraria por regra não entra na fila, com o motivo explícito. */
export function capturable(cfg: InstanceCfg, raw: any): { ok: true; id: string | null; jid: string } | { ok: false; why: string } {
  const key = raw?.key ?? raw?.message?.key ?? {};
  const jid = key?.remoteJid ?? raw?.remoteJid ?? raw?.chatId ?? raw?.chat ?? raw?.from;
  if (!jid) return { ok: false, why: "no_remote_jid" };
  const group = String(jid).endsWith("@g.us");
  if (group && !cfg.capture_groups) return { ok: false, why: "groups_capture_off" };
  if (!group && !cfg.capture_direct) return { ok: false, why: "direct_capture_off" };
  if (!group && !String(jid).includes("@s.whatsapp.net")) return { ok: false, why: "not_supported_jid" };
  if (key?.fromMe ?? raw?.fromMe ?? raw?.isFromMe) return { ok: false, why: "from_me" };
  const id = key?.id ?? raw?.messageId ?? raw?.id;
  return { ok: true, id: id == null || id === "" ? null : String(id), jid: String(jid) };
}

export type Item = {
  instance_received: string; canonical_instance: string | null; message_id: string | null; remote_jid: string | null;
  held_reason: string | null; item_is_envelope: boolean; envelope: any;
};

/** Divide o aviso em uma linha por mensagem elegível. Nada é inferido: o que não fecha vira linha em quarentena. */
export function planItems(body: any, instances: InstanceCfg[]): { items: Item[]; skipped: Record<string, number>; reason?: string } {
  const skipped: Record<string, number> = {};
  if (!isObj(body)) return { items: [], skipped, reason: "unparsed" };
  if (!isMessageEvent(body)) return { items: [], skipped, reason: "not_message_event" };
  const clean = stripCredentials(body);
  const { instance, messages } = readEvent(body);
  const whole = (held_reason: string): Item => ({ instance_received: instance, canonical_instance: null, message_id: null, remote_jid: null, held_reason, item_is_envelope: true, envelope: clean });
  const res = resolveInstance(instances, instance);
  if (res.kind === "none") return { items: [], skipped, reason: "instance_not_active" };
  if (res.kind === "ambiguous") return { items: [whole("instancia_ambigua")], skipped };
  const { data: _d, ...top } = clean;
  const items: Item[] = [];
  for (const m of messages) {
    if (!m) continue;
    const c = capturable(res.cfg, m);
    if (!c.ok) { skipped[c.why] = (skipped[c.why] ?? 0) + 1; continue; }
    const base = { instance_received: instance, canonical_instance: res.cfg.instance_name, message_id: c.id, remote_jid: c.jid };
    if (m === body) items.push({ ...base, held_reason: null, item_is_envelope: true, envelope: clean });
    // elemento que o receptor não leria sozinho da mesma forma: guardado sem reenvio automático
    else if (!isObj(m) || !(m.message || m.key)) items.push({ ...base, canonical_instance: null, held_reason: "formato_desconhecido", item_is_envelope: false, envelope: { ...top, data: m } });
    else items.push({ ...base, held_reason: null, item_is_envelope: false, envelope: { ...top, data: m } });
  }
  return { items, skipped, reason: items.length ? undefined : "nothing_capturable" };
}

export type Enqueued = { items: { id: number; state: "new" | "duplicate" | "held"; lease_token?: string | null }[]; ids: number[]; legacy_needed: boolean };
export type Deps = {
  /** Lança erro se a leitura falhar; só `false` lido com sucesso desliga a proteção. */
  enabled: () => Promise<boolean>;
  /** Lança erro se a leitura falhar; nunca devolve valor reserva. */
  instances: () => Promise<InstanceCfg[]>;
  enqueue: (items: Item[], proof: string) => Promise<Enqueued>;
  /** Entrega ao receptor existente; devolve só um código ("ok", "http_500", "timeout", "rede"), nunca texto de resposta. */
  deliver: (envelope: any) => Promise<string>;
  /** O banco confere a mensagem e devolve o estado final da linha. */
  settle: (id: number, token: string, note: string) => Promise<string>;
  claim: (limit: number) => Promise<{ id: number; envelope: any; lease_token: string }[]>;
  legacyDone: (ids: number[]) => Promise<unknown>;
  prune?: () => Promise<unknown>;
};

export type Ack =
  /** Caminho de hoje, sem fila: o chamador encaminha ao legado e ao Sentinela e responde 200. */
  | { status: 200; mode: "passthrough"; reason: string }
  /** Mensagens guardadas: o chamador encaminha SÓ ao legado, e só se `legacy` for true; depois chama `legacyDone(ids)`. */
  | { status: 200; mode: "protected"; legacy: boolean; ids: number[]; states: Record<string, number>; skipped: Record<string, number> }
  /** Nada foi guardado: o provedor precisa reenviar. O legado não é chamado. */
  | { status: 503; mode: "refused"; reason: string };

const code = (e: unknown) => (e as any)?.code === "53400" || /fila cheia/.test(String((e as any)?.message ?? "")) ? "fila_cheia" : "fila_indisponivel";

/** Decide a resposta ao provedor. Uma mensagem elegível só é confirmada depois de guardada. */
export async function ingest(d: Deps, body: any, proof = "none"): Promise<Ack> {
  let on = true;
  try { on = await d.enabled(); } catch { on = true; } // erro de leitura não desliga a proteção
  if (on === false) return { status: 200, mode: "passthrough", reason: "buffer_off" };
  if (!isObj(body)) return { status: 200, mode: "passthrough", reason: "unparsed" };
  if (!isMessageEvent(body)) return { status: 200, mode: "passthrough", reason: "not_message_event" };

  let plan: ReturnType<typeof planItems>;
  try { plan = planItems(body, await d.instances()); }
  catch {
    // Sem a configuração não dá para saber se é elegível: guarda o aviso inteiro em quarentena em vez de liberar.
    plan = { skipped: {}, items: [{ instance_received: readEvent(body).instance, canonical_instance: null, message_id: null, remote_jid: null, held_reason: "config_indisponivel", item_is_envelope: true, envelope: stripCredentials(body) }] };
  }
  if (!plan.items.length) return { status: 200, mode: "passthrough", reason: plan.reason ?? "nothing_capturable" };

  let q: Enqueued;
  try { q = await d.enqueue(plan.items, proof); }
  catch (e) { return { status: 503, mode: "refused", reason: code(e) }; }

  const states: Record<string, number> = {};
  for (let i = 0; i < q.items.length; i++) {
    const row = q.items[i];
    let state: string = row.state;
    if (row.state === "new" && row.lease_token) {
      // A partir daqui a mensagem já está guardada; qualquer falha deixa a linha para a rotina de reenvio.
      try { state = await d.settle(row.id, row.lease_token, await d.deliver(plan.items[i].envelope)); } catch { state = "pending"; }
    }
    states[state] = (states[state] ?? 0) + 1;
  }
  return { status: 200, mode: "protected", legacy: q.legacy_needed, ids: q.ids, states, skipped: plan.skipped };
}

/** Uma rodada de reenvio. O banco só devolve o que ainda falta e que pode ser reenviado sem duplicar. */
export async function drainOnce(d: Deps, limit = 10, budgetMs = 40_000, now: () => number = Date.now) {
  const out: { claimed: number; states: Record<string, number> } = { claimed: 0, states: {} };
  const start = now();
  const rows = await d.claim(limit);
  out.claimed = rows.length;
  for (const row of rows) {
    if (now() - start > budgetMs) break; // o restante volta sozinho quando a reserva vencer
    let state = "pending";
    try { state = await d.settle(row.id, row.lease_token, await d.deliver(row.envelope)); } catch { /* reserva vence e a linha volta */ }
    out.states[state] = (out.states[state] ?? 0) + 1;
  }
  try { await d.prune?.(); } catch { /* fica para a próxima rodada */ }
  return out;
}
