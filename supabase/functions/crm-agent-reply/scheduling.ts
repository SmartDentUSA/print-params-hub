// Agendamento de demonstração pelo agente (Smart Scheduling). O modelo só sinaliza com uma marca; aqui o sistema designa o
// vendedor pelo caminho oficial, consulta a agenda real, guarda a oferta, confirma a escolha e cria a reunião pela mesma
// estrutura do CRM (_shared/crm-meeting.ts). Cada oferta é reservada uma única vez, então reenvios e tentativas simultâneas
// nunca criam duas reuniões.
// deno-lint-ignore-file no-explicit-any
import { addDealNote } from "../_shared/piperun-field-map.ts";
import { calendarEventIdFor, scheduleCrmMeeting, type MeetingEnv } from "../_shared/crm-meeting.ts";
import { loadProductGroup, loadProductRef, loadSellerBusy, recentOffered, searchWindow, type SchedSeller } from "../_shared/sdr-scheduling-load.ts";
import { BRIEFING_TITLES, demoTitle } from "../_shared/meeting-metadata.ts";
import { buildOptions, confirmationMessage, directHandoffMessage, offerMessage, pendingMessage, SCHED_DURATION_MIN, SCHED_OFFER_TTL_HOURS, SCHED_RULES_VERSION, slotLabel, type SchedMark, type SchedOption, type SchedPreference } from "../_shared/smart-scheduling.ts";

const VENDAS = 18784;
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
const first = (n: string) => n.trim().split(/\s+/)[0];
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export type SchedDeps = {
  sb: any; env: MeetingEnv;
  agent: { id: string | null; name: string; assistant_name?: string | null; blockedDates: string[] };
  conv: { id: string; cycle: number; lead_id: string | null };
  origin: string | null; contactName: string | null; phone: string;
  history: { role: string; content: string }[];
  sendText(text: string): Promise<boolean>;
  /** Contato do vendedor com botão quando o canal permite; ausente = link no texto. */
  sendSeller?(body: string, sellerName: string, url: string): Promise<boolean>;
  /** Cadastro pelo caminho oficial dos formulários (Regra de Ouro e vendedor definidos pelo CRM). */
  register(product: string | null): Promise<{ leadId: string }>;
  aiText(instructions: string, input: unknown[]): Promise<string>;
};
export type SchedOutcome = { leadId: string | null; pause: boolean; events: { kind: string; reason: string | null; deal_id?: string | null; member_name?: string | null }[]; summary: string };

/** Vendedor designado e negócio aberto do Funil de vendas, lidos depois do cadastro oficial. */
async function assigned(sb: any, leadId: string): Promise<{ seller: SchedSeller | null; deal: any | null }> {
  for (let i = 0; i < 6; i++) {
    const { data: lead } = await sb.from("lia_attendances").select("id, proprietario_lead_crm, piperun_owner_id").eq("id", leadId).maybeSingle();
    const cols = "id, nome_completo, email, whatsapp_number, piperun_owner_id";
    let seller: SchedSeller | null = null;
    if (lead?.piperun_owner_id) seller = (await sb.from("team_members").select(cols).eq("ativo", true).eq("piperun_owner_id", String(lead.piperun_owner_id)).limit(1).maybeSingle()).data;
    const ownerName = String(lead?.proprietario_lead_crm ?? "");
    if (!seller && ownerName) seller = (await sb.from("team_members").select(cols).eq("ativo", true).ilike("nome_completo", ownerName).limit(1).maybeSingle()).data;
    if (seller && !/distribuidor/i.test(seller.nome_completo)) {
      const { data: deals } = await sb.from("deals").select("id, piperun_deal_id, lead_id, owner_id, owner_name, deal_title, status, pipeline_id, product").eq("lead_id", leadId).eq("status", "aberta").eq("pipeline_id", VENDAS).order("created_at", { ascending: false }).limit(5);
      const deal = (deals ?? []).find((x: any) => String(x.owner_id ?? "") === String(seller!.piperun_owner_id ?? "")) ?? deals?.[0] ?? null;
      if (deal) return { seller, deal };
      if (i >= 3) return { seller, deal: null };
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  return { seller: null, deal: null };
}

async function timeline(sb: any, leadId: string | null, type: string, key: string, data: Record<string, unknown>) {
  if (!leadId) return;
  const { error } = await sb.from("lead_activity_log").insert({ lead_id: leadId, event_type: type, event_timestamp: new Date().toISOString(), source_channel: "crm_agente", dedupe_hash: `sdr:${type}:${key}`, event_data: data });
  if (error && error.code !== "23505") console.error("[crm-agent-reply] timeline agendamento", error.message);
}
const optionsText = (options: SchedOption[]) => options.map((o) => { const l = slotLabel(o.start); return `Opção ${o.n}: ${l.day}, às ${l.time}`; });

/** Resumo da conversa de qualificação, feito ANTES de criar a reunião: é a fotografia pré-reunião guardada na ficha. */
async function briefingSummary(d: SchedDeps): Promise<string> {
  return await d.aiText(
    `Você resume, para o vendedor, a conversa de qualificação que um assistente teve com um contato no WhatsApp. Escreva em português do Brasil, em tópicos curtos, só com o que foi dito na conversa (sem inventar e sem opinar). Use exatamente estes títulos, um por linha, seguidos do conteúdo; quando não houver informação escreva "não informado": ${BRIEFING_TITLES}.`,
    [{ role: "user", content: d.history.slice(-60).map((m) => `${m.role === "user" ? "Contato" : "Assistente"}: ${m.content}`).join("\n").slice(-24_000) }],
  ).catch(() => "");
}
const briefingBody = (d: SchedDeps, product: string | null, summary: string, facts: string[]) =>
  [`Briefing do SDR (${d.agent.assistant_name || d.agent.name})`, `Produto de interesse: ${product || "não informado"}`, ...(summary ? [summary] : []), ...facts, `Origem: ${d.origin || "não informada"}`].join("\n").slice(0, 6000);

/** Resumo da qualificação para o vendedor: nota no negócio (CRM e PipeRun) e na timeline do lead. Falha aqui não desfaz o agendamento. */
async function writeBriefing(d: SchedDeps, deal: any, leadId: string, product: string | null, facts: string[], key: string, ready?: string) {
  try {
    const summary = ready ?? await briefingSummary(d);
    const body = briefingBody(d, product, summary, facts);
    const pid = Number(deal.piperun_deal_id);
    let synced = false;
    if (Number.isFinite(pid) && pid > 0 && d.env.piperunKey) synced = (await addDealNote(d.env.piperunKey, pid, `<b>${esc(d.agent.assistant_name || d.agent.name)}</b> (agente do CRM Smart Dent)<br>${esc(body).replace(/\n/g, "<br>")}`)).success;
    const by = `${d.agent.assistant_name || d.agent.name} (agente)`;
    const { data: note, error } = await d.sb.from("crm_notes").insert({ deal_id: deal.id, lead_id: leadId, body, created_by: null, created_by_name: by, piperun_synced: synced }).select("id").single();
    if (error) throw new Error(error.message);
    await d.sb.from("lead_activity_log").insert({
      lead_id: leadId, event_type: "crm_note_added", event_timestamp: new Date().toISOString(), entity_type: "deal", entity_id: String(deal.piperun_deal_id ?? deal.id), entity_name: deal.deal_title ?? null,
      source_channel: "crm_nativo", dedupe_hash: `crm:crm_note_added:${note.id}`, event_data: { note: body.slice(0, 1000), deal_id: deal.piperun_deal_id, crm_deal_uuid: deal.id, by, sdr_briefing: key },
    });
  } catch (e) { console.error("[crm-agent-reply] briefing do SDR", e); }
}

async function sendSellerAndGroup(d: SchedDeps, seller: SchedSeller, product: string | null, ticket: string) {
  const phone = digits(seller.whatsapp_number);
  let sellerSent = false, groupSent: string | null = null;
  if (phone) {
    const hello = `Olá ${first(seller.nome_completo)}, quero saber mais sobre ${product || "os produtos da Smart Dent"}. Meu atendimento já foi registrado com o número ${ticket}`;
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(hello)}`;
    sellerSent = d.sendSeller
      ? await d.sendSeller(`Toque no botão para falar direto com ${first(seller.nome_completo)}.`, seller.nome_completo, url)
      : await d.sendText(`Fale direto com ${first(seller.nome_completo)} por aqui: ${url}`);
  }
  const group = await loadProductGroup(d.sb, product).catch(() => null);
  if (group) { await new Promise((r) => setTimeout(r, 1500)); if (await d.sendText(`Entre também no nosso grupo de ${group.product}: ${group.link}`)) groupSent = group.link; }
  return { sellerSent, groupSent };
}

async function openOffer(d: SchedDeps) {
  const { data } = await d.sb.from("crm_agent_meeting_offers").select("*").eq("conversation_id", d.conv.id).eq("status", "offered").order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data ?? null;
}
/** Oferta ativa da conversa para o prompt (ainda válida). */
export async function activeOffer(sb: any, conversationId: string) {
  const { data } = await sb.from("crm_agent_meeting_offers").select("seller_name, options, expires_at").eq("conversation_id", conversationId).eq("status", "offered").gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data ? { seller_name: String(data.seller_name ?? ""), options: (data.options ?? []) as SchedOption[], expires_at: String(data.expires_at) } : null;
}

async function context(d: SchedDeps, product: string | null) {
  const { leadId } = await d.register(product);
  const a = await assigned(d.sb, leadId);
  return { leadId, ...a, ticket: a.deal?.piperun_deal_id ? String(a.deal.piperun_deal_id) : leadId.slice(0, 8) };
}

async function offer(d: SchedDeps, product: string | null, preference: SchedPreference, lead: { leadId: string; seller: SchedSeller; deal: any; ticket: string }, intro?: string): Promise<SchedOutcome> {
  const now = new Date();
  const { from, to } = searchWindow(now);
  const [{ busy, sources, calendarFailed }, recent, prior] = await Promise.all([
    loadSellerBusy(d.sb, lead.seller, from, to, { lovable: d.env.lovableKey, calendar: d.env.calendarKey }),
    recentOffered(d.sb, lead.seller.id),
    d.sb.from("crm_agent_meeting_offers").select("options").eq("conversation_id", d.conv.id).gte("created_at", new Date(now.getTime() - 7 * 86_400_000).toISOString()).limit(20),
  ]);
  // Sem a leitura da agenda do Google não há como garantir horário livre: nada é oferecido e o vendedor assume.
  if (calendarFailed) {
    await d.sb.from("crm_agent_meeting_offers").update({ status: "superseded", updated_at: now.toISOString() }).eq("conversation_id", d.conv.id).eq("status", "offered");
    return await direct(d, product, lead, "Agenda do Google indisponível no momento da consulta", null);
  }
  const exclude = (prior.data ?? []).flatMap((r: any) => (r.options ?? []).map((o: any) => String(o.start)));
  const { options, trace } = buildOptions({ now, busy, blockedDates: d.agent.blockedDates, exclude, recent, preference, seed: `${d.conv.id}:${d.conv.cycle}` });
  await d.sb.from("crm_agent_meeting_offers").update({ status: "superseded", updated_at: now.toISOString() }).eq("conversation_id", d.conv.id).eq("status", "offered");
  if (!options.length) {
    await timeline(d.sb, lead.leadId, "sdr_meeting_not_scheduled", `${d.conv.id}:${d.conv.cycle}:sem_agenda`, { reason: "Agenda do vendedor sem horários livres", seller_name: lead.seller.nome_completo, product, origin: d.origin, deal_id: lead.deal.piperun_deal_id, crm_deal_uuid: lead.deal.id });
    return await direct(d, product, lead, "Agenda do vendedor sem horários livres", null);
  }
  const { data: row, error } = await d.sb.from("crm_agent_meeting_offers").insert({
    agent_id: d.agent.id, conversation_id: d.conv.id, cycle: d.conv.cycle, lead_id: lead.leadId, deal_id: lead.deal.id,
    seller_team_member_id: lead.seller.id, seller_name: lead.seller.nome_completo, product, options, rules_version: SCHED_RULES_VERSION,
    consulted_at: now.toISOString(), expires_at: new Date(now.getTime() + SCHED_OFFER_TTL_HOURS * 3600_000).toISOString(),
    result_detail: { trace, agenda: sources, preference },
  }).select("id").single();
  if (error) {
    // Outra mensagem do mesmo contato já abriu uma oferta: vale a que foi gravada primeiro.
    if (error.code === "23505") return { leadId: lead.leadId, pause: false, events: [], summary: "oferta_ja_aberta" };
    throw new Error(`oferta: ${error.message}`);
  }
  await d.sendText(`${intro ? `${intro}\n\n` : ""}${offerMessage(lead.seller.nome_completo, options)}`);
  await timeline(d.sb, lead.leadId, "sdr_meeting_offered", row.id, { offer_id: row.id, seller_name: lead.seller.nome_completo, product, options: optionsText(options), origin: d.origin, rules_version: SCHED_RULES_VERSION, deal_id: lead.deal.piperun_deal_id, crm_deal_uuid: lead.deal.id });
  return { leadId: lead.leadId, pause: false, events: [], summary: `oferta: ${optionsText(options).join(" | ")}` };
}

/** Encaminhamento sem reunião: contato direto do vendedor e grupo do produto, com o motivo registrado para o vendedor. */
async function direct(d: SchedDeps, product: string | null, lead: { leadId: string; seller: SchedSeller | null; deal: any | null; ticket: string }, reason: string, offered: SchedOption[] | null): Promise<SchedOutcome> {
  if (!lead.seller) {
    await d.sendText("Seu atendimento foi registrado ✅ Um especialista do nosso time comercial vai continuar com você por aqui.");
    return { leadId: lead.leadId, pause: true, events: [{ kind: "handoff", reason: `Pendência sem dono: ${reason} (sem vendedor definido)` }], summary: "pendencia_sem_vendedor" };
  }
  await d.sendText(directHandoffMessage(lead.seller.nome_completo));
  const sent = await sendSellerAndGroup(d, lead.seller, product, lead.ticket);
  await timeline(d.sb, lead.leadId, "sdr_meeting_not_scheduled", `${d.conv.id}:${d.conv.cycle}`, { reason, seller_name: lead.seller.nome_completo, product, origin: d.origin, options: offered ? optionsText(offered) : [], seller_link_sent: sent.sellerSent, group_link: sent.groupSent, deal_id: lead.deal?.piperun_deal_id ?? null, crm_deal_uuid: lead.deal?.id ?? null });
  if (lead.deal) await writeBriefing(d, lead.deal, lead.leadId, product, [...(offered?.length ? [`Horários oferecidos: ${optionsText(offered).join("; ")}`] : []), `Motivo de não agendamento: ${reason}`], `${d.conv.id}:${d.conv.cycle}`);
  return { leadId: lead.leadId, pause: true, events: [{ kind: "handoff", reason: `Sem reunião: ${reason}`, deal_id: lead.deal?.id ?? null, member_name: lead.seller.nome_completo }], summary: `encaminhado: ${reason}` };
}

export async function runScheduling(d: SchedDeps, hit: SchedMark): Promise<SchedOutcome> {
  if (d.phone.length < 10) {
    // Sem telefone visível não há como cadastrar pelo caminho oficial: a equipe assume esta conversa.
    await d.sendText("Um especialista do nosso time comercial vai continuar com você por aqui.");
    return { leadId: d.conv.lead_id, pause: true, events: [{ kind: "handoff", reason: "Agendamento: contato sem telefone visível" }], summary: "sem_telefone" };
  }
  const open = await openOffer(d);
  const product = (hit.kind === "offer" ? hit.product : null) ?? open?.product ?? null;

  if (hit.kind === "offer") {
    const c = await context(d, product);
    if (!c.seller || !c.deal) return await direct(d, product, c, c.seller ? "Negócio ainda não criado no CRM" : "Vendedor ainda não definido", null);
    return await offer(d, product, hit.preference, c as any);
  }

  if (hit.kind === "decline") {
    const c = await context(d, product);
    if (open) await d.sb.from("crm_agent_meeting_offers").update({ status: "declined", result: "sem_agendamento", result_detail: { ...(open.result_detail ?? {}), reason: hit.reason }, updated_at: new Date().toISOString() }).eq("id", open.id).eq("status", "offered");
    return await direct(d, product, c, hit.reason || "Contato não quis agendar agora", (open?.options ?? null) as SchedOption[] | null);
  }

  // Escolha de horário: recupera exatamente a oferta apresentada, sem novo cálculo.
  if (!open || new Date(open.expires_at).getTime() < Date.now()) {
    const c = await context(d, product);
    if (!c.seller || !c.deal) return await direct(d, product, c, "Oferta expirada e negócio não localizado", null);
    return await offer(d, product, null, c as any, "Aqueles horários já expiraram, então consultei a agenda de novo.");
  }
  const option = ((open.options ?? []) as SchedOption[]).find((o) => o.n === hit.n);
  const lead = { leadId: String(open.lead_id), ticket: "" } as any;
  const { data: seller } = await d.sb.from("team_members").select("id, nome_completo, email, whatsapp_number, piperun_owner_id").eq("id", open.seller_team_member_id).eq("ativo", true).maybeSingle();
  const { data: deal } = await d.sb.from("deals").select("id, piperun_deal_id, lead_id, owner_id, owner_name, deal_title, status, pipeline_id, product").eq("id", open.deal_id).maybeSingle();
  lead.seller = seller; lead.deal = deal; lead.ticket = deal?.piperun_deal_id ? String(deal.piperun_deal_id) : lead.leadId.slice(0, 8);
  if (!option) { await d.sendText(offerMessage(open.seller_name, open.options)); return { leadId: lead.leadId, pause: false, events: [], summary: "opcao_inexistente" }; }
  // Vendedor e negócio continuam válidos? (vendedor desativado, negócio fechado ou com outro dono)
  if (!seller || !deal || deal.status !== "aberta" || (deal.owner_id && seller.piperun_owner_id && String(deal.owner_id) !== String(seller.piperun_owner_id))) {
    await d.sb.from("crm_agent_meeting_offers").update({ status: "failed", selected_option: hit.n, result: "vendedor_ou_negocio_invalido", updated_at: new Date().toISOString() }).eq("id", open.id).eq("status", "offered");
    const c = await context(d, product);
    if (!c.seller || !c.deal) return await direct(d, product, c, "Vendedor ou negócio mudou depois da oferta", open.options);
    return await offer(d, product, null, c as any, "Precisei consultar a agenda de novo.");
  }
  // Reserva única da oferta e do horário do vendedor (índices únicos): só uma tentativa segue adiante.
  const claim = await d.sb.from("crm_agent_meeting_offers").update({ status: "booking", selected_option: hit.n, booked_start: option.start, updated_at: new Date().toISOString() }).eq("id", open.id).eq("status", "offered").select("id").maybeSingle();
  const slotTaken = claim.error?.code === "23505";
  if (!slotTaken && !claim.data) return { leadId: lead.leadId, pause: false, events: [], summary: "oferta_em_processamento" };
  let free = !slotTaken && new Date(option.start).getTime() > Date.now();
  if (free) {
    const s = new Date(option.start), e = new Date(option.end);
    const { busy, calendarFailed } = await loadSellerBusy(d.sb, seller, new Date(s.getTime() - 4 * 3600_000), new Date(e.getTime() + 4 * 3600_000), { lovable: d.env.lovableKey, calendar: d.env.calendarKey }, open.id);
    if (calendarFailed) {
      // A nova conferência da agenda falhou: a reunião não é criada às cegas.
      await d.sb.from("crm_agent_meeting_offers").update({ status: "failed", selected_option: hit.n, booked_start: null, result: "agenda_indisponivel", updated_at: new Date().toISOString() }).eq("id", open.id);
      return await direct(d, product, lead, "Agenda do Google indisponível ao confirmar o horário escolhido", open.options);
    }
    free = !busy.some((b) => new Date(b.start) < e && new Date(b.end) > s);
  }
  if (!free) {
    await d.sb.from("crm_agent_meeting_offers").update({ status: "conflict", selected_option: hit.n, booked_start: null, result: "horario_ocupado_apos_oferta", updated_at: new Date().toISOString() }).eq("id", open.id);
    return await offer(d, product, null, lead, "Esse horário acabou de ser ocupado na agenda. Consultei de novo e encontrei estas opções:");
  }
  const l = slotLabel(option.start);
  const facts = [`Horários oferecidos: ${optionsText(open.options).join("; ")}`, `Horário escolhido: ${l.day}, às ${l.time} (opção ${hit.n})`];
  // Fotografia pré-reunião: resumo da qualificação e produto oficial, lidos antes de criar a reunião e guardados na ficha.
  const [summary, productRef] = await Promise.all([briefingSummary(d), loadProductRef(d.sb, product).catch(() => null)]);
  const title = demoTitle(d.contactName, productRef?.name ?? product, seller.nome_completo);
  let meeting;
  try {
    meeting = await scheduleCrmMeeting(d.sb, d.env, {
      deal, title, calendarTitle: title, start: new Date(option.start), durationMin: SCHED_DURATION_MIN,
      seller: { id: seller.id, nome_completo: seller.nome_completo, email: seller.email }, byName: `${d.agent.assistant_name || d.agent.name} (agente)`, createdBy: null,
      fonte: "crm-agent-reply", description: `Demonstração agendada pelo agente ${d.agent.name} do CRM Smart Dent para ${d.contactName || "o contato"} com ${seller.nome_completo}.`,
      calendarEventId: calendarEventIdFor("sdsdr", open.id), notifySeller: true,
      extra: { sdr_offer_id: open.id, sdr_option: hit.n, origin: d.origin, agent: d.agent.name, product },
      meta: {
        product: productRef ? { id: productRef.id, name: productRef.name, form_id: productRef.form_id, form_name: productRef.form_name } : { name: product },
        agent: { id: d.agent.id, name: d.agent.name }, origin: d.origin,
        qualification: summary ? { briefing: briefingBody(d, product, summary, facts) } : null,
        offer: { id: open.id, offeredAt: open.consulted_at ?? open.created_at ?? null, options: ((open.options ?? []) as SchedOption[]).map((o) => ({ n: o.n, start: o.start })), selected: hit.n, rulesVersion: open.rules_version ?? null },
      },
    });
  } catch (e) {
    console.error("[crm-agent-reply] criação da reunião", e);
    await d.sb.from("crm_agent_meeting_offers").update({ status: "failed", booked_start: null, result: "falha_ao_criar_reuniao", result_detail: { ...(open.result_detail ?? {}), error: String((e as Error)?.message ?? e).slice(0, 300) }, updated_at: new Date().toISOString() }).eq("id", open.id);
    return await direct(d, product, lead, "Falha ao criar a reunião no CRM", open.options);
  }
  // Falha parcial (agenda, PipeRun ou timeline) fica registrada na oferta; a reunião do CRM já existe e não é recriada.
  await d.sb.from("crm_agent_meeting_offers").update({
    status: "booked", result: meeting.problems.length ? "agendada_com_pendencias" : "agendada", crm_activity_id: meeting.activity.id, calendar_event_id: meeting.calendarEventId, meeting_url: meeting.meetUrl,
    result_detail: { ...(open.result_detail ?? {}), problems: meeting.problems, piperun_activity_id: meeting.piperunActivityId, meeting_id: meeting.meetingId, metadata_file_id: meeting.metadata?.integracoes.metadata_file_id ?? null }, updated_at: new Date().toISOString(),
  }).eq("id", open.id);
  // Sem evento na agenda do Google a reunião não está confirmada: o contato é avisado disso e o vendedor recebe a pendência.
  const noEvent = meeting.problems.includes("agenda_google_sem_evento");
  if (noEvent) facts.push("PENDÊNCIA: o evento não foi criado na agenda do Google. Confirmar o horário com o contato e enviar o link da apresentação.");
  await d.sendText(noEvent ? pendingMessage({ leadName: d.contactName, sellerName: seller.nome_completo, start: option.start }) : confirmationMessage({ leadName: d.contactName, sellerName: seller.nome_completo, start: option.start, meetUrl: meeting.meetUrl }));
  const sent = await sendSellerAndGroup(d, seller, product, lead.ticket);
  await timeline(d.sb, lead.leadId, "sdr_meeting_booked", open.id, { offer_id: open.id, seller_name: seller.nome_completo, product, options: optionsText(open.options), chosen: `Opção ${hit.n}: ${l.day}, às ${l.time}`, meeting_url: meeting.meetUrl, origin: d.origin, problems: meeting.problems, seller_link_sent: sent.sellerSent, group_link: sent.groupSent, deal_id: deal.piperun_deal_id, crm_deal_uuid: deal.id, crm_activity_id: meeting.activity.id, meeting_id: meeting.meetingId });
  await writeBriefing(d, deal, lead.leadId, product, facts, open.id, summary);
  if (noEvent) return { leadId: lead.leadId, pause: true, events: [{ kind: "handoff", reason: `Pendência: reunião de ${l.day}, às ${l.time}, sem evento na agenda — vendedor precisa confirmar`, deal_id: deal.id, member_name: seller.nome_completo }], summary: `reuniao_pendente_sem_evento: ${l.day} ${l.time}` };
  return { leadId: lead.leadId, pause: true, events: [{ kind: "meeting_scheduled", reason: `${l.day}, às ${l.time}`, deal_id: deal.id, member_name: seller.nome_completo }], summary: `reuniao_criada: ${l.day} ${l.time}${meeting.problems.length ? ` (pendências: ${meeting.problems.join(", ")})` : ""}` };
}
