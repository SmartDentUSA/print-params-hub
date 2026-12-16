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

/** Sem lista de teste: o SDR oficial aceita qualquer número real de WhatsApp, inclusive da equipe. */
export function sdrPhoneAllowed(phone: unknown): boolean {
  const d = String(phone ?? "").replace(/\D/g, "");
  return d.length >= 10 && d.length <= 15;
}

const flat = (t: unknown) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Último e-mail escrito pelo contato na conversa. */
export function findEmail(userMessages: string[]): string | null {
  for (let i = userMessages.length - 1; i >= 0; i--) {
    const m = String(userMessages[i] ?? "").match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i);
    if (m) return m[0].toLowerCase().replace(/\.+$/, "");
  }
  return null;
}
export const EMAIL_ASK = "Antes de registrar seu atendimento, qual é o seu melhor e-mail? 📧";
export const EMAIL_ASK_AGAIN = "Para registrar seu atendimento eu preciso do seu e-mail. Pode me informar? 📧";
/** O e-mail já foi pedido nesta conversa? Muda só o texto do pedido: sem e-mail o atendimento nunca é registrado. */
export function emailAsked(assistantMessages: string[]): boolean {
  return assistantMessages.some((m) => /\be-?mail\b/.test(flat(m)));
}
/** A última mensagem do agente foi um pedido de e-mail: quando o contato informa o e-mail, o registro prometido acontece. */
export function emailAnswerPending(history: { role: string; content: string }[]): boolean {
  const last = [...history].reverse().find((m) => m.role === "assistant");
  return !!last && [EMAIL_ASK, EMAIL_ASK_AGAIN].some((t) => flat(last.content).includes(flat(t).slice(0, 40)));
}
/** Resposta que promete "verificar se a gente vende/comercializa/tem": sinal de produto que não está no portfólio. */
export function doubtsPortfolio(reply: string): boolean {
  return /\b(verificar|confirmar|checar|conferir|saber)\b[^.?!]{0,60}\b(comercializ\w*|vend\w*|trabalh\w*|temos|tem|disponib\w*)\b/.test(flat(reply));
}
export type TeamGate = "off_catalog" | "ask_email" | "register";
/**
 * Antes de passar o contato ao time comercial: produto que não é do portfólio não vira lead nem negócio;
 * e-mail é obrigatório: sem ele o SDR pede (e volta a pedir) e nada é registrado.
 */
export function teamGate(o: { product: string | null; catalogLoaded: boolean; productInCatalog: boolean; conversationHasCatalogProduct: boolean; replyDoubtsPortfolio: boolean; email: string | null }): TeamGate {
  if (o.catalogLoaded && o.product && !o.productInCatalog) return "off_catalog";
  if (o.catalogLoaded && !o.product && !o.conversationHasCatalogProduct && o.replyDoubtsPortfolio) return "off_catalog";
  if (!o.email) return "ask_email";
  return "register";
}
/** Aviso ao contato quando o produto pedido não é do portfólio. */
export function offCatalogMessage(name: string | null, product: string | null, portfolio: string[]): string {
  const lines = [`${name ? `${name.split(" ")[0]}, a` : "A"} Smart Dent não trabalha com ${product || "esse produto"}. 🙏`];
  if (portfolio.length) lines.push(`A gente é especializada em odontologia digital: ${portfolio.join(", ")}.`);
  lines.push("Posso te ajudar com algum desses?");
  return lines.join("\n\n");
}

export const EMAIL_IDENTIFY = "Para eu localizar seu cadastro, qual é o seu melhor e-mail? 📧";
/** Contato que não está na base de leads: o SDR pede o e-mail logo no início, uma vez, junto da resposta. */
export function needsIdentityEmail(o: { leadFound: boolean; email: string | null; emailAsked: boolean; reply: string }): boolean {
  return !o.leadFound && !o.email && !o.emailAsked && !emailAsked([o.reply]);
}

export const CARD_HANDOFF = "Antes de seguir com seu atendimento, preciso completar seu cadastro rapidinho. 🙂";
export const CARD_COUPON = "Antes de te passar essa condição, preciso completar seu cadastro rapidinho. 🙂";
const asQuestion = (label: string) => { const q = label.replace(/\s+/g, " ").trim(); return /[?]$/.test(q) ? q : `${q}?`; };
/**
 * Próxima pergunta do card a fazer. Cada pergunta é feita no máximo duas vezes por este bloqueio: resposta que não se encaixa
 * nas opções do formulário não prende o contato para sempre.
 */
export function nextCardQuestion(missingLabels: string[], assistantMessages: string[]): string | null {
  for (const label of missingLabels) {
    const q = asQuestion(label);
    if (assistantMessages.filter((m) => flat(m).includes(flat(q))).length < 2) return q;
  }
  return null;
}
export function cardAskMessage(kind: "handoff" | "coupon", question: string): string {
  return `${kind === "coupon" ? CARD_COUPON : CARD_HANDOFF}\n\n${question}`;
}
/** O encaminhamento ficou retido pelas perguntas do card e ainda não aconteceu: quando o card fica completo, ele é retomado. */
export function cardHandoffPending(assistantMessages: string[]): boolean {
  const last = assistantMessages.slice(-6);
  const i = last.map((m) => flat(m).includes(flat(CARD_HANDOFF).slice(0, 45))).lastIndexOf(true);
  return i >= 0 && !last.slice(i + 1).some((m) => /seu atendimento foi registrado|esta confirmada|pedido de demonstracao com/.test(flat(m)));
}

/** Formas em que o telefone do WhatsApp pode estar gravado no cadastro (com/sem +, 55 e nono dígito). */
export function phoneVariants(phone: unknown): string[] {
  const d = String(phone ?? "").replace(/\D/g, "");
  if (d.length < 10 || d.length > 15) return [];
  const out = new Set<string>([d, `+${d}`]);
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) {
    const local = d.slice(2);
    const locals = [local, local.length === 11 && local[2] === "9" ? local.slice(0, 2) + local.slice(3) : local.slice(0, 2) + "9" + local.slice(2)];
    for (const l of locals) for (const v of [l, `55${l}`, `+55${l}`]) out.add(v);
  }
  return [...out];
}

/** Nome que serve para chamar a pessoa: descarta lixo de importação ("22/8/2023 6:52 Zapier…"), "Nome não informado" e números. */
export function usableName(name: unknown): string | null {
  const n = String(name ?? "").replace(/\s+/g, " ").trim();
  if (n.length < 2) return null;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}/.test(n) || /zapier|plug\s*&\s*play/i.test(n)) return null;
  if (/^(nome )?n[aã]o informado$/i.test(n) || /^contato whatsapp$/i.test(n)) return null;
  if (!/\p{L}/u.test(n)) return null;
  return n;
}
/**
 * Cadastro do contato de uma conversa. O vínculo que a conversa já tem vem primeiro (não troca de pessoa no meio).
 * Número com mais de um cadastro e sem vínculo: ninguém é escolhido no escuro; só o e-mail que o contato escrever decide.
 * O cadastro apontado pela caixa de entrada vale quando o número tem um só, ou quando veio por outra identidade (não é um dos cadastros do número).
 */
export function pickContactLead(o: { convLeadId: string | null; inboxLeadId: string | null; phoneLeadIds: string[] }): string | null {
  if (o.convLeadId) return o.convLeadId;
  if (o.phoneLeadIds.length > 1) return o.inboxLeadId && !o.phoneLeadIds.includes(o.inboxLeadId) ? o.inboxLeadId : null;
  return o.inboxLeadId ?? o.phoneLeadIds[0] ?? null;
}
