// Ficha (metadados) de cada reunião do CRM — regras puras, sem banco nem rede.
// A ficha nasce na confirmação do agendamento, guarda a fotografia do que se sabia ANTES da reunião (nunca reescrita) e
// recebe depois apenas os vínculos técnicos: evento da agenda, transcrição e situação no Revenue Intelligence.
// O que não é conhecido fica null ou com um estado explícito; nada é inventado.
// deno-lint-ignore-file no-explicit-any

export const MEETING_METADATA_SCHEMA = "1.0";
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

export type MetadataInput = {
  meetingId: string; createdAt: string; source: string;
  lead: any | null; deal: any; seller: { id: string | null; nome_completo: string | null; email: string | null } | null;
  product?: { id?: string | null; name?: string | null; secondary?: string[]; form_id?: string | null; form_name?: string | null } | null;
  agent?: { id?: string | null; name?: string | null } | null; origin?: string | null;
  qualification?: { briefing?: string | null; formAnswers?: Record<string, unknown> | null; contents?: string[] | null } | null;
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
      product_id: i.product?.id ?? null, form_id: i.product?.form_id ?? null,
      origem_conversao: clean(i.origin) ?? clean(i.deal?.origin_name) ?? null,
      agente_agendamento: i.agent?.name ? { id: i.agent.id ?? null, nome: i.agent.name } : null, criado_por: i.source, criado_em: i.createdAt,
    },
    lead: { nome: clean(l.nome, 160), especialidade: clean(l.especialidade), cidade: clean(l.cidade), estado: clean(l.uf, 10), perfil_profissional: clean(l.area_atuacao), informacoes_relevantes: s?.informacoes_coletadas ?? null },
    vendedor: { nome: clean(i.seller?.nome_completo, 160), id: i.seller?.id ?? null, email: i.seller?.email ? mail(i.seller.email) : null },
    produto: {
      principal: clean(i.product?.name) ?? clean(i.deal?.product) ?? clean(l.produto_interesse) ?? null,
      secundarios: (i.product?.secondary ?? []).map((p) => clean(p)).filter(Boolean), formulario: clean(i.product?.form_name),
    },
    qualificacao: {
      capturado_em: i.createdAt, origem: q?.briefing ? "sdr" : "sem_qualificacao_pelo_agente",
      lead_score_pre: Number.isFinite(score) && l.intelligence_score_total != null ? score : null,
      necessidades: s?.necessidades ?? null,
      equipamentos_existentes: s?.equipamentos_existentes ?? ([clean(l.equip_scanner), clean(l.equip_impressora)].filter(Boolean).join("; ") || null),
      objecoes: s?.objecoes ?? null, duvidas_tecnicas: s?.duvidas_tecnicas ?? null, expectativas: s?.expectativas ?? null,
      respostas_formulario: q?.formAnswers && Object.keys(q.formAnswers).length ? q.formAnswers : null,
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
