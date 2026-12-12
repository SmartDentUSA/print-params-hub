/** Regras puras do atendimento dos agentes do CRM no WhatsApp (sem banco nem rede). */
import type { AgentSchedule } from "../_shared/crm-agents.ts";

/** Depois da última resposta de uma pessoa, a IA fica calada por este tempo naquele contato. */
export const HUMAN_PAUSE_HOURS = 12;
/** Sem mensagens do contato por este tempo, a próxima abre um novo atendimento. */
export const NEW_ATTENDANCE_HOURS = 24;
export const MAX_DEBOUNCE_SECONDS = 45;

/** Confirmar a reunião não é uma pessoa assumindo; pendência de agenda mantém o encaminhamento. */
export function pauseAfterMeeting(hasCalendarEvent: boolean): boolean {
  return !hasCalendarEvent;
}

const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Dentro do horário de atendimento? Horário desligado = sempre dentro. Dias: 0 = segunda … 6 = domingo. */
export function withinSchedule(s: AgentSchedule | null | undefined, now: Date): boolean {
  if (!s?.enabled) return true;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone || "America/Sao_Paulo", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const idx = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday"));
  const day = s.days?.[idx];
  if (!day?.enabled) return false;
  const hm = `${get("hour")}:${get("minute")}`;
  return hm >= day.from && hm < day.to;
}

/** O contato escreveu uma das palavras que param a IA (palavra ou expressão inteira, sem acento). */
export function stopKeywordHit(text: string | null | undefined, keywords: string[] | null | undefined): string | null {
  const t = ` ${norm(String(text ?? "")).replace(/[^a-z0-9]+/g, " ").trim()} `;
  for (const k of keywords ?? []) {
    const key = norm(k).replace(/[^a-z0-9]+/g, " ").trim();
    if (key && t.includes(` ${key} `)) return k;
  }
  return null;
}

/** A IA deve ficar calada porque uma pessoa respondeu há pouco? */
export function humanPauseActive(humanLastAt: string | null | undefined, now: Date, hours = HUMAN_PAUSE_HOURS): boolean {
  if (!humanLastAt) return false;
  return now.getTime() - new Date(humanLastAt).getTime() < hours * 3600_000;
}

/** A mensagem abre um novo atendimento? (primeira do contato ou depois de um dia de silêncio) */
export function opensNewAttendance(lastInboundAt: string | null | undefined, now: Date, hours = NEW_ATTENDANCE_HOURS): boolean {
  if (!lastInboundAt) return true;
  return now.getTime() - new Date(lastInboundAt).getTime() >= hours * 3600_000;
}

export type SentLinks = { ecommerce: string[]; knowledge: string[] };
/** Links que o agente enviou: compra (loja oficial) e base de conhecimento. */
export function classifyLinks(text: string): SentLinks {
  const out: SentLinks = { ecommerce: [], knowledge: [] };
  for (const raw of text.match(/https?:\/\/[^\s<>()]+/gi) ?? []) {
    const url = raw.replace(/[.,;:!?]+$/, "");
    let host = "", path = "";
    try { const u = new URL(url); host = u.hostname.toLowerCase(); path = u.pathname.toLowerCase(); } catch { continue; }
    if (!host.endsWith("smartdent.com.br")) continue;
    if (host === "loja.smartdent.com.br") out.ecommerce.push(url);
    else if (path.includes("/base-conhecimento") || path.includes("/knowledge-base") || path.includes("/base-conocimiento")) out.knowledge.push(url);
  }
  return out;
}

/** Texto que entra na conversa para a IA a partir do que o contato mandou. */
export function inboundContent(kind: string | null | undefined, text: string | null | undefined, mediaText: string | null | undefined): string {
  const t = String(text ?? "").trim(), m = String(mediaText ?? "").trim();
  if (kind === "audio") return m ? `[Áudio transcrito] ${m}` : "[O contato enviou um áudio que não foi possível transcrever]";
  if (kind === "image") return [m ? `[Imagem enviada] ${m}` : "[O contato enviou uma imagem que não foi possível ler]", t].filter(Boolean).join("\n");
  if (kind === "video") return ["[O contato enviou um vídeo, que você não consegue ver]", t].filter(Boolean).join("\n");
  if (kind === "document") return ["[O contato enviou um documento, que você não consegue abrir]", t].filter(Boolean).join("\n");
  return t;
}

/** Conta do número oficial a partir do nome da instância gravado na caixa de entrada (`zernio:<conta>`); null nas instâncias Evolution. */
export function officialAccountId(instanceName: string | null | undefined): string | null {
  const m = /^zernio:(.+)$/.exec(String(instanceName ?? "").trim());
  return m ? m[1] : null;
}
/** Mensagem enviada pelo número oficial por disparo de campanha ("broadcast") ou por qualquer automação ("any"), e não por uma pessoa. */
export function automatedOutbound(rawPayload: unknown, scope: "broadcast" | "any"): boolean {
  const m = (rawPayload as { message?: Record<string, unknown> } | null)?.message ?? {};
  const has = (k: string) => m[k] != null && String(m[k]).trim() !== "";
  return scope === "broadcast" ? has("broadcastId") : ["broadcastId", "automationId", "workflowId", "sequenceId", "executionId"].some(has);
}

/** Número real de WhatsApp (10 a 13 dígitos) diferente do identificador oculto da conversa; senão, nada. */
export function realPhone(phone: string | null | undefined, jid: string): string | null {
  const d = String(phone ?? "").replace(/\D/g, "");
  const lid = String(jid).split("@")[0].replace(/\D/g, "");
  return d.length >= 10 && d.length <= 13 && d !== lid ? d : null;
}

/** Exceção de homologação autorizada: não muda a equipe, a API ou a captura AUTO. */
export function authorizedSdrTest(agentId: string | null, phone: unknown): boolean {
  return agentId === "8ce3dc7d-dbef-4657-ae90-bc903a6e7c80"
    && String(phone ?? "").replace(/\D/g, "") === "5519992612348";
}
