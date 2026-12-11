// Reunião do CRM — criação única usada pelo agendamento manual do vendedor (crm-actions `schedule_meeting`) e pelo
// agendamento do agente SDR (crm-agent-reply). Mesma agenda (Google Meet), mesma atividade no negócio, mesma linha
// `reuniao_agendada` na timeline e mesmo disparo do briefing: a reunião do agente aparece nos mesmos lugares.
// deno-lint-ignore-file no-explicit-any
import { addDealNote, piperunPost } from "./piperun-field-map.ts";
import { buildMeetingMetadata, eventPrivateProps, patchMeetingMetadata, type MeetingMetadata, type MetadataInput } from "./meeting-metadata.ts";
import { saveMetadataFile } from "./meeting-metadata-drive.ts";
import { loadFormSnapshot } from "./meeting-form-snapshot.ts";

const CAL = "https://connector-gateway.lovable.dev/google_calendar/calendar/v3";
const TASK_ACTIVITY_TYPE_ID = 54385;
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** Título do evento na agenda: único por reunião, para as anotações do Google serem atribuídas à reunião certa. */
export function meetingCalendarTitle(title: string, dealTitle: string | null | undefined, uniqueId: string): string {
  const code = uniqueId.replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase();
  return [title.trim(), (dealTitle ?? "").trim(), `CRM ${code}`].filter(Boolean).join(" · ").slice(0, 300);
}
/** Data e hora no formato do PipeRun (horário de Brasília). */
export function piperunLocalDateTime(iso: string | Date): string {
  const d = new Date(iso);
  return new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
}
/** Identificador fixo do evento na agenda (letras a–v e dígitos): repetir a criação devolve o mesmo evento. */
export const calendarEventIdFor = (prefix: string, uuid: string) => `${prefix}${uuid.replace(/[^0-9a-f]/gi, "").toLowerCase()}`;

export type MeetingEnv = { supabaseUrl: string; lovableKey: string; calendarKey: string; piperunKey: string };
export type MeetingSeller = { id: string | null; nome_completo: string | null; email: string | null };
export type MeetingInput = {
  deal: any; title: string; start: Date; durationMin: number; seller: MeetingSeller | null;
  byName: string; createdBy: string | null; fonte: string; description: string;
  /** Evento com identificador fixo (agendamento automático): nunca cria um segundo evento para a mesma oferta. */
  calendarEventId?: string;
  /** Envia o convite da agenda ao vendedor por e-mail (agendamento automático). */
  notifySeller?: boolean;
  extra?: Record<string, unknown>;
  /** Nome do evento na agenda (leitura humana); o código único da reunião é acrescentado ao final. */
  calendarTitle?: string;
  /** Contexto conhecido antes da reunião, para a ficha (produto, agente, origem, qualificação e oferta). */
  meta?: Pick<MetadataInput, "product" | "agent" | "origin" | "qualification" | "offer">;
};
export type MeetingResult = { activity: any; meetUrl: string | null; calendarEventId: string | null; piperunActivityId: number | null; timelineOk: boolean; problems: string[]; meetingId: string; metadata: MeetingMetadata | null };

async function createMeet(env: MeetingEnv, o: { summary: string; description: string; startIso: string; endIso: string; attendees: string[]; id?: string; notify?: boolean; props: Record<string, string> }): Promise<{ url: string; eventId: string; conferenceId: string | null } | null> {
  if (!env.lovableKey || !env.calendarKey) return null;
  const headers = { Authorization: `Bearer ${env.lovableKey}`, "X-Connection-Api-Key": env.calendarKey, "Content-Type": "application/json" };
  const read = (ev: any) => {
    const ep = ev?.conferenceData?.entryPoints?.find((e: any) => e.entryPointType === "video");
    const url = ep?.uri ?? ev?.hangoutLink ?? null;
    return url && ev?.id ? { url: String(url), eventId: String(ev.id), conferenceId: ev?.conferenceData?.conferenceId ? String(ev.conferenceData.conferenceId) : null } : null;
  };
  try {
    const r = await fetch(`${CAL}/calendars/primary/events?conferenceDataVersion=1&sendUpdates=${o.notify ? "all" : "none"}`, {
      method: "POST", headers,
      body: JSON.stringify({
        ...(o.id ? { id: o.id } : {}),
        summary: o.summary, description: o.description,
        start: { dateTime: o.startIso, timeZone: "America/Sao_Paulo" },
        end: { dateTime: o.endIso, timeZone: "America/Sao_Paulo" },
        // O vendedor entra como convidado da agenda para não precisar pedir entrada na sala.
        attendees: o.attendees.map((email) => ({ email })),
        conferenceData: { createRequest: { requestId: o.id ?? crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } },
        // Identificadores internos, visíveis só para quem tem a agenda: dizem de qual vendedor, lead e negócio é o compromisso.
        extendedProperties: { private: o.props },
      }),
    });
    const ev = await r.json().catch(() => null);
    if (r.ok) return read(ev);
    // Mesmo identificador já criado (nova tentativa da mesma oferta): usa o evento existente.
    if (r.status === 409 && o.id) {
      const g = await fetch(`${CAL}/calendars/primary/events/${encodeURIComponent(o.id)}`, { headers });
      const existing = await g.json().catch(() => null);
      if (g.ok && existing?.status !== "cancelled") {
        // A nova tentativa mantém o evento e atualiza os identificadores para os desta reunião.
        await fetch(`${CAL}/calendars/primary/events/${encodeURIComponent(o.id)}?sendUpdates=none`, { method: "PATCH", headers, body: JSON.stringify({ extendedProperties: { private: o.props } }) }).catch(() => {});
        return read(existing);
      }
    }
    console.warn("[crm-meeting] calendar", r.status, JSON.stringify(ev).slice(0, 300));
    return null;
  } catch (e) { console.warn("[crm-meeting] calendar error", e); return null; }
}

async function canonicalLeadId(sb: any, leadId: string | null): Promise<string | null> {
  let id = leadId;
  for (let i = 0; i < 5 && id; i++) {
    const { data } = await sb.from("lia_attendances").select("id, merged_into").eq("id", id).maybeSingle();
    if (!data) return null;
    if (!data.merged_into) return data.id as string;
    id = data.merged_into as string;
  }
  return null;
}

/** Cria a reunião no CRM: Meet na agenda oficial, atividade no PipeRun e no negócio, linha na timeline e briefing. */
export async function scheduleCrmMeeting(sb: any, env: MeetingEnv, i: MeetingInput): Promise<MeetingResult> {
  const { deal } = i;
  const problems: string[] = [];
  const start = i.start, end = new Date(start.getTime() + i.durationMin * 60_000);
  // Identificador interno da reunião: é o da atividade do CRM, definido antes para ir junto no evento da agenda.
  const meetingId = crypto.randomUUID();
  const leadId = await canonicalLeadId(sb, deal.lead_id);
  const calendarTitle = i.calendarTitle ? meetingCalendarTitle(i.calendarTitle, null, meetingId) : meetingCalendarTitle(i.title, deal.deal_title, i.calendarEventId ?? meetingId);
  const sellerEmail = i.seller?.email && /@/.test(i.seller.email) ? [i.seller.email] : [];
  const meet = await createMeet(env, { summary: calendarTitle, description: i.description, startIso: start.toISOString(), endIso: end.toISOString(), attendees: sellerEmail, id: i.calendarEventId, notify: i.notifySeller, props: eventPrivateProps({ source: i.fonte, meetingId, leadId, dealId: deal.id, piperunDealId: deal.piperun_deal_id, sellerId: i.seller?.id, sellerEmail: sellerEmail[0] }) });
  const meetUrl = meet?.url ?? null;
  if (!meet) problems.push("agenda_google_sem_evento");
  const n = Number(deal.piperun_deal_id);
  const pid = Number.isFinite(n) && n > 0 ? n : null;
  let piperunActivityId: number | null = null;
  if (pid && env.piperunKey) {
    const payload: Record<string, unknown> = { title: `Reunião: ${i.title}`, activity_type_id: TASK_ACTIVITY_TYPE_ID, deal_id: pid, status: 0, start_at: piperunLocalDateTime(start), duration: i.durationMin, description: meetUrl ? `Google Meet: ${meetUrl}` : "" };
    if (deal.owner_id) payload.owner_id = Number(deal.owner_id);
    const res = await piperunPost(env.piperunKey, "activities", payload);
    const id = Number((res.data as any)?.data?.id);
    piperunActivityId = res.success && Number.isFinite(id) ? id : null;
    if (!piperunActivityId) problems.push("piperun_sem_atividade");
    if (meetUrl) await addDealNote(env.piperunKey, pid, `<b>Reunião agendada</b> por ${esc(i.byName)} (CRM Smart Dent)<br>${esc(i.title)}<br>Google Meet: <a href="${esc(meetUrl)}">${esc(meetUrl)}</a>`);
  }
  const { data: activity, error } = await sb.from("crm_activities").insert({
    id: meetingId, deal_id: deal.id, lead_id: leadId, kind: "reuniao", title: i.title,
    due_at: start.toISOString(), meeting_url: meetUrl, assigned_team_member_id: i.seller?.id ?? null, assigned_name: i.seller?.nome_completo ?? null,
    created_by: i.createdBy, created_by_name: i.byName, piperun_activity_id: piperunActivityId,
  }).select("*").single();
  if (error) throw new Error(`crm_activities: ${error.message}`);
  // Uma linha por reunião na timeline: é também o estado que a análise pós-reunião acompanha (data do evento = início da reunião).
  let timelineOk = false;
  let metadata: MeetingMetadata | null = null;
  if (leadId) {
    // Ficha da reunião: fotografia do que se sabe agora (antes da reunião) + identificadores. Vai para o banco e para o Drive.
    try {
      const { data: lead } = await sb.from("lia_attendances").select("*").eq("id", leadId).is("merged_into", null).maybeSingle();
      const createdAt = new Date().toISOString();
      // Respostas do formulário oficial do produto, como estavam agora (antes da reunião). Falha aqui não impede a ficha.
      const form = await loadFormSnapshot(sb, { formId: i.meta?.product?.form_id, productId: i.meta?.product?.id, productName: i.meta?.product?.name ?? deal.product ?? lead?.produto_interesse ?? null, lead, at: createdAt })
        .catch((e) => { console.warn("[crm-meeting] respostas do formulário", (e as Error)?.message ?? e); problems.push("ficha_sem_respostas_do_formulario"); return null; });
      metadata = buildMeetingMetadata({
        meetingId, createdAt, source: i.fonte, lead, deal, seller: i.seller, ...(i.meta ?? {}), qualification: { ...(i.meta?.qualification ?? {}), form },
        meeting: { title: i.title, start: start.toISOString(), end: end.toISOString(), durationMin: i.durationMin },
        calendar: { calendarId: meet ? "primary" : null, eventId: meet?.eventId ?? null, meetUrl, conferenceId: meet?.conferenceId ?? null, title: calendarTitle }, piperunActivityId,
      });
      try {
        const file = await saveMetadataFile(metadata);
        metadata = patchMeetingMetadata(metadata, { integracoes: { metadata_file_id: file.fileId, metadata_folder_id: file.folderId, metadata_file_status: "gravado" } }, metadata.atualizado_em);
        // O arquivo passa a conter o próprio identificador (nova gravação curta; falha aqui não muda o vínculo).
        await saveMetadataFile(metadata, file.fileId).catch(() => {});
      } catch (e) {
        // Falha no Drive não desfaz o agendamento: a ficha fica no banco e a rotina de reuniões tenta gravar de novo.
        console.warn("[crm-meeting] ficha no Drive", (e as Error)?.message ?? e);
        metadata = patchMeetingMetadata(metadata, { integracoes: { metadata_file_status: "falha_drive" } }, metadata.atualizado_em);
        problems.push("ficha_sem_arquivo_no_drive");
      }
    } catch (e) { console.warn("[crm-meeting] ficha", (e as Error)?.message ?? e); problems.push("ficha_nao_gerada"); }
    const { error: tlErr } = await sb.from("lead_activity_log").insert({
      lead_id: leadId, event_type: "reuniao_agendada", event_timestamp: start.toISOString(),
      entity_type: "deal", entity_id: String(deal.piperun_deal_id ?? deal.id), entity_name: i.title,
      source_channel: "crm_nativo", dedupe_hash: `meet:crm:${activity.id}`,
      event_data: {
        status: meet ? "created" : "no_meet", title: i.title, start_at: start.toISOString(), meeting_url: meetUrl, meet_url: meetUrl,
        calendar_event_id: meet?.eventId ?? null, calendar_title: calendarTitle, scheduled_start: start.toISOString(), scheduled_end: end.toISOString(),
        deal_id: pid, crm_deal_uuid: deal.id, crm_activity_id: activity.id,
        seller_name: i.seller?.nome_completo ?? i.byName, seller_team_member_id: i.seller?.id ?? null, seller_email: sellerEmail[0] ?? null, by: i.byName, fonte: i.fonte, ...(i.extra ?? {}),
        meeting_id: meetingId, metadata,
      },
    });
    if (tlErr) { console.warn("[crm-meeting] timeline reuniao_agendada", tlErr.message); problems.push("timeline_sem_registro"); }
    else timelineOk = true;
    // Briefing pré-reunião: gerado em seguida, sem segurar o agendamento.
    const ping = fetch(`${env.supabaseUrl}/functions/v1/crm-meeting-briefing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((r) => r.text()).catch(() => {});
    (globalThis as any).EdgeRuntime?.waitUntil?.(ping);
  } else problems.push("negocio_sem_lead");
  return { activity, meetUrl, calendarEventId: meet?.eventId ?? null, piperunActivityId, timelineOk, problems, meetingId, metadata };
}
