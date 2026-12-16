// Regras puras dos fluxos (playbooks) e recursos dos agentes do CRM e do Construtor (sem rede nem banco).
import type { AgentSchedule } from "./crm-agents.ts";

export const PLAYBOOK_ACTIONS = ["create_lead", "send_seller_contact", "send_group_link", "send_store_link", "send_coupon", "set_status", "add_tag", "handoff"] as const;
export type PlaybookAction = typeof PLAYBOOK_ACTIONS[number];
export type PlaybookStep = {
  id: string; type: "ask" | "say" | "action" | "end";
  text?: string | null; expect?: "free" | "choice" | null;
  options?: { value: string; label: string; next: string }[] | null;
  action?: PlaybookAction | null; resource?: string | null; delay_seconds?: number | null; next?: string | null;
};
export type AgentPlaybook = { id: string; name: string; trigger: { intent: string; examples: string[] }; qualification_fields: string[]; steps: PlaybookStep[] };
export type AgentResources = {
  coupons: { key: string; code: string; valid_until: string | null; label: string; discount_type?: "percentage" | "fixed"; discount_value?: number; valid_from?: string | null; verified?: boolean; scope?: "insumos" }[];
  store_links: { key: string; product_slug: string; url: string }[];
  wa_groups: { key: string; product_slug: string; invite_link: string | null }[];
};
export const emptyResources = (): AgentResources => ({ coupons: [], store_links: [], wa_groups: [] });
export const STORE_URL_PREFIX = "https://loja.smartdent.com.br/";
export const GROUP_URL_PREFIX = "https://chat.whatsapp.com/";
/** Ações que passam o contato ao time comercial: o sistema cria o lead pela regra dos simuladores e envia o vendedor e o grupo. */
const LEAD_ACTIONS: PlaybookAction[] = ["create_lead", "send_seller_contact"];
/** Marca do passo "passar para uma pessoa": pausa a IA na conversa, sem criar lead. */
export const HUMAN_MARKER = "[[PASSAR_ATENDENTE]]";

/** Horário a partir do atalho que o Construtor usa. */
export function scheduleFromPreset(preset: string, enabled: boolean, timezone: string): AgentSchedule | null {
  const day = (on: boolean, from = "09:00", to = "18:00") => ({ enabled: on, from, to });
  if (preset === "comercial_seg_sab") return { enabled, timezone, days: Array.from({ length: 7 }, (_, i) => day(i < 6)) };
  if (preset === "comercial_seg_sex") return { enabled, timezone, days: Array.from({ length: 7 }, (_, i) => day(i < 5)) };
  if (preset === "24h") return { enabled, timezone, days: Array.from({ length: 7 }, () => day(true, "00:00", "23:59")) };
  return null;
}

/** Problemas que impedem usar os fluxos: passo apontando para lugar nenhum, repetição, recurso inexistente ou fora da loja oficial. */
export function playbookProblems(playbooks: AgentPlaybook[], res: AgentResources): string[] {
  const out: string[] = [];
  const keys = { coupon: new Set(res.coupons.map((c) => c.key)), store: new Set(res.store_links.map((c) => c.key)), group: new Set(res.wa_groups.map((c) => c.key)) };
  for (const l of res.store_links) if (!l.url.startsWith(STORE_URL_PREFIX)) out.push(`Link "${l.key}": só é aceito link da loja oficial (${STORE_URL_PREFIX}).`);
  for (const g of res.wa_groups) if (g.invite_link && !g.invite_link.startsWith(GROUP_URL_PREFIX)) out.push(`Grupo "${g.key}": o convite precisa começar com ${GROUP_URL_PREFIX}.`);
  const seenPb = new Set<string>();
  for (const pb of playbooks) {
    const tag = `Fluxo "${pb.name || pb.id}"`;
    if (seenPb.has(pb.id)) out.push(`${tag}: identificador repetido.`);
    seenPb.add(pb.id);
    const ids = new Set<string>();
    for (const s of pb.steps) { if (ids.has(s.id)) out.push(`${tag}: passo "${s.id}" repetido.`); ids.add(s.id); }
    for (const s of pb.steps) {
      for (const n of [s.next, ...(s.options ?? []).map((o) => o.next)]) if (n && !ids.has(n)) out.push(`${tag}: o passo "${s.id}" aponta para "${n}", que não existe.`);
      if ((s.type === "ask" || s.type === "say") && !s.text?.trim()) out.push(`${tag}: o passo "${s.id}" está sem texto.`);
      if (s.type === "ask" && s.expect === "choice" && !(s.options?.length)) out.push(`${tag}: o passo "${s.id}" pede uma escolha mas não tem opções.`);
      if (s.type === "action") {
        if (!s.action) out.push(`${tag}: o passo "${s.id}" está sem ação.`);
        const need = s.action === "send_coupon" ? keys.coupon : s.action === "send_store_link" ? keys.store : s.action === "send_group_link" ? keys.group : null;
        if (need && !(s.resource && need.has(s.resource))) out.push(`${tag}: o passo "${s.id}" usa um recurso que não está cadastrado no agente.`);
      }
    }
  }
  return [...new Set(out)];
}

const brDate = (iso: string) => iso.split("-").reverse().join("/");
/** Cupom utilizável hoje: precisa de código e não pode estar vencido. */
export function couponUsable(c: { code: string; valid_until: string | null } | undefined, today: string): boolean {
  return !!c?.code?.trim() && (!c.valid_until || c.valid_until >= today);
}
const fillStep = (t: string) => t.replace(/\{\{\s*produto\s*\}\}/gi, "[produto que o contato citou]");

/** Marca que o agente escreve no fim da mensagem para o sistema passar o contato ao time comercial. */
export const teamMarker = (group: string | null) => `[[TIME_COMERCIAL|${group ?? ""}|<produto que o contato quer>]]`;
/** Pedido de suporte de algo já comprado: vira chamado na tela de Suporte Técnico, nunca negócio no Funil de vendas. */
export const SUPPORT_MARKER = "[[SUPORTE|<equipamento ou produto>]]";
export type FlowMark = { kind: "team"; group: string | null; product: string | null } | { kind: "human" } | { kind: "support"; equipment: string | null };
export function parseTeamMarker(text: string): { text: string; hit: FlowMark | null } {
  const team = /\[\[\s*TIME_COMERCIAL\s*(?:\|([^|\]]*))?(?:\|([^\]]*))?\]\]/i, human = /\[\[\s*PASSAR_ATENDENTE\s*\]\]/i, support = /\[\[\s*SUPORTE\s*(?:\|([^\]]*))?\]\]/i;
  const clean = () => text.replace(new RegExp(team.source, "gi"), "").replace(new RegExp(human.source, "gi"), "").replace(new RegExp(support.source, "gi"), "").replace(/[ \t]+\n/g, "\n").trim();
  const s = text.match(support);
  if (s) {
    const equipment = (s[1] ?? "").replace(/[<>]/g, "").trim();
    return { text: clean(), hit: { kind: "support", equipment: equipment && !/equipamento ou produto/i.test(equipment) ? equipment.slice(0, 120) : null } };
  }
  const m = text.match(team);
  if (m) {
    const product = (m[2] ?? "").replace(/[<>]/g, "").trim();
    return { text: clean(), hit: { kind: "team", group: (m[1] ?? "").trim() || null, product: product && !/produto que o contato/i.test(product) ? product.slice(0, 120) : null } };
  }
  return human.test(text) ? { text: clean(), hit: { kind: "human" } } : { text, hit: null };
}

/** Passo a passo dos fluxos como o agente recebe; o que não pode ser enviado (cupom vencido, grupo sem convite) vira "pule". */
export function playbooksPrompt(playbooks: AgentPlaybook[] | null | undefined, resources: AgentResources | null | undefined, today: string): string {
  const res = { ...emptyResources(), ...(resources ?? {}) };
  const blocks: string[] = [];
  for (const pb of playbooks ?? []) {
    const L = [`## Fluxo "${pb.name}" — use quando: ${pb.trigger.intent}`];
    if (pb.trigger.examples?.length) L.push(`Exemplos do contato: ${pb.trigger.examples.map((e) => `"${e}"`).join("; ")}`);
    if (pb.qualification_fields?.length) L.push(`Antes de começar: só pergunte o que ainda não foi respondido nesta conversa sobre ${pb.qualification_fields.join(", ")}; nunca repita pergunta já respondida.`);
    L.push("Siga os passos na ordem, um por mensagem, sem pular e sem inventar passos:");
    const idx = new Map(pb.steps.map((s, i) => [s.id, i]));
    const follow = (i: number) => { const s = pb.steps[i]; if (s.type === "end") return -1; const j = s.next ? idx.get(s.next) ?? -1 : i + 1; return j < pb.steps.length ? j : -1; };
    const silent = (s: PlaybookStep) => s.type === "action" && (s.action === "set_status" || s.action === "add_tag"); // ainda não executados: não entram no roteiro
    const inTeam = (s: PlaybookStep) => s.type === "action" && !!s.action && (LEAD_ACTIONS.includes(s.action) || s.action === "send_group_link" || s.action === "handoff");
    // Criar lead, passar vendedor e grupo formam um bloco só (o sistema executa tudo pela regra dos simuladores).
    const block = new Map<number, { group: string | null; next: number }>();
    const alias = new Map<number, number>();
    pb.steps.forEach((s, i) => {
      if (alias.has(i) || !(s.type === "action" && s.action && LEAD_ACTIONS.includes(s.action))) return;
      let group: string | null = null, j = follow(i);
      for (let guard = 0; j >= 0 && guard < 20 && !alias.has(j) && j !== i && (inTeam(pb.steps[j]) || silent(pb.steps[j])); guard++) {
        if (pb.steps[j].action === "send_group_link") group = pb.steps[j].resource ?? null;
        alias.set(j, i); j = follow(j);
      }
      block.set(i, { group, next: j });
    });
    const target = (j: number): string | null => {
      for (let guard = 0; j >= 0 && guard < 20; guard++) {
        if (alias.has(j)) return pb.steps[alias.get(j)!].id;
        if (!silent(pb.steps[j])) return pb.steps[j].id;
        j = follow(j);
      }
      return null;
    };
    pb.steps.forEach((s, i) => {
      if (alias.has(i) || silent(s)) return;
      let line = "", next = target(follow(i));
      if (s.type === "ask") {
        line = `pergunte: "${fillStep(s.text ?? "")}" e espere a resposta.`;
        if (s.options?.length) line += " " + s.options.map((o) => `Se escolher "${o.label}", vá para o passo ${target(idx.get(o.next) ?? -1) ?? o.next}.`).join(" ");
      } else if (s.type === "say") line = `diga: "${fillStep(s.text ?? "")}"`;
      else if (s.type === "end") line = "fim do fluxo; volte ao atendimento normal.";
      else if (block.has(i)) {
        const b = block.get(i)!;
        next = target(b.next);
        line = `diga em uma frase curta que vai registrar o atendimento e que um especialista do time comercial dá sequência, e termine ESSA mensagem com a marca ${teamMarker(b.group)} (troque o trecho entre < > pelo produto). O sistema envia o contato do vendedor${b.group ? " e o link do grupo" : ""} logo depois: não escreva nome, telefone nem link você mesmo. Depois da marca, não faça mais perguntas.`;
      } else if (s.action === "handoff") {
        line = `diga em uma frase curta que uma pessoa da equipe continua o atendimento por aqui e termine ESSA mensagem com a marca ${HUMAN_MARKER}. Depois da marca, não escreva mais nada.`;
      } else if (s.action === "send_store_link") {
        const l = res.store_links.find((x) => x.key === s.resource);
        line = l ? `envie o link da loja: ${l.url}${s.text ? ` com o texto: "${fillStep(s.text)}"` : ""}` : "pule este passo (link não cadastrado).";
      } else if (s.action === "send_coupon") {
        const c = res.coupons.find((x) => x.key === s.resource);
        if (!couponUsable(c, today)) line = "pule este passo (cupom indisponível); não cite cupom.";
        else {
          const hasDate = !!c!.valid_until;
          const base = s.text && (hasDate || !/cupom\.validade/i.test(s.text)) ? s.text : `Use o cupom {{cupom.codigo}} no carrinho.${hasDate ? " Ele vale até {{cupom.validade}}." : ""}`;
          line = `em mensagem separada, envie: "${fillStep(base).replace(/\{\{\s*cupom\.codigo\s*\}\}/gi, c!.code).replace(/\{\{\s*cupom\.validade\s*\}\}/gi, hasDate ? brDate(c!.valid_until!) : "")}" Não informe valor nem percentual de desconto.`;
        }
      } else if (s.action === "send_group_link") {
        const g = res.wa_groups.find((x) => x.key === s.resource);
        line = g?.invite_link ? `em mensagem separada, envie o convite do grupo: ${g.invite_link}` : "pule este passo (grupo sem convite cadastrado).";
      } else return;
      L.push(`- Passo ${s.id}: ${line}${next && s.type !== "end" && !(s.type === "ask" && s.options?.length) ? ` Depois vá para o passo ${next}.` : ""}`);
    });
    blocks.push(L.join("\n"));
  }
  return blocks.join("\n\n");
}

const ACTION_LABEL: Record<PlaybookAction, string> = {
  create_lead: "criar o lead no CRM", send_seller_contact: "passar o contato do vendedor", send_group_link: "enviar o link do grupo", send_store_link: "enviar o link da loja",
  send_coupon: "enviar o cupom", set_status: "mudar o status", add_tag: "adicionar tag", handoff: "passar para o time",
};
/** Resumo em português de um fluxo, para a tela. */
export function describePlaybook(pb: AgentPlaybook): string {
  const L = [`${pb.name} — quando: ${pb.trigger.intent}`];
  if (pb.qualification_fields.length) L.push(`Antes: confere ${pb.qualification_fields.join(", ")} e só pergunta o que falta`);
  for (const s of pb.steps) {
    const tail = s.next ? ` → ${s.next}` : "";
    if (s.type === "ask") L.push(`${s.id}: pergunta "${s.text}"${s.options?.length ? ` (${s.options.map((o) => `${o.label} → ${o.next}`).join("; ")})` : ""}${tail}`);
    else if (s.type === "say") L.push(`${s.id}: diz "${s.text}"${tail}`);
    else if (s.type === "end") L.push(`${s.id}: fim`);
    else L.push(`${s.id}: ${s.action ? ACTION_LABEL[s.action] : "ação"}${s.resource ? ` (${s.resource})` : ""}${s.delay_seconds ? `, ${s.delay_seconds}s depois` : ""}${tail}`);
  }
  return L.join("\n");
}
export function describeResources(r: AgentResources): string {
  const L: string[] = [];
  for (const c of r.coupons) L.push(`Cupom ${c.key}: ${c.code || "sem código"}${c.valid_until ? `, vale até ${brDate(c.valid_until)}` : ", sem validade informada"}`);
  for (const l of r.store_links) L.push(`Link da loja ${l.key} (${l.product_slug}): ${l.url}`);
  for (const g of r.wa_groups) L.push(`Grupo ${g.key} (${g.product_slug}): ${g.invite_link ?? "sem convite cadastrado"}`);
  return L.join("\n") || "Nenhum recurso.";
}

// ── Construtor ──
const S = { type: "string" }, B = { type: "boolean" }, N = { type: "number" }, NS = { type: ["string", "null"] };
const obj = (properties: Record<string, unknown>, nullable = false) => ({ type: nullable ? ["object", "null"] : "object", additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items: unknown) => ({ type: "array", items });
const SCHED = (timezones: readonly string[]) => obj({ enabled: B, timezone: { type: "string", enum: [...timezones] }, preset: { type: "string", enum: ["comercial_seg_sab", "comercial_seg_sex", "24h", "custom"] }, days: arr(obj({ enabled: B, from: S, to: S })) });
const TOOL = obj({ enabled: B, triggers: arr(obj({ when: S, action: S })), examples: arr(obj({ contact: S, action: S })), stop_mode: { type: "string", enum: ["handoff", "pause"] }, stop_keywords: arr(S) });
export const BUILDER_TEXT_FIELDS = ["name", "assistant_name", "company_name", "company_description", "personality", "welcome_message", "instructions", "conversion_origin"] as const;
export const BUILDER_TEXT_LIMITS: Record<typeof BUILDER_TEXT_FIELDS[number], number> = { name: 120, assistant_name: 120, company_name: 200, company_description: 2000, personality: 2000, welcome_message: 2000, instructions: 20000, conversion_origin: 200 };
/** Formato que o Construtor devolve: cada parte vem inteira quando muda e null quando não muda. */
export function builderSchema(timezones: readonly string[], statuses: readonly string[]) {
  return obj({
    reply: S,
    notes: obj({ assumptions: arr(S), questions: arr(S), warnings: arr(S) }),
    ...Object.fromEntries(BUILDER_TEXT_FIELDS.map((k) => [k, NS])),
    settings: obj({ temperature: N, debounce_seconds: N, wait_cadence: B, segment_limit: N, segment_min: N, history_max: N, hours: SCHED(timezones) }, true),
    tools: obj({ update_status: TOOL, add_tag: TOOL, remove_tag: TOOL, update_contact: TOOL, stop_ai: TOOL }, true),
    followup: obj({ enabled: B, statuses: arr({ type: "string", enum: [...statuses] }), mark_no_result: B, schedule: SCHED(timezones), steps: arr(obj({ wait_value: N, wait_unit: { type: "string", enum: ["minutes", "hours"] }, prompt: S })) }, true),
    resources: obj({
      coupons: arr(obj({ key: S, code: S, valid_until: NS, label: S })),
      store_links: arr(obj({ key: S, product_slug: S, url: S })),
      wa_groups: arr(obj({ key: S, product_slug: S, invite_link: NS })),
    }, true),
    playbooks: { type: ["array", "null"], items: obj({
      id: S, name: S, trigger: obj({ intent: S, examples: arr(S) }), qualification_fields: arr(S),
      steps: arr(obj({
        id: S, type: { type: "string", enum: ["ask", "say", "action", "end"] }, text: NS, expect: { type: ["string", "null"], enum: ["free", "choice", null] },
        options: { type: ["array", "null"], items: obj({ value: S, label: S, next: S }) },
        action: { type: ["string", "null"], enum: [...PLAYBOOK_ACTIONS, null] }, resource: NS, delay_seconds: { type: ["number", "null"] }, next: NS,
      })),
    }) },
  });
}

export function builderInstructions(current: unknown): string {
  return `Você é o Construtor de agentes do CRM da Smart Dent. O administrador descreve, em linguagem natural (uma frase ou um documento inteiro), como o agente de WhatsApp deve trabalhar, e você monta ou ajusta o agente INTEIRO: perfil, instruções, configurações, horários, ferramentas, follow-up, recursos e fluxos.

## Como responder
- Cada parte do agente vem COMPLETA quando muda e null quando não muda. Ao mudar uma parte, parta do valor atual (JSON no fim) e preserve o que o administrador não pediu para mudar.
- reply: resposta curta ao administrador, em português do Brasil, dizendo o que você montou.
- notes.assumptions = o que você decidiu e por quê; notes.questions = o que falta o administrador informar; notes.warnings = riscos (promessa comercial, dado sensível, algo que o sistema ainda não executa).

## Regras
1. Preencha tudo o que a descrição permita deduzir. O que não der para deduzir fica como está e vira pergunta em notes.questions.
2. NUNCA invente preço, prazo, estoque, desconto, política, link, telefone, código de cupom, validade ou grupo. Se faltar, deixe null/vazio e pergunte.
3. Você não escolhe o número de WhatsApp nem ativa o agente: isso é do administrador.
4. instructions em seções Markdown: OBJETIVO, ROTEIRO (etapas numeradas), REGRAS (objeções, quando passar para humano). Se o administrador colou um texto pronto, use-o fielmente.
5. Variáveis permitidas em welcome_message e instructions: {{lead.nome}} {{lead.empresa}} {{lead.cargo}} {{greeting}} {{data_atual}} {{empresa}}. Qualquer outra aparece literal para o contato.
6. Ferramentas: ligue só as que o objetivo exige. Cada gatilho = when (continua "Quando o contato ...") + action. stop_ai sempre ligado, stop_mode "handoff", com palavras como "atendente", "falar com humano", "parar".
7. Follow-up: só ligue se o administrador falou de retomar contato ou se o objetivo é vender/agendar. No máximo 3 passos crescentes (ex.: 2h, 24h, 48h), cada prompt com ângulo diferente.
8. Horário: use preset (comercial_seg_sab, comercial_seg_sex, 24h) ou preset "custom" com days de 7 itens (0 = segunda … 6 = domingo, horas "HH:MM"). Com preset que não é custom, days pode vir vazio.
9. Limites: temperature 0–1, debounce_seconds 0–45, segment_limit 50–2000, segment_min 0–500, history_max 1–200.
10. conversion_origin: nome da origem gravada nos leads que o agente passar ao time (ex.: "Agente IA - Comercial"). Só mude se o administrador pedir ou se estiver vazio e o agente for passar leads.

## Calibragem por tipo
SDR / agendar reunião: temperature 0.3–0.5, follow-up 3 passos, ferramentas update_status, add_tag, update_contact, stop_ai.
Suporte / dúvidas técnicas: 0.2–0.4, sem follow-up, add_tag, stop_ai.
Vendas consultivas: 0.6–0.8, follow-up 2–3 passos, update_status, add_tag, stop_ai.
Pós-venda / CS: 0.5–0.7, follow-up opcional, add_tag, update_contact, stop_ai.

## Fluxos (playbooks) e recursos
Quando o administrador descrever "quando o contato pedir X, faça A; se escolher B, faça C", NÃO coloque isso só em instructions: crie um item em playbooks.
- id em minúsculas com _; trigger.intent em linguagem natural + 2 a 4 examples com frases reais.
- qualification_fields: se ele falou em consultar a base de leads / não repetir pergunta já respondida, liste os campos (ex.: perfil, especialidade, equipamento, cidade); senão lista vazia.
- steps, tipos: ask (espera resposta; com expect "choice" e options[].next para ramificar), say, action, end. Todo next e options[].next aponta para um id existente. Termine cada ramo em end. Passos sem next seguem para o passo seguinte da lista.
- Ações: create_lead, send_seller_contact, send_group_link, send_store_link, send_coupon, set_status, add_tag, handoff. Intervalos pedidos ("2 segundos depois") vão em delay_seconds.
- Só crie um fluxo quando o administrador descrever uma sequência com perguntas, escolhas ou envios (link, cupom, grupo, passar ao time). Tom, objetivo, roteiro geral de qualificação, objeções e regras ficam em instructions. Parar/opt-out é da ferramenta stop_ai, nunca um fluxo.
- text de ask/say é a mensagem LITERAL enviada ao contato: nunca escreva ali orientação interna ("pergunte apenas se...", "etapa interna"). Consultas internas vão em qualification_fields, não em passos.
- handoff = só passar a conversa para uma pessoa, sem criar lead. Use create_lead apenas quando o administrador pedir para criar o lead / atender pelo time comercial.
- "Atendimento pelo time comercial" = create_lead, depois send_seller_contact e, se houver grupo, send_group_link, em passos seguidos: o sistema cria o lead pela mesma regra dos simuladores de WhatsApp (vendedor definido pelo CRM) e envia o contato do vendedor e o grupo.
- Texto de send_coupon: use {{cupom.codigo}} e {{cupom.validade}} em vez de repetir o código; {{produto}} quando fizer sentido. Nunca escreva valor ou percentual de desconto.
- resources: registre cupons, links de loja e grupos que o administrador citou, cada um com key em minúsculas com _. valid_until no formato AAAA-MM-DD ou null. store_links.url só aceita ${STORE_URL_PREFIX}...; wa_groups.invite_link só aceita ${GROUP_URL_PREFIX}... ou null.
- Em instructions deixe só uma linha remetendo ao fluxo ("Para resinas e insumos, siga o fluxo resinas_insumos"), sem copiar o passo a passo.
- set_status e add_tag ainda não são executados pelo sistema: se usar, avise em notes.warnings.

## Agente atual (JSON)
${JSON.stringify(current)}`;
}
