// Smart Scheduling do SDR — regras puras (sem rede nem banco) da distribuição de horários de demonstração.
// O cálculo é sempre do sistema: o modelo de IA só sinaliza a intenção com uma marca e nunca escolhe horário.
export const SCHED_RULES_VERSION = "2026-12-11.1";
export const SCHED_DURATION_MIN = 30;
export const SCHED_STEP_MIN = 30;
/** Expediente: 08h30 às 17h30, último início às 17h00 (America/Sao_Paulo, sem horário de verão). */
export const SCHED_DAY_START = 8 * 60 + 30;
export const SCHED_LAST_START = 17 * 60;
export const SCHED_OFFER_TTL_HOURS = 48;
export const SCHED_SEARCH_DAYS = 15;
const OFFSET_MS = 3 * 3600_000;
const DAY_MS = 86_400_000;

export type Busy = { start: string; end: string };
export type SchedOption = { n: number; start: string; end: string; rule: string };
export type SchedPreference = "manha" | "tarde" | null;
export type SchedInput = {
  now: Date; busy: Busy[];
  /** Datas (AAAA-MM-DD) sem atendimento além dos feriados nacionais: recessos, pontos facultativos, férias coletivas. */
  blockedDates?: string[];
  /** Inícios (ISO) já oferecidos a este contato e não aceitos: não voltam na nova oferta. */
  exclude?: string[];
  /** Inícios (ISO) oferecidos há pouco a outros contatos do mesmo vendedor: evitados na opção de flexibilidade. */
  recent?: string[];
  preference?: SchedPreference;
  /** Semente do embaralhamento controlado (ex.: id da conversa): mesma semente, mesma escolha. */
  seed?: string;
};
export type SchedTrace = { now_local: string; rule_option1: string; target_option1: string | null; days_scanned: number; free_slots_considered: number; notes: string[] };

const pad = (n: number) => String(n).padStart(2, "0");
/** Data local (São Paulo) AAAA-MM-DD e minutos desde a meia-noite. */
export function localParts(d: Date): { key: string; minutes: number } {
  const l = new Date(d.getTime() - OFFSET_MS);
  return { key: `${l.getUTCFullYear()}-${pad(l.getUTCMonth() + 1)}-${pad(l.getUTCDate())}`, minutes: l.getUTCHours() * 60 + l.getUTCMinutes() };
}
export function slotDate(key: string, minutes: number): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, minutes) + OFFSET_MS);
}
const addDays = (key: string, n: number) => { const [y, m, d] = key.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1, d) + n * DAY_MS); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const weekday = (key: string) => { const [y, m, d] = key.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };

/** Feriados nacionais do ano: datas fixas e Sexta-feira Santa. Carnaval, Corpus Christi e recessos entram pelas datas bloqueadas do agente. */
export function nationalHolidays(year: number): string[] {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = `${year}-${pad(month)}-${pad(day)}`;
  return [...["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"].map((x) => `${year}-${x}`), addDays(easter, -2)];
}
export function isBusinessDay(key: string, blocked: Set<string>): boolean {
  const wd = weekday(key);
  return wd !== 0 && wd !== 6 && !blocked.has(key) && !nationalHolidays(Number(key.slice(0, 4))).includes(key);
}
export function nextBusinessDay(key: string, blocked: Set<string>): string {
  let k = addDays(key, 1);
  for (let i = 0; i < 60 && !isBusinessDay(k, blocked); i++) k = addDays(k, 1);
  return k;
}
const period = (minutes: number): "manha" | "tarde" => (minutes < 12 * 60 ? "manha" : "tarde");
function hash(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/** Monta até três opções distintas e realmente livres. Menos de três só quando a agenda não tem mais horários no período de busca. */
export function buildOptions(input: SchedInput): { options: SchedOption[]; trace: SchedTrace } {
  const blocked = new Set(input.blockedDates ?? []);
  const excluded = new Set((input.exclude ?? []).map((s) => new Date(s).getTime()));
  const recent = new Set((input.recent ?? []).map((s) => new Date(s).getTime()));
  const busy = input.busy.map((b) => [new Date(b.start).getTime(), new Date(b.end).getTime()] as const).filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s);
  const nowMs = input.now.getTime();
  const taken = new Set<number>();
  let considered = 0, scanned = 0;
  const isFree = (key: string, minutes: number) => {
    if (minutes < SCHED_DAY_START || minutes > SCHED_LAST_START || !isBusinessDay(key, blocked)) return false;
    const s = slotDate(key, minutes).getTime(), e = s + SCHED_DURATION_MIN * 60_000;
    if (s <= nowMs || taken.has(s) || excluded.has(s)) return false;
    considered++;
    return !busy.some(([bs, be]) => bs < e && be > s);
  };
  const dayFree = (key: string, from = SCHED_DAY_START) => {
    const out: number[] = [];
    for (let m = Math.max(from, SCHED_DAY_START); m <= SCHED_LAST_START; m += SCHED_STEP_MIN) if (isFree(key, m)) out.push(m);
    return out;
  };
  /** Primeiro horário livre a partir de (dia, minuto), avançando pelos dias úteis seguintes. */
  const firstFrom = (key: string, minutes: number): { key: string; minutes: number } | null => {
    let k = isBusinessDay(key, blocked) ? key : nextBusinessDay(key, blocked), from = k === key ? minutes : SCHED_DAY_START;
    for (let i = 0; i < SCHED_SEARCH_DAYS; i++) {
      scanned++;
      const free = dayFree(k, Math.ceil(from / SCHED_STEP_MIN) * SCHED_STEP_MIN);
      if (free.length) return { key: k, minutes: free[0] };
      k = nextBusinessDay(k, blocked); from = SCHED_DAY_START;
    }
    return null;
  };
  const options: SchedOption[] = [];
  const push = (hit: { key: string; minutes: number }, rule: string) => {
    const s = slotDate(hit.key, hit.minutes);
    taken.add(s.getTime());
    options.push({ n: options.length + 1, start: s.toISOString(), end: new Date(s.getTime() + SCHED_DURATION_MIN * 60_000).toISOString(), rule });
  };
  const notes: string[] = [];

  // Opção 1 — urgência
  const { key: today, minutes: t } = localParts(input.now);
  let rule: string, target: { key: string; minutes: number };
  if (!isBusinessDay(today, blocked)) { rule = "dia_sem_expediente"; target = { key: nextBusinessDay(today, blocked), minutes: SCHED_DAY_START }; }
  else if (t <= 11 * 60) { rule = t < 8 * 60 ? "antes_das_08h" : "entre_08h_e_11h"; target = { key: today, minutes: 13 * 60 }; }
  else if (t < 13 * 60) { rule = "entre_11h_e_13h"; target = { key: today, minutes: 13 * 60 + 30 }; }
  else if (t <= 16 * 60 + 30) { rule = "entre_13h_e_16h30"; target = { key: today, minutes: Math.ceil((t + 30) / SCHED_STEP_MIN) * SCHED_STEP_MIN }; }
  else { rule = "apos_16h30"; target = { key: nextBusinessDay(today, blocked), minutes: SCHED_DAY_START }; }
  const trace: SchedTrace = { now_local: `${today} ${pad(Math.floor(t / 60))}:${pad(t % 60)}`, rule_option1: rule, target_option1: slotDate(target.key, target.minutes).toISOString(), days_scanned: 0, free_slots_considered: 0, notes };
  const o1 = firstFrom(target.key, target.minutes);
  if (!o1) { notes.push("Agenda sem horários livres no período de busca."); trace.days_scanned = scanned; trace.free_slots_considered = considered; return { options, trace }; }
  if (o1.key !== target.key || o1.minutes !== target.minutes) notes.push("Horário prioritário da opção 1 ocupado: usada a próxima disponibilidade.");
  push(o1, `urgencia:${rule}`);

  // Opção 2 — quatro horas depois da opção 1; passando das 17h00, próximo dia útil pela manhã
  const plus4 = o1.minutes + 240;
  const o2 = plus4 <= SCHED_LAST_START ? firstFrom(o1.key, plus4) : firstFrom(nextBusinessDay(o1.key, blocked), SCHED_DAY_START);
  if (o2) push(o2, plus4 <= SCHED_LAST_START ? "segunda_oportunidade:mesmo_dia" : "segunda_oportunidade:proximo_dia_util");
  else notes.push("Sem segunda opção livre.");

  // Opção 3 — flexibilidade: próximo dia útil depois da opção 1, com embaralhamento controlado
  let day = nextBusinessDay(o1.key, blocked);
  for (let i = 0; i < SCHED_SEARCH_DAYS && options.length < 3; i++, day = nextBusinessDay(day, blocked)) {
    scanned++;
    const free = dayFree(day);
    if (!free.length) continue;
    const o2Same = o2 && o2.key === day ? period(o2.minutes) : null;
    const scored = free.map((m) => {
      const s = slotDate(day, m).getTime();
      let score = 0;
      if (o2Same && period(m) !== o2Same) score += 4; // outro período quando a opção 2 já caiu neste dia
      if (period(m) !== period(o1.minutes)) score += 2; // diversidade de períodos
      if (input.preference && period(m) === input.preference) score += 3;
      if (recent.has(s)) score -= 3; // oferecido há pouco a outro contato
      if (busy.some(([bs, be]) => be === s || bs === s + SCHED_DURATION_MIN * 60_000)) score -= 1; // evita reuniões coladas
      return { m, score, tie: hash(`${input.seed ?? ""}|${s}`) };
    }).sort((a, b) => b.score - a.score || a.tie - b.tie);
    push({ key: day, minutes: scored[0].m }, "flexibilidade");
  }
  if (options.length < 3) notes.push(`Só ${options.length} horário(s) livre(s) no período de busca.`);
  trace.days_scanned = scanned; trace.free_slots_considered = considered;
  return { options, trace };
}

const WEEKDAYS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
/** "quinta-feira, 11/12" e "13h00" no horário de São Paulo. */
export function slotLabel(iso: string): { day: string; time: string } {
  const { key, minutes } = localParts(new Date(iso));
  const [, m, d] = key.split("-");
  return { day: `${WEEKDAYS[weekday(key)]}, ${d}/${m}`, time: `${pad(Math.floor(minutes / 60))}h${pad(minutes % 60)}` };
}
const first = (name: string) => String(name ?? "").trim().split(/\s+/)[0] || "vendedor";

export function offerMessage(sellerName: string, options: SchedOption[]): string {
  const n = options.length;
  const head = n === 3 ? "Encontrei três horários disponíveis" : n === 2 ? "Encontrei dois horários disponíveis" : "Encontrei um horário disponível";
  const lines = options.map((o) => { const l = slotLabel(o.start); return `Opção ${o.n} — ${l.day}, às ${l.time}.`; });
  return [`${head} na agenda de ${first(sellerName)}:`, ...lines, "A demonstração será personalizada, ao vivo, e terá duração de 30 minutos.", n === 1 ? "Esse horário funciona para você?" : "Qual desses horários funciona melhor para você?"].join("\n\n");
}
export function confirmationMessage(i: { leadName: string | null; sellerName: string; start: string; meetUrl: string | null; linkAsButton?: boolean }): string {
  const l = slotLabel(i.start), s = first(i.sellerName);
  return [
    `Pronto${i.leadName ? `, ${first(i.leadName)}` : ""}! Sua demonstração personalizada com ${s} está confirmada.`,
    `Data: ${l.day}.\nHorário: ${l.time}.\nDuração: 30 minutos.${i.linkAsButton && i.meetUrl ? "" : `\n${i.meetUrl ? `Link da apresentação: ${i.meetUrl}` : `${s} envia o link da apresentação antes do horário.`}`}`,
    `${s} já terá acesso às informações que conversamos para preparar uma apresentação direcionada à sua realidade profissional.`,
  ].join("\n\n");
}
/** Reunião registrada no CRM, mas sem evento na agenda do Google: nunca dizer "confirmada"; o vendedor confirma e envia o link. */
export function pendingMessage(i: { leadName: string | null; sellerName: string; start: string }): string {
  const l = slotLabel(i.start), s = first(i.sellerName);
  return [
    `${i.leadName ? `${first(i.leadName)}, seu` : "Seu"} pedido de demonstração com ${s} está registrado para ${l.day}, às ${l.time}.`,
    `Ainda falta a confirmação na agenda: ${s} vai confirmar esse horário e enviar o link da apresentação por aqui.`,
  ].join("\n\n");
}
/** Encaminhamento sem reunião (texto do roteiro, sem artigo para servir a vendedoras e vendedores). */
export function directHandoffMessage(sellerName: string): string {
  const s = first(sellerName);
  return `Vamos fazer o seguinte: quem vai te ajudar é ${s}, que já está por dentro de tudo que conversamos e vai entrar em contato com você.\n\nMas você já pode chamar agora pelo WhatsApp. Assim, não precisa esperar.`;
}

/** Escolha dita pelo contato em número ou por extenso ("opção 2", "a segunda", "pode ser a 3"); horário citado quando só uma opção tem aquela hora. */
export function parseChoice(text: string, options: SchedOption[]): number | null {
  const t = ` ${String(text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()} `;
  const has = (n: number) => options.some((o) => o.n === n);
  const m = t.match(/\bopcao\s*(?:n(?:umero)?\s*)?([123])\b/) ?? t.match(/^\s*([123])\s*[.!]?\s*$/) ?? t.match(/\b(?:a|na|pela|pode ser a|fico com a|prefiro a)\s+([123])\b/);
  if (m && has(Number(m[1]))) return Number(m[1]);
  const words: [RegExp, number][] = [[/\bprimeir[ao]\b/, 1], [/\bsegund[ao]\b(?!-feira| feira)/, 2], [/\bterceir[ao]\b/, 3]];
  const hits = words.filter(([re]) => re.test(t)).map(([, n]) => n).filter(has);
  if (hits.length === 1) return hits[0];
  const hm = t.match(/\b(\d{1,2})\s*(?:h|:|hrs?|horas?)\s*(\d{2})?\b/);
  if (hm) {
    const minutes = Number(hm[1]) * 60 + Number(hm[2] ?? 0);
    const same = options.filter((o) => localParts(new Date(o.start)).minutes === minutes);
    if (same.length === 1) return same[0].n;
  }
  return null;
}

export type SchedMark = { kind: "offer"; product: string | null; preference: SchedPreference } | { kind: "pick"; n: number } | { kind: "decline"; reason: string | null };
const MARKS = { offer: /\[\[\s*AGENDAR\s*(?:\|([^|\]]*))?(?:\|([^\]]*))?\]\]/i, pick: /\[\[\s*HORARIO\s*\|\s*([123])\s*\]\]/i, decline: /\[\[\s*SEM_HORARIO\s*(?:\|([^\]]*))?\]\]/i };
/** Marca de agendamento escrita pelo agente: sai do texto e vira ação do sistema. */
export function parseSchedMarker(text: string): { text: string; hit: SchedMark | null } {
  const clean = () => Object.values(MARKS).reduce((s, re) => s.replace(new RegExp(re.source, "gi"), ""), text).replace(/[ \t]+\n/g, "\n").trim();
  const val = (v?: string) => { const s = String(v ?? "").replace(/[<>]/g, "").trim(); return s && !/produto de interesse|motivo/i.test(s) ? s.slice(0, 160) : null; };
  const pick = text.match(MARKS.pick);
  if (pick) return { text: clean(), hit: { kind: "pick", n: Number(pick[1]) } };
  const offer = text.match(MARKS.offer);
  if (offer) {
    const pref = String(offer[2] ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    return { text: clean(), hit: { kind: "offer", product: val(offer[1]), preference: /manha/.test(pref) ? "manha" : /tarde/.test(pref) ? "tarde" : null } };
  }
  const decline = text.match(MARKS.decline);
  if (decline) return { text: clean(), hit: { kind: "decline", reason: val(decline[1]) } };
  return { text, hit: null };
}

export type ActiveOffer = { id?: string; seller_name: string; options: SchedOption[]; expires_at: string } | null;
/** Bloco do prompt: como o agente aciona as ferramentas de agendamento. Não muda as instruções do agente. */
export function schedulingBlock(offer: ActiveOffer): string {
  const L = [
    "# Agendamento de demonstração (ferramentas do sistema)",
    "O sistema consulta a agenda real do vendedor, calcula os horários, cria a reunião e envia os links. Você só sinaliza a intenção com uma marca no fim da mensagem. Nunca escreva datas, horários, links, nome ou telefone de vendedor por conta própria, e nunca diga que a reunião está confirmada: a confirmação é enviada pelo sistema.",
    "- Oferecer horários: quando o contato aceitar a demonstração (ou pedir para agendar), escreva uma frase curta avisando que vai consultar a agenda e termine a mensagem com [[AGENDAR|<produto de interesse>]]. Se ele disse que prefere manhã ou tarde, use [[AGENDAR|<produto de interesse>|manha]] ou [[AGENDAR|<produto de interesse>|tarde]]. O sistema envia as opções logo depois.",
    "- Contato escolheu um horário da oferta ativa (por número ou em linguagem natural, como \"a segunda\", \"amanhã cedo\", \"pode ser às 13h\"): escreva uma frase curta (\"Perfeito, vou confirmar.\") e termine com [[HORARIO|1]], [[HORARIO|2]] ou [[HORARIO|3]]. Se não ficar claro qual opção ele quer, pergunte.",
    "- Nenhum horário serve: pergunte uma vez qual seria o melhor dia e horário e use [[AGENDAR|<produto de interesse>|manha]] ou [[AGENDAR|<produto de interesse>|tarde]] para uma nova consulta.",
    "- Contato recusou a demonstração, ou ainda assim não foi possível agendar: escreva uma frase curta e termine com [[SEM_HORARIO|<motivo em poucas palavras>]]. O sistema envia o contato direto do vendedor e o grupo do produto.",
    "- Depois de [[HORARIO|n]] ou [[SEM_HORARIO|...]] não faça mais perguntas.",
    "- Interesse comercial num equipamento, software ou solução (preço, proposta, condições de pagamento ou pedido para falar com um especialista): o caminho é a demonstração com o especialista. Responda o que souber em uma frase e termine com [[AGENDAR|<produto de interesse>]]; o sistema informa o nome do especialista e os horários. Não ofereça \"encaminhar ao comercial\" no lugar disso.",
    "- Resinas, insumos e materiais (preço, compra, reposição, quantidade): NUNCA use [[AGENDAR]] nem ofereça demonstração. Siga o fluxo de resinas e insumos: loja online ou especialista do time comercial.",
    "- Suporte de algo que o contato já comprou (instalação, validade, defeito, garantia, manutenção, uso do equipamento ou do material): NUNCA use [[AGENDAR]] nem o fluxo do time comercial. Siga a regra fixa de suporte (marca [[SUPORTE]]).",
    "- Nunca escreva que vai encaminhar, registrar o atendimento ou consultar a agenda sem terminar a mesma mensagem com a marca correspondente: sem a marca nada acontece e o contato fica sem resposta.",
  ];
  if (offer?.options.length) {
    L.push(`\nOferta ativa (já enviada ao contato, agenda de ${first(offer.seller_name)}):`);
    for (const o of offer.options) { const l = slotLabel(o.start); L.push(`- Opção ${o.n}: ${l.day}, às ${l.time}`); }
    L.push("Use exatamente estes horários; não ofereça outros.");
  } else L.push("\nNão há oferta de horários ativa nesta conversa.");
  return L.join("\n");
}

const plain = (t: string) => String(t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Resinas, insumos e materiais: compra pela loja ou pelo vendedor, nunca demonstração. */
export function isSupply(product: string | null | undefined): boolean {
  return /\b(resina|smartmake|smartgum|atos|cimento|unikk|glazeon)\b/.test(plain(product ?? ""));
}
/**
 * Rede de segurança: o agente prometeu encaminhar ou consultar a agenda, mas esqueceu a marca. O sistema cumpre a promessa.
 * Suporte pós-venda vira chamado; resina/insumo sempre vira vendedor; com agendamento ligado, agenda/demonstração/preço
 * vira oferta de horários; o resto vira encaminhamento ao time. Pergunta ("quer que eu encaminhe?") não é promessa, e
 * "vou te passar o link" ou "vou consultar a compatibilidade" também não: passar/consultar/registrar só contam com destino de pessoa ou agenda.
 */
export function impliedAction(text: string, schedOn: boolean, supply = false): "offer" | "team" | "support" | null {
  const t = plain(text);
  const verb = String.raw`\b(?:vou|irei|vamos)\s+(?:te\s+|lhe\s+|ja\s+|agora\s+)?`;
  const promise = new RegExp(`${verb}(?:encaminh|transfer|acion|conect|direcion)\\w*`).test(t)
    || new RegExp(`${verb}(?:pass|registr|consult|solicit|pedir)\\w*\\b[^.?!]{0,40}\\b(?:especialista|vendedor|consultor|time|equipe|comercial|agenda|atendimento|suporte)`).test(t)
    || /\bespecialista\b[^.?!]{0,60}\b(dara sequencia|vai continuar|vai entrar em contato|vai falar|falara|entrara em contato|dara continuidade)\b/.test(t);
  if (!promise) return null;
  if (/\b(suporte|instal\w*|assistencia tecnica|defeito|garantia|validade|manutencao|conserto)\b/.test(t)) return "support";
  // Resina/insumo nunca vira demonstração, nem quando o agente fala em "agenda": o produto do atendimento ou a própria resposta decidem.
  if (supply || isSupply(t)) return "team";
  if (schedOn && /\b(agenda|agendar|agendamento|demonstracao|horarios?)\b/.test(t)) return "offer";
  if (schedOn && /\b(preco|valor(es)?|proposta|condicoes|pagamento|orcamento)\b/.test(t)) return "offer";
  return "team";
}
/** O sistema já passou o contato adiante nas últimas mensagens? Evita repetir o aviso a cada nova promessa do agente. */
export function alreadyForwarded(assistantMessages: string[]): boolean {
  return assistantMessages.slice(-8).some((m) => /seu atendimento foi registrado|quem vai te ajudar e |esta confirmada|pedido de demonstracao com/.test(plain(m)));
}
/** O produto só acompanha a ação implícita quando a própria resposta fala dele. */
export function mentionsProduct(text: string, product: string | null | undefined): boolean {
  const k = (v: string) => plain(v).replace(/[^a-z0-9]/g, "");
  return !!product && k(product).length >= 4 && k(text).includes(k(product));
}

/** Botão de link do WhatsApp oficial ("Falar com Evandro"): o rótulo aceita no máximo 20 caracteres. Formato do objeto `interactive` da Meta (cta_url). */
export function sellerButton(sellerName: string, body: string, url: string) {
  const label = `Falar com ${first(sellerName)}`;
  return { type: "cta_url", body: { text: body.slice(0, 1000) }, action: { name: "cta_url", parameters: { display_text: label.length <= 20 ? label : "Falar com especialista".slice(0, 20), url } } };
}

const SHORT_DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
/** Rótulo do botão de horário ("Seg 14/12 às 08h30"): o WhatsApp aceita no máximo 20 caracteres. */
export function slotButtonTitle(iso: string): string {
  const { key, minutes } = localParts(new Date(iso));
  const [, m, d] = key.split("-");
  return `${SHORT_DAYS[weekday(key)]} ${d}/${m} às ${pad(Math.floor(minutes / 60))}h${pad(minutes % 60)}`;
}
/**
 * Oferta de horários como botões de resposta do WhatsApp oficial (até três): o toque devolve a oferta e a opção.
 * `lead` é a explicação, enviada antes como mensagem comum; `message` acompanha os botões e traz só a ação.
 */
export function slotButtons(offerId: string, sellerName: string, options: SchedOption[], intro?: string) {
  const n = options.length;
  const head = n === 3 ? "Encontrei três horários disponíveis" : n === 2 ? "Encontrei dois horários disponíveis" : "Encontrei um horário disponível";
  const lead = [...(intro ? [intro] : []), `${head} na agenda de ${first(sellerName)}.`, "A demonstração é personalizada, ao vivo, e dura 30 minutos."].join("\n\n");
  const message = n === 1 ? "Toque no horário para confirmar:" : "Toque no horário que funciona melhor para você:";
  return { lead, message, buttons: options.slice(0, 3).map((o) => ({ type: "postback", title: slotButtonTitle(o.start), payload: `sdr-slot:${offerId}:${o.n}` })) };
}
/** Toque num botão de horário: vale só para a oferta ativa (pelo código do botão; pelo texto exato do botão quando o código não vem). */
export function parseSlotClick(payload: unknown, text: unknown, offer: ActiveOffer): number | null {
  if (!offer?.options.length) return null;
  const m = /^sdr-slot:([0-9a-f-]{36}):([123])$/i.exec(String(payload ?? "").trim());
  if (m) return offer.id && m[1].toLowerCase() === offer.id.toLowerCase() && offer.options.some((o) => o.n === Number(m[2])) ? Number(m[2]) : null;
  const t = String(text ?? "").trim().toLowerCase();
  return offer.options.find((o) => slotButtonTitle(o.start).toLowerCase() === t)?.n ?? null;
}
