// ESTÁGIO (não importado por nenhuma função publicada): leitura de um aviso da Evolution para a fila de proteção do Sentinela.
// Este arquivo NÃO decide elegibilidade nem lê configuração: só extrai, sem rede e sem banco, os fatos que estão no aviso.
// Quem decide é o banco (`sentinela_buffer_enqueue`), numa transação, com a configuração lida naquele instante.
// Nada é inferido: instância ausente não vira instância padrão, `sender` e `instanceId` não são nome de instância.
// deno-lint-ignore-file no-explicit-any

const MESSAGE_EVENT = /messages[._-]?upsert|MESSAGES_UPSERT|message[._-]?received/i; // a mesma regra do receptor
const CREDENTIAL_KEYS = ["apikey", "apiKey", "api_key", "token", "authorization", "Authorization"];
const CREDENTIAL_HINT = /api_?key|token|authorization|bearer/i;

const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
const without = (o: any) => Object.fromEntries(Object.entries(o).filter(([k]) => !CREDENTIAL_KEYS.includes(k)));

/** Remove as chaves de acesso conhecidas do aviso (topo e bloco `instance`). O conteúdo da mensagem não é tocado. */
export function stripCredentials(body: any): any {
  if (!isObj(body)) return body;
  const out: any = without(body);
  if (isObj(out.instance)) out.instance = without(out.instance);
  return out;
}

/** O receptor só trata como mensagem o aviso sem nome de evento ou com um destes nomes; os demais ele ignora por regra. */
export const isMessageEvent = (body: any) => {
  const event = body?.event ?? body?.eventName ?? body?.type;
  return !event || MESSAGE_EVENT.test(String(event));
};

/** Nome da instância como veio escrito, ou nulo. Sem valor padrão. */
export function instanceOf(body: any): string | null {
  const v = (typeof body?.instance === "string" ? body.instance : body?.instance?.instanceName) ?? body?.instanceName;
  return typeof v === "string" && v.trim() ? v : null;
}

/** Lista de mensagens, igual ao receptor. */
export function messagesOf(body: any): any[] {
  const data = body?.data ?? body;
  return Array.isArray(data?.messages) ? data.messages : Array.isArray(data) ? data : data?.message || data?.key ? [data] : [body];
}

/** Os mesmos campos que o receptor lê de cada mensagem. */
export function factsOf(raw: any): { message_id: string | null; remote_jid: string | null; from_me: boolean } {
  const key = raw?.key ?? raw?.message?.key ?? {};
  const jid = key?.remoteJid ?? raw?.remoteJid ?? raw?.chatId ?? raw?.chat ?? raw?.from;
  const id = key?.id ?? raw?.messageId ?? raw?.id;
  return {
    message_id: id == null || id === "" ? null : String(id),
    remote_jid: typeof jid === "string" && jid ? jid : null,
    from_me: !!(key?.fromMe ?? raw?.fromMe ?? raw?.isFromMe),
  };
}

export type Item = {
  instance_received: string | null; message_id: string | null; remote_jid: string | null; from_me: boolean;
  held_reason: string | null; item_is_envelope: boolean; envelope: any;
};
export type Plan = { candidate: false; reason: string } | { candidate: true; clean: any; items: Item[] };

const b64 = (text: string) => { const u = new TextEncoder().encode(text); let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Corpo que não dá para ler como aviso: guardado inteiro (em base64) em quarentena; se parecer conter chave de acesso, só o resumo. */
export async function unreadable(text: string, why: string, safe = false): Promise<Plan & { candidate: true }> {
  const base = { unreadable: true, bytes: new TextEncoder().encode(text).length, sha256: await sha256(text) };
  const keep = safe || !CREDENTIAL_HINT.test(text); // tamanho não é motivo para descartar: quem limita é a fila (503)
  const clean = keep ? { ...base, raw_b64: b64(text) } : { ...base, content_kept: false };
  return { candidate: true, clean, items: [{ instance_received: null, message_id: null, remote_jid: null, from_me: false, held_reason: keep ? why : `${why}_com_chave`, item_is_envelope: true, envelope: clean }] };
}

/** Divide o aviso em uma entrada por mensagem. `body` é o JSON lido (ou `undefined` se não deu para ler); `rawText` é o corpo recebido. */
export async function planEvent(body: any, rawText: string): Promise<Plan> {
  if (!rawText.trim()) return { candidate: false, reason: "empty_body" };
  if (!isObj(body)) return await unreadable(rawText, "corpo_ilegivel");
  if (!isMessageEvent(body)) return { candidate: false, reason: "not_message_event" };
  const clean = stripCredentials(body);
  const instance = instanceOf(body);
  const { data: _d, ...top } = clean;
  const items: Item[] = [];
  for (const m of messagesOf(body)) {
    if (m === null || m === undefined || m === false || m === 0 || m === "") continue; // o receptor também pula
    const whole = m === body;
    const envelope = whole ? clean : { ...top, data: m };
    // elemento que o receptor não leria sozinho da mesma forma quando reenviado: guardado, sem entrega automática
    const odd = !whole && (!isObj(m) || !(m.message || m.key));
    items.push({ instance_received: instance, ...factsOf(m), held_reason: odd ? "formato_desconhecido" : null, item_is_envelope: whole, envelope });
  }
  if (!items.length) return await unreadable(JSON.stringify(clean), "aviso_sem_mensagem", true);
  return { candidate: true, clean, items };
}

/** Executa `fn` sobre a lista com no máximo `size` ao mesmo tempo e para de iniciar novos quando o orçamento acaba. */
export async function pool<T>(list: T[], size: number, budgetMs: number, fn: (x: T) => Promise<void>, now: () => number = Date.now): Promise<number> {
  const start = now(); let i = 0; let started = 0;
  const worker = async () => {
    while (i < list.length && now() - start <= budgetMs) { const x = list[i++]; started++; try { await fn(x); } catch { /* cada item responde por si */ } }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(size, list.length)) }, worker));
  return started;
}
