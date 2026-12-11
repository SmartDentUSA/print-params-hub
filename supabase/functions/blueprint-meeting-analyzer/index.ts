// Blueprint Intelligence — Etapa 3.
// Depois da reunião agendada pelo blueprint-meeting-scheduler: localiza as anotações/
// transcrição do Gemini (anexo do evento ou pasta "Meet Recordings" do oráculo),
// gera o relatório (dores, objeções, próximos passos, perfil comercial, condução do
// vendedor), posta a nota no PipeRun e registra `reuniao_analisada` na timeline.
// Estado: a mesma linha `reuniao_agendada` (dedupe meet:<deal>) guarda `analysis`.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { addDealNote } from "../_shared/piperun-field-map.ts";
import { streamResponse } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { gatherMeetingContext, renderMeetingContext } from "../_shared/meeting-context.ts";
import { DOC_MIME, EARLY_WINDOW_MS, MAX_TEXT, MEETING_CHANNELS, MEET_NOTES_FOLDER_ID, TASK_AUTHOR, analysisDedupe, buildReportNote, dueState, relabelSpeakers, pickNotesDocs, sellerTasks, taskDueAt, normalizeCoverage, normalizeProcedures, PORTFOLIO_CATEGORIES, PROCEDURES, type Analysis, type DriveDoc } from "./rules.ts";
import type { MeetingSupport } from "../_shared/meeting-support.ts";
import { meetingChangeEvent, patchMeetingMetadata, riMeetKnown, riMeetRef, riMeetRow, transcriptStatus, type MetadataPatch } from "../_shared/meeting-metadata.ts";
import { metadataFolderInfo, saveMetadataFile } from "../_shared/meeting-metadata-drive.ts";
const RI_MIN_CHARS = 200, RI_MAX_CHARS = 400_000;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY") ?? "";
const LOVABLE_API_KEY = Deno.env.get("LOVABLE_API_KEY") ?? "";
const CAL_KEY = Deno.env.get("GOOGLE_CALENDAR_API_KEY") ?? "";
// Conexão do Drive da conta oraculosmartdent (organizadora) primeiro, depois a já existente.
const DRIVE_KEYS = [Deno.env.get("GOOGLE_DRIVE_API_KEY_1"), Deno.env.get("GOOGLE_DRIVE_API_KEY")].filter((k): k is string => !!k);
const DRIVE_KEY = DRIVE_KEYS[0] ?? "";
const GW = "https://connector-gateway.lovable.dev";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
type Sb = SupabaseClient<any, "public", any>;

async function authorize(req: Request, sb: Sb): Promise<boolean> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  if (token === SERVICE_ROLE_KEY) return true;
  try {
    const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (claims?.role === "service_role") {
      const { error } = await createClient(SUPABASE_URL, token).auth.admin.listUsers({ page: 1, perPage: 1 });
      return !error;
    }
  } catch (_) { /* não é JWT */ }
  const { data } = await sb.auth.getUser(token);
  if (!data?.user) return false;
  const { data: ok } = await sb.rpc("fn_is_internal_staff", { _user_id: data.user.id });
  return ok === true;
}

async function gw(connector: string, key: string, path: string): Promise<{ ok: boolean; status: number; text: string }> {
  const r = await fetch(`${GW}/${connector}${path}`, { headers: { Authorization: `Bearer ${LOVABLE_API_KEY}`, "X-Connection-Api-Key": key } });
  return { ok: r.ok, status: r.status, text: await r.text() };
}

async function findDoc(eventId: string, attachmentsOnly = false) {
  const ev = await gw("google_calendar", CAL_KEY, `/calendar/v3/calendars/primary/events/${eventId}`);
  // Evento apagado da agenda conta como reunião cancelada.
  if (ev.status === 404 || ev.status === 410) return { docs: [], summary: "", event: { status: "cancelled" } as any };
  if (!ev.ok) throw new Error(`calendar_${ev.status}: ${ev.text.slice(0, 200)}`);
  const event = JSON.parse(ev.text);
  // Antes do horário marcado só vale o anexo do próprio evento (reunião feita mais cedo); a pasta fica para depois.
  if (attachmentsOnly) return { docs: pickNotesDocs({ attachments: event.attachments ?? [], folderDocs: [], eventSummary: "" }), summary: String(event.summary ?? ""), event };
  const q = encodeURIComponent(`'${MEET_NOTES_FOLDER_ID}' in parents and mimeType='${DOC_MIME}' and trashed=false and createdTime > '${new Date(Date.now() - 4 * 86400000).toISOString()}'`);
  const fl = await gw("google_drive", DRIVE_KEYS[DRIVE_KEYS.length - 1], `/drive/v3/files?q=${q}&fields=files(id,name,mimeType,createdTime,modifiedTime)&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true`);
  if (!fl.ok) throw new Error(`drive_list_${fl.status}: ${fl.text.slice(0, 200)}`);
  const folderDocs = (JSON.parse(fl.text).files ?? []) as DriveDoc[];
  return { docs: pickNotesDocs({ attachments: event.attachments ?? [], folderDocs, eventSummary: String(event.summary ?? "") }), summary: String(event.summary ?? ""), event };
}

/** Exporta o texto com a primeira conexão que tiver acesso; null se nenhuma consegue abrir. */
async function exportText(fileId: string): Promise<string | null> {
  for (const key of DRIVE_KEYS) {
    const r = await gw("google_drive", key, `/drive/v3/files/${fileId}/export?mimeType=text/plain`);
    if (r.ok) return r.text.slice(0, MAX_TEXT);
    if (r.status !== 404 && r.status !== 403) throw new Error(`drive_export_${r.status}: ${r.text.slice(0, 200)}`);
  }
  return null;
}

const S = { type: "string" } as const;
const SA = { type: "array", items: S } as const;
const SCHEMA = {
  type: "object", additionalProperties: false,
  required: ["resumo", "decisoes", "dores", "desafios", "objecoes", "proximos_passos", "produtos_citados", "temperatura", "perfil_comercial", "conhece_smartdent", "experiencia_digital", "comportamento_lead", "comportamento_vendedor", "cobertura_portfolio", "procedimentos", "avaliacao_vendedor", "tarefas_sugeridas", "mapa_mental", "panorama_cliente"],
  properties: {
    resumo: S, decisoes: SA, dores: SA, desafios: SA, objecoes: SA, produtos_citados: SA, comportamento_lead: S, comportamento_vendedor: S,
    cobertura_portfolio: { type: "array", items: { type: "object", additionalProperties: false, required: ["categoria", "citou", "produtos", "evidencia"], properties: { categoria: { type: "string", enum: [...PORTFOLIO_CATEGORIES] }, citou: { type: "boolean" }, produtos: SA, evidencia: S } } },
    procedimentos: { type: "array", items: { type: "object", additionalProperties: false, required: ["procedimento", "situacao", "evidencia"], properties: { procedimento: { type: "string", enum: [...PROCEDURES] }, situacao: { type: "string", enum: ["faz", "nao_faz", "nao_mencionado"] }, evidencia: S } } },
    conhece_smartdent: { type: "object", additionalProperties: false, required: ["nivel", "evidencia"], properties: { nivel: { type: "string", enum: ["ja_e_cliente", "conhece", "nao_conhece", "nao_identificado"] }, evidencia: S } },
    experiencia_digital: { type: "object", additionalProperties: false, required: ["nivel", "evidencia"], properties: { nivel: { type: "string", enum: ["ja_usa", "teve_contato", "sem_contato", "nao_identificado"] }, evidencia: S } },
    tarefas_sugeridas: { type: "array", items: { type: "object", additionalProperties: false, required: ["titulo", "responsavel", "prazo_dias"], properties: { titulo: S, responsavel: { type: "string", enum: ["vendedor", "lead"] }, prazo_dias: { type: "number" } } } },
    mapa_mental: { type: "object", additionalProperties: false, required: ["tema", "ramos"], properties: { tema: S, ramos: { type: "array", items: { type: "object", additionalProperties: false, required: ["titulo", "itens"], properties: { titulo: S, itens: SA } } } } },
    proximos_passos: { type: "array", items: { type: "object", additionalProperties: false, required: ["responsavel", "acao"], properties: { responsavel: S, acao: S } } },
    temperatura: { type: "string", enum: ["quente", "morno", "frio"] },
    panorama_cliente: { type: "object", additionalProperties: false, required: ["resumo", "primeira_interacao", "origem_e_indicacao", "estrutura_digital", "interesse_ao_longo_do_tempo", "historico_comercial", "compras_e_cursos", "conteudos_acessados", "reunioes_anteriores", "vendedores_anteriores", "recomendacao"], properties: { resumo: S, primeira_interacao: S, origem_e_indicacao: S, estrutura_digital: S, interesse_ao_longo_do_tempo: S, historico_comercial: SA, compras_e_cursos: SA, conteudos_acessados: SA, reunioes_anteriores: SA, vendedores_anteriores: SA, recomendacao: S } },
    perfil_comercial: { type: "object", additionalProperties: false, required: ["estilo_decisao", "prioridades", "sensibilidade_preco", "nivel_tecnico", "sinais_compra", "riscos"], properties: { estilo_decisao: S, prioridades: SA, sensibilidade_preco: S, nivel_tecnico: S, sinais_compra: SA, riscos: SA } },
    avaliacao_vendedor: { type: "object", additionalProperties: false, required: ["nota_conducao", "pontos_fortes", "melhorias", "resumo"], properties: { nota_conducao: { type: "number" }, pontos_fortes: SA, melhorias: SA, resumo: S } },
  },
};

async function analyze(text: string, ctx: { leadName: string; sellerName: string; product: string; history: string }): Promise<Analysis> {
  const prompt = `Você é analista comercial sênior da Smart Dent (odontologia digital). Analise as anotações/transcrição de uma reunião de apresentação.
Cliente: ${ctx.leadName}. Vendedor: ${ctx.sellerName}. Produto de interesse no CRM: ${ctx.product || "não informado"}.
Regras:
- Todos os campos, exceto panorama_cliente e procedimentos, usam SOMENTE o texto da reunião. Não invente fatos, valores, prazos nem nomes. Se algo não aparece, diga "não identificado".
- Perfil comercial = comportamento observável na reunião (como decide, o que prioriza, sensibilidade a preço, domínio técnico). NÃO faça diagnóstico psicológico, de saúde ou de traços de personalidade sensíveis.
- Não cite preços ou valores comerciais no resumo nem no perfil.
- decisoes: o que ficou decidido ou combinado na reunião (vazio se nada foi decidido).
- desafios: dificuldades atuais do lead no consultório/laboratório citadas por ele (ex.: perda de pacientes, dependência de laboratório, retrabalho, prazo, custo). Só o que ele disse.
- conhece_smartdent: se o lead já é cliente, já conhecia a Smart Dent ou não conhecia; evidencia = trecho ou fato da reunião que mostra isso ("não identificado" se não aparece).
- experiencia_digital: se o lead já usa odontologia digital (scanner, impressora 3D, CAD), só teve contato ou não teve; evidencia do texto.
- comportamento_lead: SOMENTE o comportamento de ${ctx.leadName} na reunião (participação, perguntas, abertura, hesitações), só o observável. Não fale do vendedor aqui.
- comportamento_vendedor: SOMENTE o comportamento de ${ctx.sellerName} na reunião (escuta, perguntas de descoberta, ritmo, clareza, como reagiu às objeções, se conduziu a um próximo passo), só o observável. Não fale do cliente aqui.
- cobertura_portfolio: um item para CADA categoria do portfólio (${PORTFOLIO_CATEGORIES.join(", ")}). citou = true só se ${ctx.sellerName} citou na reunião algum produto ou solução daquela categoria; produtos = os nomes citados por ele; evidencia = trecho curto que mostra a citação. Se não citou: citou = false, produtos vazio, evidencia vazia.
- procedimentos: um item para CADA procedimento (${PROCEDURES.join(", ")}). situacao = "faz" se ${ctx.leadName} faz hoje, "nao_faz" se disse que não faz, "nao_mencionado" se não há informação. Use a reunião e as respostas de formulários do histórico; evidencia = de onde veio (ex.: "disse na reunião que…" ou "formulário de 03/2026"). Nunca suponha pela especialidade.
- Não escreva links nem nomes de outros clientes: materiais, depoimentos, profissionais e clientes da região são anexados automaticamente.
- tarefas_sugeridas: tarefas pós-reunião concretas, cada uma com responsavel (vendedor ou lead). prazo_dias = dias após a reunião SOMENTE quando um prazo foi combinado no texto; caso contrário 0.
- mapa_mental: tema central da reunião e de 4 a 7 ramos (ex.: Perfil do lead, Desafios, Interesse, Objeções, Decisões, Próximos passos), cada ramo com itens curtos de até 8 palavras.
- Avalie a condução do vendedor (descoberta de necessidades, clareza técnica, tratamento de objeções, fechamento com próximo passo) com nota 0–10.
- Nomes: chame o cliente sempre pelo nome (${ctx.leadName}) e o vendedor sempre pelo nome (${ctx.sellerName}). Nunca escreva "lead", "o cliente" genérico, "o vendedor" genérico, "Oraculo SmartDent" nem "conta organizadora" em nenhum campo de texto.
- As falas do vendedor responsável aparecem no texto com o nome ${ctx.sellerName}; trate-as como dele.
- panorama_cliente: visão completa de ${ctx.leadName} juntando esta reunião com o HISTÓRICO REGISTRADO abaixo (cadastro, respostas de formulários, negócios e propostas, compras na loja, cursos, conteúdos acessados, anotações, linha do tempo, reuniões anteriores e vendedores). Use só o que está no histórico ou na reunião; o que não existir, escreva "não registrado" ou deixe a lista vazia. primeira_interacao = data e como chegou à Smart Dent; origem_e_indicacao = origens das conversões, congressos/eventos e indicação de profissional parceiro; estrutura_digital = scanner, impressora, CAD e o que imprime, conferindo o cadastro com o que foi dito na reunião; interesse_ao_longo_do_tempo = o que procurou em cada época e o que mudou (ex.: scanner há um ano, impressora agora); recomendacao = como seguir com este negócio considerando todo o histórico.
- Português do Brasil, objetivo.

TEXTO DA REUNIÃO:
${text}

HISTÓRICO REGISTRADO (fora desta reunião):
${ctx.history || "sem histórico disponível"}`;
  const stream = await streamResponse({
    model: "openai/gpt-6-astra", reasoning: { effort: "low" },
    input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }],
    text: { format: { type: "json_schema", name: "meeting_analysis", strict: true, schema: SCHEMA } },
  });
  let out = "";
  for await (const event of stream) {
    if (event.type === "response.output_text.delta") out += event.delta;
    else if (event.type === "response.refusal.delta") throw new Error("ai_refusal");
  }
  if (!out.trim()) throw new Error("ai_empty_output");
  const parsed = JSON.parse(out) as Analysis;
  parsed.cobertura_portfolio = normalizeCoverage(parsed.cobertura_portfolio);
  parsed.procedimentos = normalizeProcedures(parsed.procedimentos);
  return parsed;
}

type StateRow = { id: string; lead_id: string; event_data: any; source_channel?: string | null; entity_type?: string | null; entity_id?: string | null };

/** Tarefas do vendedor sugeridas pela análise viram atividades em aberto no negócio do CRM. */
async function createTasks(sb: Sb, st: any, analysis: Analysis): Promise<number> {
  const tasks = sellerTasks(analysis);
  if (!tasks.length) return 0;
  let crmDealId: string | null = st.crm_deal_uuid ?? null;
  let leadId: string | null = null;
  if (!crmDealId && st.deal_id) {
    const { data } = await sb.from("deals").select("id, lead_id").eq("piperun_deal_id", String(st.deal_id)).limit(1).maybeSingle();
    crmDealId = (data as any)?.id ?? null; leadId = (data as any)?.lead_id ?? null;
  }
  if (!crmDealId) return 0;
  const { error } = await sb.from("crm_activities").insert(tasks.map((t) => ({
    deal_id: crmDealId, lead_id: leadId, kind: "tarefa", title: t.titulo, due_at: taskDueAt(st.scheduled_end ?? st.scheduled_start, t.prazo_dias),
    assigned_team_member_id: st.seller_team_member_id ?? null, assigned_name: st.seller_name ?? null, created_by_name: TASK_AUTHOR,
  })));
  if (error) throw new Error(`tasks: ${error.message}`);
  return tasks.length;
}

async function processRow(sb: Sb, row: StateRow, force = false) {
  const st = row.event_data ?? {};
  const a = st.analysis ?? {};
  if (a.status === "done" && !force) return { status: "done", reused: true };
  if (!st.calendar_event_id) return { status: "skipped", reason: "no_calendar_event" };
  const due = force ? "search" : dueState(st.scheduled_start, st.scheduled_end);
  if (due === "wait") return { status: "waiting" };
  // Ficha da reunião (quando existe): recebe só os vínculos técnicos; o arquivo do Drive é regravado quando algo muda
  // ou quando a gravação anterior falhou. Reunião sem ficha (agendada antes desta versão) segue como sempre.
  const syncMeta = async (patch: MetadataPatch) => {
    if (!st.metadata?.identificacao?.meeting_id) return;
    const key = (m: any) => JSON.stringify([m.agendamento?.situacao, m.agendamento?.inicio, m.integracoes?.transcript_status, m.integracoes?.transcript_file_id, m.revenue_intelligence?.status]);
    const before = key(st.metadata), stamp = new Date().toISOString();
    st.metadata = patchMeetingMetadata(st.metadata, patch, stamp);
    if (before === key(st.metadata) && st.metadata.integracoes?.metadata_file_status === "gravado") return;
    try {
      const f = await saveMetadataFile(st.metadata, st.metadata.integracoes?.metadata_file_id ?? null);
      st.metadata = patchMeetingMetadata(st.metadata, { integracoes: { metadata_file_id: f.fileId, metadata_file_status: "gravado", ...(f.folderId ? { metadata_folder_id: f.folderId } : {}) } }, stamp);
    } catch (e) {
      console.warn("[blueprint-analyzer] ficha no Drive", String((e as Error)?.message ?? e).slice(0, 200));
      st.metadata = patchMeetingMetadata(st.metadata, { integracoes: { metadata_file_status: "falha_drive" } }, stamp);
    }
  };
  const save = async (patch: Record<string, unknown>) => {
    if (typeof patch.status === "string") await syncMeta({ integracoes: { transcript_status: transcriptStatus(patch.status), ...(patch.doc_id ? { transcript_file_id: String(patch.doc_id) } : {}), ...(Array.isArray(patch.found_docs) ? { transcript_candidatos: patch.found_docs as string[] } : {}) } });
    st.analysis = { ...a, ...patch, checked_at: new Date().toISOString(), checks: (a.checks ?? 0) + 1 };
    const { error } = await sb.from("lead_activity_log").update({ event_data: st, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (error) throw new Error(`state_update: ${error.message}`);
  };
  const early = due === "early";
  const { docs, summary, event } = await findDoc(st.calendar_event_id, early);
  // Reunião cancelada na agenda: sai da rotina e libera o horário do vendedor; nenhuma transcrição é procurada.
  if (event?.status === "cancelled") {
    st.status = "cancelled";
    await syncMeta({ situacao: "cancelada", integracoes: { transcript_status: "reuniao_cancelada" }, revenue_intelligence: { status: "nao_se_aplica" } });
    st.analysis = { ...a, status: "cancelled", reason: "Evento cancelado ou apagado na agenda", checked_at: new Date().toISOString() };
    const { error } = await sb.from("lead_activity_log").update({ event_data: st, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (error) throw new Error(`state_update: ${error.message}`);
    // CRM: a atividade recebe a marca de cancelada (não vira "concluída": o funil e o dashboard a deixam de contar), a linha do tempo registra e o horário reservado é liberado.
    // O negócio não muda de etapa nem é dado como perdido; o histórico fica preservado.
    const stamp = new Date().toISOString();
    if (st.crm_activity_id) {
      await sb.from("crm_activities").update({ cancelled_at: stamp, cancel_reason: "Evento cancelado ou apagado no Google Agenda" } as never).eq("id", st.crm_activity_id).is("done_at", null).is("cancelled_at", null);
      await sb.from("crm_agent_meeting_offers").update({ status: "expired", result: "reuniao_cancelada_na_agenda", updated_at: stamp } as never).eq("crm_activity_id", st.crm_activity_id).eq("status", "booked");
    }
    const ins = await sb.from("lead_activity_log").insert(meetingChangeEvent("cancelada", st, { leadId: row.lead_id, entityType: row.entity_type ?? null, entityId: row.entity_id ?? null, channel: row.source_channel ?? null, now: stamp }) as never);
    // PipeRun pelo mecanismo já usado nas reuniões (nota no negócio), uma vez só.
    if (!ins.error && PIPERUN_API_KEY && Number(st.deal_id)) await addDealNote(PIPERUN_API_KEY, Number(st.deal_id), `<b>Reunião cancelada na agenda</b><br>${String(st.title ?? "Reunião").replace(/[<>&]/g, " ")}<br>O negócio segue na mesma etapa.`).catch(() => {});
    return { status: "cancelled" };
  }
  // Reunião remarcada na agenda: a mesma reunião (mesmo evento e mesma ficha) passa a valer no novo horário.
  const newStart = event?.start?.dateTime ? new Date(event.start.dateTime).toISOString() : null;
  const newEnd = event?.end?.dateTime ? new Date(event.end.dateTime).toISOString() : null;
  if (!force && newStart && newEnd && st.scheduled_start && Math.abs(new Date(newStart).getTime() - new Date(st.scheduled_start).getTime()) > 60_000) {
    const from = String(st.scheduled_start);
    st.scheduled_start = newStart; st.scheduled_end = newEnd; st.start_at = newStart;
    st.reschedules = [...(Array.isArray(st.reschedules) ? st.reschedules : []), { from, to: newStart, detected_at: new Date().toISOString() }].slice(-10);
    await syncMeta({ reagendado: { de: from, para: newStart, fim: newEnd } });
    const { error } = await sb.from("lead_activity_log").update({ event_data: st, event_timestamp: newStart, updated_at: new Date().toISOString() }).eq("id", row.id);
    if (error) throw new Error(`state_update: ${error.message}`);
    if (st.crm_activity_id) {
      await sb.from("crm_activities").update({ due_at: newStart }).eq("id", st.crm_activity_id).is("done_at", null).is("cancelled_at", null);
      // A reserva do horário do vendedor acompanha a reunião (o horário antigo fica livre).
      await sb.from("crm_agent_meeting_offers").update({ booked_start: newStart, updated_at: new Date().toISOString() } as never).eq("crm_activity_id", st.crm_activity_id).eq("status", "booked");
    }
    const moved = await sb.from("lead_activity_log").insert(meetingChangeEvent("reagendada", st, { leadId: row.lead_id, entityType: row.entity_type ?? null, entityId: row.entity_id ?? null, channel: row.source_channel ?? null, now: new Date().toISOString(), from, to: newStart }) as never);
    if (!moved.error && PIPERUN_API_KEY && Number(st.deal_id)) await addDealNote(PIPERUN_API_KEY, Number(st.deal_id), `<b>Reunião remarcada na agenda</b><br>${String(st.title ?? "Reunião").replace(/[<>&]/g, " ")}<br>Novo horário: ${new Date(newStart).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}`).catch(() => {});
    return { status: "rescheduled" };
  }
  if (early && !docs.length) return { status: "waiting" };
  let doc: { id: string; name: string; via: string } | null = null;
  let text = "";
  for (const d of docs) {
    const t = await exportText(d.id);
    if (t && t.trim().length > 200) { doc = d; text = t; break; }
  }
  if (!doc && docs.length) {
    // O Google anexou anotações, mas nenhuma conexão tem permissão de leitura.
    await save({ status: due === "give_up" ? "no_access" : "waiting_access", found_docs: docs.map((d) => d.id), reason: "Anotações sem permissão de leitura para a conta do Drive conectada" });
    return { status: "waiting_access", docs: docs.length };
  }
  if (!doc) {
    if (due === "give_up") { await save({ status: "no_notes", reason: "Nenhuma anotação do Gemini encontrada em 3 dias" }); return { status: "no_notes" }; }
    await save({ status: "waiting_notes" });
    return { status: "waiting_notes", summary };
  }
  const docUrl = `https://docs.google.com/document/d/${doc.id}/edit`;
  const { data: lead } = await sb.from("lia_attendances").select("nome, produto_interesse, produto_interesse_auto").eq("id", row.lead_id).is("merged_into", null).maybeSingle();
  // A conta que abre a sala fala pelo vendedor responsável: a transcrição guardada e a análise usam o nome dele.
  if (st.seller_name) text = relabelSpeakers(text, String(st.seller_name));
  const leadName = String((lead as any)?.nome ?? "").trim() || "Cliente";
  // Histórico completo do cliente (o mesmo do briefing pré-reunião); a falta dele não impede o relatório.
  let history = "";
  let apoio: MeetingSupport | undefined;
  try {
    const mc = await gatherMeetingContext(sb as never, { leadId: row.lead_id, crmDealUuid: st.crm_deal_uuid ?? null, piperunDealId: st.deal_id ?? null, excludeDedupe: analysisDedupe(st) });
    history = renderMeetingContext(mc, 70_000);
    apoio = mc.support;
  } catch (e) { console.warn("[blueprint-analyzer] history", String(e)); }
  const analysis = await analyze(text, {
    history, leadName, sellerName: String(st.seller_name ?? "vendedor"),
    product: String((lead as any)?.produto_interesse ?? (lead as any)?.produto_interesse_auto ?? ""),
  });
  if (apoio) analysis.apoio = apoio;
  const now = new Date().toISOString();
  // Timeline (uma por negócio).
  const { error: insErr } = await sb.from("lead_activity_log").insert({
    lead_id: row.lead_id, event_type: "reuniao_analisada", event_timestamp: now,
    entity_type: row.entity_type ?? "piperun_deal", entity_id: row.entity_id ?? String(st.deal_id), entity_name: st.crm_activity_id ? "Relatório da reunião" : "Relatório da Apresentação",
    source_channel: row.source_channel ?? "blueprint", dedupe_hash: analysisDedupe(st),
    event_data: { deal_id: st.deal_id ?? null, crm_deal_uuid: st.crm_deal_uuid ?? null, crm_activity_id: st.crm_activity_id ?? null, title: st.title ?? null, scheduled_start: st.scheduled_start ?? null, lead_name: leadName, seller_name: st.seller_name, seller_team_member_id: st.seller_team_member_id, meet_url: st.meet_url, doc_id: doc.id, doc_url: docUrl, doc_name: doc.name, found_via: doc.via, analysis, notes_text: text, fonte: "blueprint-meeting-analyzer", dedupe_key: `meetanalysis:${st.deal_id}` },
  });
  if (insErr && insErr.code !== "23505") throw new Error(`timeline: ${insErr.message}`);
  // Análise refeita a pedido: o relatório já existente recebe a versão nova (a data do registro não muda).
  if (insErr && force) {
    const { data: old } = await sb.from("lead_activity_log").select("id, event_data").eq("lead_id", row.lead_id).eq("event_type", "reuniao_analisada").eq("dedupe_hash", analysisDedupe(st)).maybeSingle();
    if (old) await sb.from("lead_activity_log").update({ event_data: { ...((old as any).event_data ?? {}), analysis, notes_text: text, lead_name: leadName, doc_id: doc.id, doc_url: docUrl, doc_name: doc.name } } as never).eq("id", (old as any).id);
  }
  // Revenue Intelligence: a reunião transcrita entra na mesma base (crm_ri_meetings) com a ficha e o briefing pré-reunião.
  // Uma linha por reunião; repetir a rotina não duplica. A análise continua passando pela triagem e elegibilidade do RI.
  try {
    const d = { crm_activity_id: st.crm_activity_id ?? null, dedupe_key: `meetanalysis:${st.deal_id}`, title: st.title ?? null, scheduled_start: st.scheduled_start ?? null, crm_deal_uuid: st.crm_deal_uuid ?? null, seller_team_member_id: st.seller_team_member_id ?? null, seller_name: st.seller_name ?? null, lead_name: leadName, notes_text: text, doc_id: doc.id };
    const { ref, legacy } = riMeetRef(d, row.id);
    const { data: have } = await sb.from("crm_ri_meetings").select("id, source_ref, happened_at").eq("source", "meet").in("source_ref", [ref, legacy]);
    let riId: string | null = (have ?? []).find((r: any) => r.source_ref === ref)?.id ?? null;
    if (!riId && !riMeetKnown((have ?? []) as any)(d, row.id, st.scheduled_start ?? null)) {
      if (st.metadata) st.metadata = patchMeetingMetadata(st.metadata, { integracoes: { transcript_file_id: doc.id, transcript_status: "transcript_linked" } }, now);
      const riRow = riMeetRow({ id: row.id, lead_id: row.lead_id, event_timestamp: now, event_data: d }, { minChars: RI_MIN_CHARS, maxChars: RI_MAX_CHARS, createdBy: "Importação automática", metadata: st.metadata ?? null, now });
      if (riRow) {
        const ins = await sb.from("crm_ri_meetings").upsert(riRow as never, { onConflict: "source,source_ref", ignoreDuplicates: true }).select("id").maybeSingle();
        if (ins.error) console.warn("[blueprint-analyzer] revenue intelligence", ins.error.message);
        riId = (ins.data as any)?.id ?? null;
      }
    }
    await syncMeta({ revenue_intelligence: riId ? { status: "importada", ri_meeting_id: riId } : { status: "nao_importada" } });
  } catch (e) { console.warn("[blueprint-analyzer] revenue intelligence", String((e as Error)?.message ?? e).slice(0, 200)); }
  // Tarefas no negócio (uma vez por reunião, mesmo quando a análise é refeita).
  let tasksCreated: number = a.tasks_created ?? -1;
  if (tasksCreated < 0) {
    tasksCreated = await createTasks(sb, st, analysis);
    await save({ tasks_created: tasksCreated });
  }
  // Negócio que só existe no CRM (sem número do PipeRun) não tem nota a enviar.
  let noteOk = !!a.note_posted || !Number(st.deal_id);
  if (!noteOk && PIPERUN_API_KEY) {
    const n = await addDealNote(PIPERUN_API_KEY, Number(st.deal_id), buildReportNote(analysis, docUrl, st.meet_url ?? null, { lead: leadName, seller: st.seller_name }));
    noteOk = n.success;
  }
  await save({ tasks_created: tasksCreated, status: noteOk ? "done" : "failed", doc_id: doc.id, doc_url: docUrl, note_posted: noteOk, temperatura: analysis.temperatura, nota_conducao: analysis.avaliacao_vendedor?.nota_conducao ?? null, last_error: noteOk ? null : "note_failed" });
  return { status: noteOk ? "done" : "failed", doc: doc.name, via: doc.via };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  // Varredura sem parâmetros (rotina periódica) é pública e idempotente: só processa reuniões
  // vencidas e devolve apenas contagens. Escolher negócio ou forçar exige serviço/equipe.
  const wantsTarget = body?.deal_id != null || body?.force;
  const authed = await authorize(req, sb);
  if (wantsTarget && !authed) return json({ error: "unauthorized" }, 401);
  if (!LOVABLE_API_KEY || !CAL_KEY || !DRIVE_KEYS.length) return json({ error: "connectors_not_configured" }, 500);
  // Conferência da pasta das fichas no Drive (cria a subpasta se faltar). Sem login devolve só se funcionou e se há link público.
  if (body?.metadata_check) {
    try {
      const info = await metadataFolderInfo();
      return json(authed ? { ok: true, ...info } : { ok: true, public_link: info.public_link, restricted: info.access.every((x) => x.type === "user") });
    } catch (e) { const msg = String((e as Error)?.message ?? e); return json({ ok: false, error: authed ? msg.slice(0, 300) : (/^drive_\d+/.exec(msg)?.[0] ?? "drive_falhou") }, 502); }
  }

  // A rotina periódica também garante o briefing das reuniões que ainda vão acontecer (sem esperar a resposta).
  if (!wantsTarget) {
    const ping = fetch(`${SUPABASE_URL}/functions/v1/crm-meeting-briefing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((r) => r.text()).catch(() => {});
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil?.(ping);
  }
  let q = sb.from("lead_activity_log").select("id, lead_id, event_data, source_channel, entity_type, entity_id")
    .eq("event_type", "reuniao_agendada").in("source_channel", [...MEETING_CHANNELS]).eq("event_data->>status", "created");
  const dealId = Number(body?.deal_id);
  if (Number.isInteger(dealId) && dealId > 0) q = q.eq("event_data->>deal_id", String(dealId));
  else q = q.gte("event_timestamp", new Date(Date.now() - 4 * 86400000).toISOString()).lte("event_timestamp", new Date(Date.now() + EARLY_WINDOW_MS).toISOString());
  const { data, error } = await q.order("event_timestamp", { ascending: true }).limit(15);
  if (error) return json({ error: error.message }, 500);

  const results = [];
  for (const r of data ?? []) {
    if ((r as any).event_data?.analysis?.status === "done" || (r as any).event_data?.analysis?.status === "no_notes") { if (!body?.force) continue; }
    // Ficha cuja gravação no Drive falhou no agendamento: nova tentativa aqui, sem depender da transcrição.
    const md = (r as any).event_data?.metadata;
    if (md?.identificacao?.meeting_id && md.integracoes?.metadata_file_status !== "gravado") {
      try {
        const f = await saveMetadataFile(md, md.integracoes?.metadata_file_id ?? null);
        (r as any).event_data.metadata = patchMeetingMetadata(md, { integracoes: { metadata_file_id: f.fileId, metadata_file_status: "gravado", ...(f.folderId ? { metadata_folder_id: f.folderId } : {}) } }, new Date().toISOString());
        await sb.from("lead_activity_log").update({ event_data: (r as any).event_data }).eq("id", (r as any).id);
      } catch (e) { console.warn("[blueprint-analyzer] ficha (nova tentativa)", String((e as Error)?.message ?? e).slice(0, 200)); }
    }
    try { results.push({ deal_id: (r as any).event_data?.deal_id, ...(await processRow(sb, r as any, !!body?.force)) }); }
    catch (e) {
      const msg = String((e as Error).message ?? e).slice(0, 400);
      console.error("[blueprint-analyzer]", (r as any).event_data?.deal_id, msg);
      results.push({ deal_id: (r as any).event_data?.deal_id, status: "error", error: msg });
    }
  }
  console.log("[blueprint-analyzer] results", JSON.stringify(results).slice(0, 800));
  // Fila da análise automática do Revenue Intelligence (uma reunião por rodada; a própria fila confere se está ligada e o limite do dia).
  if (!wantsTarget) {
    const auto = fetch(`${SUPABASE_URL}/functions/v1/crm-actions`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_ROLE_KEY}` }, body: JSON.stringify({ action: "ri_auto_run" }) }).then((r) => r.text()).catch(() => {})
      // Fichas das reuniões antigas: completa só com vínculos verificáveis (sem IA, sem custo, não refaz o que já tem ficha).
      .then(() => fetch(`${SUPABASE_URL}/functions/v1/crm-actions`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_ROLE_KEY}` }, body: JSON.stringify({ action: "ri_backfill" }) })).then((r) => r?.text()).catch(() => {});
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil?.(auto);
  }
  if (!authed) return json({ ok: true, processed: results.length, done: results.filter((r: any) => r.status === "done").length });
  return json({ ok: true, processed: results.length, results });
});
