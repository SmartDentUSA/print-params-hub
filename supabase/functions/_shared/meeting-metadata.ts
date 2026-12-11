// Ficha (metadados) de cada reunião do CRM — regras puras, sem banco nem rede.
// A ficha nasce na confirmação do agendamento, guarda a fotografia do que se sabia ANTES da reunião (nunca reescrita) e
// recebe depois apenas os vínculos técnicos: evento da agenda, transcrição e situação no Revenue Intelligence.
// O que não é conhecido fica null ou com um estado explícito; nada é inventado.
// deno-lint-ignore-file no-explicit-any

import { fieldVisible, normText, type FormAnswer, type FormField } from "./sdr-adaptive.ts";

export const MEETING_METADATA_SCHEMA = "1.1";
/** "Meet Recordings" de oraculosmartdent@gmail.com: onde o Google guarda as anotações/transcrições das reuniões. */
export const MEET_NOTES_FOLDER_ID = "1yiMle9IVXelCuGBr-HVQnrJ0aIRxUsUJ";
/** Pasta interna das fichas, na raiz do Drive da conta das transcrições (os documentos originais não são movidos nem renomeados). */
export const METADATA_FOLDER_NAME = "Metadados das reuniões (uso interno)";
export const metadataFileName = (meetingId: string) => `metadata_${meetingId}.json`;

const clean = (v: unknown, max = 300): string | null => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s ? s.slice(0, max) : null; };
const mail = (v: unknown) => String(v ?? "").trim().toLowerCase();

/** Nome da reunião para leitura humana. O vínculo técnico usa sempre os identificadores, nunca este nome. */
export function demoTitle(leadName: string | null | undefined, product: string | null | undefined, sellerName: string | null | undefined): string {
  return ["Demonstração", clean(leadName, 80), clean(product, 80), clean(sellerName, 60)].filter(Boolean).join(" | ").slice(0, 240);
}
/** Código da sala a partir do link do Meet (abc-defg-hij). */
export function meetCode(url: string | null | undefined): string | null {
  const m = /meet\.google\.com\/([a-z0-9]{3,4}-[a-z0-9]{3,4}-[a-z0-9]{3,4})/i.exec(String(url ?? ""));
  return m ? m[1].toLowerCase() : null;
}
/** Propriedades privadas do evento na agenda (só texto, só quem tem a agenda enxerga): identificam vendedor, lead e negócio. */
export function eventPrivateProps(i: { source: string; meetingId: string; leadId?: string | null; dealId?: string | null; piperunDealId?: unknown; sellerId?: string | null; sellerEmail?: string | null }): Record<string, string> {
  const out: Record<string, string> = { source: i.source, meeting_id: i.meetingId, schema: MEETING_METADATA_SCHEMA };
  if (i.leadId) out.lead_id = i.leadId;
  if (i.dealId) out.deal_id = i.dealId;
  if (i.piperunDealId != null && String(i.piperunDealId)) out.piperun_deal_id = String(i.piperunDealId);
  if (i.sellerId) out.seller_team_member_id = i.sellerId;
  if (i.sellerEmail) out.seller_email = mail(i.sellerEmail);
  return out;
}

export type Blocking = "blocks" | "free" | "undetermined";
/**
 * Um evento da agenda compartilhada ocupa este vendedor?
 * - evento do sistema (propriedades privadas): só o vendedor responsável, ou quem também é convidado;
 * - evento manual: convidados (quem recusou fica livre); se os convidados da equipe são outras pessoas, este vendedor está livre;
 * - sem como saber de quem é o compromisso: "undetermined" — quem chama trata como ocupado.
 */
export function eventBlocksSeller(ev: any, seller: { id: string; email: string | null }, teamEmails: Iterable<string>): Blocking {
  if (!ev || ev.status === "cancelled" || ev.transparency === "transparent") return "free";
  if (["workingLocation", "birthday"].includes(String(ev.eventType ?? ""))) return "free";
  const me = mail(seller.email);
  const attendees = (Array.isArray(ev.attendees) ? ev.attendees : []).filter((a: any) => a && !a.resource);
  const mine = me ? attendees.find((a: any) => mail(a.email) === me) : null;
  const invited = !!mine && mine.responseStatus !== "declined";
  const priv = ev.extendedProperties?.private ?? {};
  const owner = String(priv.seller_team_member_id ?? "").trim(), ownerMail = mail(priv.seller_email);
  if (owner || ownerMail) return owner === seller.id || (!!me && ownerMail === me) || invited ? "blocks" : "free";
  if (mine) return invited ? "blocks" : "free";
  // A conta dona da agenda aparece em todo evento com convidados: não identifica de quem é o compromisso.
  const organizer = new Set([mail(ev.organizer?.email), mail(ev.creator?.email), ...attendees.filter((a: any) => a.self || a.organizer).map((a: any) => mail(a.email))].filter(Boolean));
  const team = new Set([...teamEmails].map(mail).filter(Boolean));
  const others = attendees.filter((a: any) => { const e = mail(a.email); return e && team.has(e) && !organizer.has(e) && a.responseStatus !== "declined"; });
  return others.length ? "free" : "undetermined";
}

const SECTION_KEYS: Array<[RegExp, string]> = [
  [/^resumo da conversa/i, "resumo"], [/^informa[cç][oõ]es coletadas/i, "informacoes_coletadas"], [/^necessidades/i, "necessidades"],
  [/^equipamentos existentes/i, "equipamentos_existentes"], [/^obje[cç][oõ]es/i, "objecoes"], [/^d[uú]vidas t[eé]cnicas/i, "duvidas_tecnicas"],
  [/^expectativas/i, "expectativas"], [/^conte[uú]dos enviados/i, "conteudos_enviados"],
];
export const BRIEFING_TITLES = "Resumo da conversa / Informações coletadas / Necessidades / Equipamentos existentes / Objeções / Dúvidas técnicas / Expectativas / Conteúdos enviados";
export type BriefingSections = Record<"resumo" | "informacoes_coletadas" | "necessidades" | "equipamentos_existentes" | "objecoes" | "duvidas_tecnicas" | "expectativas" | "conteudos_enviados", string | null>;
/** Separa o resumo do SDR pelos títulos pedidos; "não informado" e seção ausente viram null. */
export function parseBriefingSections(text: string | null | undefined): BriefingSections {
  const out: any = Object.fromEntries(SECTION_KEYS.map(([, k]) => [k, null]));
  let cur: string | null = null;
  const buf: Record<string, string[]> = {};
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.replace(/^[\s#*\-•]+/, "").replace(/\*+/g, "").trim();
    if (!line) continue;
    const hit = SECTION_KEYS.find(([re]) => re.test(line));
    if (hit) {
      cur = hit[1];
      const rest = line.replace(hit[0], "").replace(/^[\s:–—-]+/, "").trim();
      buf[cur] = rest ? [rest] : [];
    } else if (cur) buf[cur].push(line);
  }
  for (const [k, lines] of Object.entries(buf)) {
    const v = lines.join("\n").trim();
    out[k] = !v || /^n[aã]o informad[oa]s?\.?$/i.test(v) ? null : v.slice(0, 2000);
  }
  return out as BriefingSections;
}

export type FormSnapshotField = {
  field_id: string; nome: string; obrigatorio: boolean; condicoes: unknown | null; aplicavel: boolean;
  estado: "respondido" | "pendente" | "nao_aplicavel"; valor: string | null; respondido_em: string | null; origem: "formulario" | "cadastro" | null;
};
/**
 * Fotografia das respostas do formulário oficial do produto no momento do agendamento.
 * - só valem respostas registradas até `at` (o que chega depois nunca muda esta fotografia);
 * - campo cuja condição de exibição não se aplica ao lead é "nao_aplicavel" e fica fora da cobertura;
 * - campo aplicável sem resposta é "pendente"; a cobertura é respondidos ÷ aplicáveis.
 */
export function formSnapshot(i: { form: { id: string; name: string }; fields: FormField[]; lead: Record<string, unknown> | null; answers: FormAnswer[]; at: string }) {
  const limit = new Date(i.at).getTime();
  const valid = i.answers.filter((a) => String(a.value ?? "").trim() && (!a.created_at || new Date(a.created_at).getTime() <= limit))
    .sort((a, b) => new Date(a.created_at ?? 0).getTime() - new Date(b.created_at ?? 0).getTime());
  const byId = new Map<string, FormAnswer>(), byLabel = new Map<string, FormAnswer>();
  for (const a of valid) { if (a.field_id) byId.set(a.field_id, a); if (a.field_label) byLabel.set(normText(a.field_label), a); }
  const fields = [...i.fields].sort((a, b) => a.order_index - b.order_index);
  const found = new Map<string, { valor: string; em: string | null; origem: "formulario" | "cadastro" }>();
  for (const f of fields) {
    // Resposta do próprio campo; depois a do mesmo rótulo (formulários são clones); por fim a coluna do cadastro.
    const a = byId.get(f.id) ?? byLabel.get(normText(f.label));
    if (a) { found.set(f.id, { valor: String(a.value).trim().slice(0, 500), em: a.created_at ?? null, origem: "formulario" }); continue; }
    const col = f.db_column && i.lead ? i.lead[f.db_column] : null;
    const v = Array.isArray(col) ? col.join(", ") : col == null || typeof col === "object" ? "" : String(col).trim();
    if (v) found.set(f.id, { valor: v.slice(0, 500), em: null, origem: "cadastro" });
  }
  const values: Record<string, string> = Object.fromEntries([...found].map(([k, v]) => [k, v.valor]));
  const campos: FormSnapshotField[] = fields.map((f) => {
    const aplicavel = fieldVisible(f, values), hit = found.get(f.id);
    const show = (f.conditions as { show_if?: unknown } | null)?.show_if ?? null;
    // Resposta de campo que não se aplica ao lead é guardada, mas não conta na cobertura.
    return { field_id: f.id, nome: f.label.trim(), obrigatorio: !!f.required, condicoes: show, aplicavel, estado: !aplicavel ? "nao_aplicavel" : hit ? "respondido" : "pendente", valor: hit?.valor ?? null, respondido_em: hit?.em ?? null, origem: hit?.origem ?? null };
  });
  const aplicaveis = campos.filter((c) => c.aplicavel), preenchidos = aplicaveis.filter((c) => c.estado === "respondido"), pendentes = aplicaveis.filter((c) => c.estado === "pendente");
  return {
    form_id: i.form.id, form_nome: i.form.name, capturado_em: i.at, campos,
    aplicaveis: aplicaveis.length, preenchidos: preenchidos.length, pendentes: pendentes.length, nao_aplicaveis: campos.length - aplicaveis.length,
    obrigatorios_pendentes: pendentes.filter((c) => c.obrigatorio).map((c) => c.nome),
    cobertura_pct: aplicaveis.length ? Math.round((preenchidos.length / aplicaveis.length) * 100) : null,
  };
}
export type FormSnapshot = ReturnType<typeof formSnapshot>;
/** Texto da fotografia para a análise pós-reunião (o que o SDR sabia e o que faltava saber). */
export function formSnapshotText(s: FormSnapshot | null | undefined, max = 3000): string {
  if (!s?.campos?.length) return "";
  const done = s.campos.filter((c) => c.estado === "respondido").map((c) => `- ${c.nome}: ${c.valor}`), todo = s.campos.filter((c) => c.estado === "pendente").map((c) => `- ${c.nome}${c.obrigatorio ? "" : " (opcional)"}`);
  return [`Formulário oficial "${s.form_nome}" — cobertura ${s.cobertura_pct ?? "—"}% (${s.preenchidos} de ${s.aplicaveis} campos aplicáveis)`, done.length ? `Respondido antes da reunião:\n${done.join("\n")}` : "", todo.length ? `Sem resposta antes da reunião:\n${todo.join("\n")}` : ""].filter(Boolean).join("\n").slice(0, max);
}

/** De onde vem o contexto pré-reunião de uma reunião do Revenue Intelligence (nada é inventado para reuniões antigas). */
export type ContextStatus = "briefing_original" | "ficha_sem_briefing" | "contexto_reconstruido" | "metadados_incompletos" | "sem_vinculo";
// deno-lint-ignore no-explicit-any
export function contextStatus(r: { lead_id: string | null; metadata?: any }): ContextStatus {
  const q = r.metadata?.qualificacao;
  if (q?.origem === "contexto_historico_reconstruido") return "contexto_reconstruido";
  if (q?.briefing_comercial) return "briefing_original";
  if (r.metadata?.identificacao?.meeting_id) return "ficha_sem_briefing";
  return r.lead_id ? "metadados_incompletos" : "sem_vinculo";
}
/**
 * Ficha de uma reunião antiga, montada só com vínculos verificáveis (linha do agendamento e cadastro).
 * Nunca traz briefing nem respostas "pré-reunião": esses campos ficam nulos e a origem diz que é reconstrução.
 */
// deno-lint-ignore no-explicit-any
export function reconstructMetadata(i: { riId: string; happenedAt: string | null; lead: any | null; dealId: string | null; seller: { id: string | null; nome: string | null } | null; state: Record<string, any> | null; title: string; now: string }) {
  if (!i.lead?.id) return null;
  const st = i.state ?? {};
  return {
    schema_version: MEETING_METADATA_SCHEMA,
    identificacao: { meeting_id: String(st.crm_activity_id ?? `historico:${i.riId}`), lead_id: i.lead.id, deal_id: i.dealId, seller_id: i.seller?.id ?? null, product_id: null, form_id: null, origem_conversao: null, agente_agendamento: null, criado_por: String(st.fonte ?? "reconstrucao_historica"), criado_em: i.now },
    lead: { nome: clean(i.lead.nome, 160), especialidade: clean(i.lead.especialidade), cidade: clean(i.lead.cidade), estado: clean(i.lead.uf, 10), perfil_profissional: clean(i.lead.area_atuacao), informacoes_relevantes: null },
    vendedor: { nome: clean(i.seller?.nome ?? st.seller_name, 160), id: i.seller?.id ?? null, email: st.seller_email ? mail(st.seller_email) : null },
    produto: { principal: null, secundarios: [], formulario: null },
    // Nada do que se sabe hoje é apresentado como conhecido antes da reunião.
    qualificacao: { capturado_em: null, origem: "contexto_historico_reconstruido", lead_score_pre: null, necessidades: null, equipamentos_existentes: null, objecoes: null, duvidas_tecnicas: null, expectativas: null, respostas_formulario: null, conteudos_enviados: null, briefing_comercial: null },
    agendamento: { oferta_id: null, data_oferta: null, horarios_apresentados: null, opcao_selecionada: null, regras_versao: null, inicio: st.scheduled_start ?? i.happenedAt, fim: st.scheduled_end ?? null, duracao_min: null, fuso_horario: "America/Sao_Paulo", situacao: "realizada", titulo: i.title, reagendamentos: [] },
    integracoes: {
      google_calendar_id: st.calendar_event_id ? "primary" : null, google_calendar_event_id: st.calendar_event_id ?? null, google_calendar_titulo: st.calendar_title ?? null, google_meet_url: st.meet_url ?? null, meeting_code: meetCode(st.meet_url),
      conference_record_id: null, conference_record_status: "indisponivel_na_integracao", transcript_file_id: st.analysis?.doc_id ?? null, transcript_status: "transcript_linked", transcript_candidatos: [],
      metadata_file_id: null, metadata_file_status: "nao_gravado_reconstrucao", metadata_folder_id: null, piperun: { deal_id: st.deal_id != null ? String(st.deal_id) : null, person_id: null, activity_id: null },
    },
    revenue_intelligence: { status: "importada", ri_meeting_id: i.riId, analysis_id: null, versao_motor: null, versao_playbook: null, processado_em: null },
    atualizado_em: i.now,
  };
}

/** Registro na linha do tempo do lead quando a agenda cancela ou remarca uma reunião (uma vez por mudança). */
// deno-lint-ignore no-explicit-any
export function meetingChangeEvent(kind: "cancelada" | "reagendada", st: Record<string, any>, o: { leadId: string; entityType: string | null; entityId: string | null; channel: string | null; now: string; from?: string; to?: string }) {
  const ref = String(st.crm_activity_id ?? st.calendar_event_id ?? st.deal_id ?? "");
  return {
    lead_id: o.leadId, event_type: kind === "cancelada" ? "reuniao_cancelada" : "reuniao_reagendada", event_timestamp: o.now,
    entity_type: o.entityType ?? "deal", entity_id: o.entityId ?? String(st.deal_id ?? ""), entity_name: st.title ?? "Reunião", source_channel: o.channel ?? "crm_nativo",
    dedupe_hash: kind === "cancelada" ? `meetcancel:${ref}` : `meetmove:${ref}:${o.to}`,
    event_data: { title: st.title ?? null, meeting_id: st.meeting_id ?? st.crm_activity_id ?? null, crm_activity_id: st.crm_activity_id ?? null, crm_deal_uuid: st.crm_deal_uuid ?? null, deal_id: st.deal_id ?? null, seller_name: st.seller_name ?? null, calendar_event_id: st.calendar_event_id ?? null, origem: "Google Agenda", ...(kind === "reagendada" ? { de: o.from, para: o.to } : { scheduled_start: st.scheduled_start ?? null }) },
  };
}

export type MetadataInput = {
  meetingId: string; createdAt: string; source: string;
  lead: any | null; deal: any; seller: { id: string | null; nome_completo: string | null; email: string | null } | null;
  product?: { id?: string | null; name?: string | null; secondary?: string[]; form_id?: string | null; form_name?: string | null } | null;
  agent?: { id?: string | null; name?: string | null } | null; origin?: string | null;
  qualification?: { briefing?: string | null; form?: FormSnapshot | null; contents?: string[] | null } | null;
  offer?: { id: string; offeredAt: string | null; options: Array<{ n: number; start: string }>; selected: number | null; rulesVersion?: string | null } | null;
  meeting: { title: string; start: string; end: string; durationMin: number };
  calendar: { calendarId: string | null; eventId: string | null; meetUrl: string | null; conferenceId: string | null; title: string | null };
  piperunActivityId?: number | null;
};

/** Monta a ficha no momento da confirmação. A parte "qualificacao" é a fotografia pré-reunião e não é alterada depois. */
export function buildMeetingMetadata(i: MetadataInput) {
  const l = i.lead ?? {}, q = i.qualification ?? null;
  const s = q?.briefing ? parseBriefingSections(q.briefing) : null;
  const score = Number(l.intelligence_score_total);
  return {
    schema_version: MEETING_METADATA_SCHEMA,
    identificacao: {
      meeting_id: i.meetingId, lead_id: l.id ?? null, deal_id: i.deal?.id ?? null, seller_id: i.seller?.id ?? null,
      product_id: i.product?.id ?? null, form_id: i.product?.form_id ?? q?.form?.form_id ?? null,
      origem_conversao: clean(i.origin) ?? clean(i.deal?.origin_name) ?? null,
      agente_agendamento: i.agent?.name ? { id: i.agent.id ?? null, nome: i.agent.name } : null, criado_por: i.source, criado_em: i.createdAt,
    },
    lead: { nome: clean(l.nome, 160), especialidade: clean(l.especialidade), cidade: clean(l.cidade), estado: clean(l.uf, 10), perfil_profissional: clean(l.area_atuacao), informacoes_relevantes: s?.informacoes_coletadas ?? null },
    vendedor: { nome: clean(i.seller?.nome_completo, 160), id: i.seller?.id ?? null, email: i.seller?.email ? mail(i.seller.email) : null },
    produto: {
      principal: clean(i.product?.name) ?? clean(i.deal?.product) ?? clean(l.produto_interesse) ?? null,
      secundarios: (i.product?.secondary ?? []).map((p) => clean(p)).filter(Boolean), formulario: clean(i.product?.form_name) ?? clean(q?.form?.form_nome),
    },
    qualificacao: {
      capturado_em: i.createdAt, origem: q?.briefing ? "sdr" : "sem_qualificacao_pelo_agente",
      lead_score_pre: Number.isFinite(score) && l.intelligence_score_total != null ? score : null,
      necessidades: s?.necessidades ?? null,
      equipamentos_existentes: s?.equipamentos_existentes ?? ([clean(l.equip_scanner), clean(l.equip_impressora)].filter(Boolean).join("; ") || null),
      objecoes: s?.objecoes ?? null, duvidas_tecnicas: s?.duvidas_tecnicas ?? null, expectativas: s?.expectativas ?? null,
      // Fotografia imutável das respostas do formulário oficial do produto (ver `formSnapshot`).
      respostas_formulario: (q?.form ?? null) as FormSnapshot | null,
      conteudos_enviados: q?.contents?.length ? q.contents : (s?.conteudos_enviados ?? null),
      briefing_comercial: q?.briefing ? String(q.briefing).slice(0, 6000) : null,
    },
    agendamento: {
      oferta_id: i.offer?.id ?? null, data_oferta: i.offer?.offeredAt ?? null, horarios_apresentados: i.offer ? i.offer.options.map((o) => ({ opcao: o.n, inicio: o.start })) : null,
      opcao_selecionada: i.offer?.selected ?? null, regras_versao: i.offer?.rulesVersion ?? null,
      inicio: i.meeting.start, fim: i.meeting.end, duracao_min: i.meeting.durationMin, fuso_horario: "America/Sao_Paulo",
      situacao: "agendada" as string, titulo: i.meeting.title, reagendamentos: [] as Array<{ de: string; para: string; detectado_em: string }>,
    },
    integracoes: {
      google_calendar_id: i.calendar.calendarId, google_calendar_event_id: i.calendar.eventId, google_calendar_titulo: i.calendar.title,
      google_meet_url: i.calendar.meetUrl, meeting_code: i.calendar.conferenceId ?? meetCode(i.calendar.meetUrl),
      conference_record_id: null as string | null, conference_record_status: "indisponivel_na_integracao",
      transcript_file_id: null as string | null, transcript_status: (i.calendar.eventId ? "awaiting_transcript" : "sem_evento_na_agenda") as string, transcript_candidatos: [] as string[],
      metadata_file_id: null as string | null, metadata_file_status: "pendente" as string, metadata_folder_id: null as string | null,
      piperun: { deal_id: i.deal?.piperun_deal_id != null ? String(i.deal.piperun_deal_id) : null, person_id: l.pessoa_piperun_id != null ? String(l.pessoa_piperun_id) : null, activity_id: i.piperunActivityId ?? null },
    },
    revenue_intelligence: { status: "aguardando_transcricao" as string, ri_meeting_id: null as string | null, analysis_id: null as string | null, versao_motor: null as number | null, versao_playbook: null as string | null, processado_em: null as string | null },
    atualizado_em: i.createdAt,
  };
}
export type MeetingMetadata = ReturnType<typeof buildMeetingMetadata>;

export type MetadataPatch = {
  situacao?: string; reagendado?: { de: string; para: string; fim: string };
  integracoes?: Partial<MeetingMetadata["integracoes"]>; revenue_intelligence?: Partial<MeetingMetadata["revenue_intelligence"]>;
};
/** Atualiza só os vínculos técnicos e a situação. Identificação, lead e a fotografia pré-reunião nunca mudam por aqui. */
export function patchMeetingMetadata(meta: MeetingMetadata, p: MetadataPatch, now: string): MeetingMetadata {
  const out: MeetingMetadata = { ...meta, agendamento: { ...meta.agendamento, reagendamentos: [...(meta.agendamento?.reagendamentos ?? [])] }, integracoes: { ...meta.integracoes, ...(p.integracoes ?? {}) }, revenue_intelligence: { ...meta.revenue_intelligence, ...(p.revenue_intelligence ?? {}) }, atualizado_em: now };
  if (p.reagendado) {
    out.agendamento.reagendamentos.push({ de: p.reagendado.de, para: p.reagendado.para, detectado_em: now });
    out.agendamento.inicio = p.reagendado.para; out.agendamento.fim = p.reagendado.fim; out.agendamento.situacao = "reagendada";
  }
  if (p.situacao) out.agendamento.situacao = p.situacao;
  return out;
}

/** Situação da transcrição na ficha a partir do estado da rotina que procura as anotações do Meet. */
export function transcriptStatus(analysisStatus: string | null | undefined): string {
  switch (analysisStatus) {
    case "done": case "failed": return "transcript_linked";
    case "no_notes": return "transcript_unavailable";
    case "no_access": case "waiting_access": return "transcript_sem_permissao";
    default: return "awaiting_transcript";
  }
}

/** Referência única da reunião do Meet no Revenue Intelligence: por reunião do CRM, não por negócio (um negócio pode ter várias). */
export function riMeetRef(d: Record<string, any>, fallback: string): { ref: string; legacy: string } {
  const legacy = String(d.dedupe_key ?? fallback);
  return { ref: d.crm_activity_id ? `crm:${d.crm_activity_id}` : legacy, legacy };
}
/** Já importada? Pela referência da reunião; nas importações antigas (referência por negócio) vale só com a mesma data. */
export function riMeetKnown(have: Array<{ source_ref: string | null; happened_at: string | null }>) {
  const refs = new Set(have.map((r) => String(r.source_ref ?? "")));
  const dated = new Set(have.map((r) => `${r.source_ref}|${r.happened_at ? new Date(r.happened_at).getTime() : ""}`));
  return (d: Record<string, any>, fallback: string, happenedAt: string | null): boolean => {
    const { ref, legacy } = riMeetRef(d, fallback);
    if (refs.has(ref)) return true;
    return ref !== legacy && dated.has(`${legacy}|${happenedAt ? new Date(happenedAt).getTime() : ""}`);
  };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Linha de `crm_ri_meetings` para uma reunião do Meet já transcrita (mesma regra na importação manual e na automática). */
export function riMeetRow(e: { id: string; lead_id: string | null; event_timestamp: string; event_data: Record<string, any> | null }, o: { minChars: number; maxChars: number; createdBy: string; metadata?: MeetingMetadata | null; now?: string }) {
  const d = e.event_data ?? {};
  const transcript = typeof d.notes_text === "string" ? d.notes_text.trim() : "";
  if (transcript.length < o.minChars) return null;
  const { ref } = riMeetRef(d, e.id);
  const uuid = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v : null);
  const metadata = o.metadata
    ? patchMeetingMetadata(o.metadata, { integracoes: { transcript_file_id: d.doc_id ?? o.metadata.integracoes?.transcript_file_id ?? null, transcript_status: "transcript_linked" }, revenue_intelligence: { status: "importada" } }, o.now ?? new Date().toISOString())
    : null;
  return {
    source: "meet", source_ref: ref, title: String(d.title ?? "Reunião do Meet").slice(0, 200), happened_at: d.scheduled_start ?? e.event_timestamp, transcript: transcript.slice(0, o.maxChars),
    lead_id: e.lead_id, deal_id: uuid(d.crm_deal_uuid), team_member_id: uuid(d.seller_team_member_id), seller_name: d.seller_name ?? null, client_name: d.lead_name ?? null,
    link_status: e.lead_id && uuid(d.seller_team_member_id) ? "confirmado" : "sugerido", created_by: o.createdBy, metadata,
  };
}
