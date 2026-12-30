// crm-agent-reply — atendimento dos agentes do CRM no WhatsApp (instâncias Evolution e número oficial via Zernio).
// Chamado pelo gatilho `trg_dispatch_crm_agent` a cada linha nova de `whatsapp_inbox` numa
// instância ligada a um agente ativo. Recebe só o id da linha e age pelo que está no banco;
// cada linha é tratada uma única vez (`crm_agent_runs.inbox_id` único), então chamar de novo
// nunca gera outro envio. Lê imagens, transcreve áudios, responde como o agente configurado,
// guarda a conversa e registra os acontecimentos do Dashboard Agentes.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { streamResponse, transcribeAudio } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { decodeBase64 } from "jsr:@std/encoding@1/base64";
import { AGENT_MODEL, agentSystemPrompt, defaultAgent, segmentReply, type AgentConfig } from "../_shared/crm-agents.ts";
import { parseTeamMarker } from "../_shared/crm-agent-playbooks.ts";
import { adaptiveBlock, inCatalog, portfolioLines, type CatalogProduct } from "../_shared/sdr-adaptive.ts";
import { parseSlotClick, sellerButton, alreadyForwarded, impliedAction, isSupply, mentionsProduct, parseSchedMarker, schedulingBlock, type SchedMark } from "../_shared/smart-scheduling.ts";
import { activeOffer, runScheduling } from "./scheduling.ts";
import { sendActionLink } from "./link-button.ts";
import { captureReplyWindow, isSystemNotice } from "../_shared/system-notices.ts";
import { loadLinkedResinPhoto, sendResinPhoto, echoContents, isPhotoCaption } from "./product-photo.ts";
import { assignedSeller } from "../_shared/sdr-seller.ts";
import { loadAdaptiveContext, type AdaptiveSource } from "../_shared/sdr-adaptive-load.ts";
import { cardProfile, saveChatAnswers } from "../_shared/sdr-answers.ts";
import { crmButtonRole } from "../_shared/crm-wa-dispatch.ts";
import { automatedOutbound, classifyLinks, humanPauseActive, inboundContent, MAX_DEBOUNCE_SECONDS, officialAccountId, opensNewAttendance, realPhone, sdrPhoneAllowed, stopKeywordHit, withinSchedule, doubtsPortfolio, EMAIL_ASK, EMAIL_ASK_AGAIN, EMAIL_IDENTIFY, needsIdentityEmail, phoneVariants, pickContactLead, usableName, cardAskMessage, cardHandoffPending, nextCardQuestion, emailAnswerPending, emailAsked, findEmail, offCatalogMessage, teamGate } from "./logic.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const EVO_BASE = Deno.env.get("EVOLUTION_API_URL") ?? "http://82.25.75.61:8080";
const EVO_GLOBAL_KEY = Deno.env.get("EVOLUTION_API_KEY") ?? "";
const TRANSCRIBE_MODEL = "openai/gpt-transcribe";
const MAX_MEDIA_BYTES = 18 * 1024 * 1024;
const BodyIn = z.object({ inbox_id: z.string().uuid(), dry_run: z.boolean().optional() });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

const ZERNIO = "https://zernio.com/api/v1";
/** Por onde o agente atende: uma instância Evolution de um membro da equipe ou o número oficial (Zernio). */
type Channel = {
  id: string; label: string; instance: string; official: boolean;
  send(text: string): Promise<{ ok: boolean; status: number; detail: string }>;
  photo(url: string, caption: string): Promise<{ ok: boolean; status: number; detail: string }>;
  /** Só no número oficial: mensagem com até três botões de resposta. */
  buttons?(message: string, buttons: unknown[]): Promise<{ ok: boolean; status: number; detail: string }>;
  /** Só no número oficial: mensagem com botão de link. Sem isso, o link vai no texto. */
  button?(interactive: unknown): Promise<{ ok: boolean; status: number; detail: string }>;
  media(kind: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
};
type Instance = { id: string; nome_completo: string; evolution_instance_name: string; evolution_api_key: string | null };
type Conv = { id: string; status: "ai" | "human"; cycle: number; lead_id: string | null; last_inbound_at: string | null; last_agent_at: string | null; human_last_at: string | null };

async function evo(path: string, inst: Instance, body: unknown): Promise<Response> {
  const call = (apikey: string) => fetch(`${EVO_BASE}${path}/${encodeURIComponent(inst.evolution_instance_name)}`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey }, body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
  });
  let res = await call(inst.evolution_api_key || EVO_GLOBAL_KEY);
  if ((res.status === 401 || res.status === 403) && inst.evolution_api_key && EVO_GLOBAL_KEY && inst.evolution_api_key !== EVO_GLOBAL_KEY) {
    await res.text().catch(() => "");
    res = await call(EVO_GLOBAL_KEY);
  }
  return res;
}

async function downloadMedia(inst: Instance, key: unknown): Promise<{ bytes: Uint8Array; mime: string } | null> {
  const res = await evo("/chat/getBase64FromMediaMessage", inst, { message: { key }, convertToMp4: false });
  if (!res.ok) { console.error("[crm-agent-reply] mídia", res.status, (await res.text()).slice(0, 200)); return null; }
  const d = await res.json().catch(() => null);
  if (!d?.base64) return null;
  const bytes = decodeBase64(String(d.base64));
  return bytes.length > MAX_MEDIA_BYTES ? null : { bytes, mime: String(d.mimetype ?? "").split(";")[0].trim() };
}

async function aiText(instructions: string, input: unknown[]): Promise<string> {
  // deno-lint-ignore no-explicit-any
  const stream = await streamResponse({ model: AGENT_MODEL, reasoning: { effort: "low" }, instructions, input: input as any });
  let text = "";
  for await (const event of stream) if (event.type === "response.output_text.delta") text += event.delta;
  return text.trim();
}

/** Áudio vira transcrição; imagem vira o texto visível ou uma descrição curta. */
async function readMedia(kind: string, media: { bytes: Uint8Array; mime: string }): Promise<string> {
  if (kind === "audio") {
    const ext = media.mime.includes("mpeg") ? "mp3" : media.mime.includes("mp4") || media.mime.includes("m4a") ? "m4a" : media.mime.includes("wav") ? "wav" : "ogg";
    const out = await transcribeAudio({ model: TRANSCRIBE_MODEL, file: new File([media.bytes.buffer as ArrayBuffer], `audio.${ext}`, { type: media.mime || "audio/ogg" }), language: "pt" });
    return String((out as { text?: string }).text ?? "").trim();
  }
  if (kind === "image") {
    return await aiText(
      "Você lê imagens enviadas por contatos no WhatsApp de uma empresa de odontologia digital. Transcreva fielmente todo texto visível e descreva em até três frases o que aparece. Não invente nada.",
      [{ role: "user", content: [{ type: "input_image", image_url: `data:${media.mime || "image/jpeg"};base64,${toBase64(media.bytes)}`, detail: "auto" }, { type: "input_text", text: "Leia esta imagem." }] }],
    );
  }
  return "";
}
function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function event(row: Record<string, unknown>) {
  const { error } = await sb.from("crm_agent_events").insert(row);
  if (error) console.error("[crm-agent-reply] evento", error.message);
}
async function timeline(leadId: string | null, type: string, hash: string, data: Record<string, unknown>) {
  if (!leadId) return;
  const { error } = await sb.from("lead_activity_log").insert({ lead_id: leadId, event_type: type, event_timestamp: new Date().toISOString(), source_channel: "crm_agente", dedupe_hash: hash, event_data: data });
  if (error && error.code !== "23505") console.error("[crm-agent-reply] timeline", error.message);
}
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const MEETING_ENV = { supabaseUrl: SUPABASE_URL, lovableKey: Deno.env.get("LOVABLE_API_KEY") ?? "", calendarKey: Deno.env.get("GOOGLE_CALENDAR_API_KEY") ?? "", piperunKey: Deno.env.get("PIPERUN_API_KEY") ?? "" };
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
// Chamadas internas entre funções usam a chave de serviço (as funções de destino recusam visitantes).
const INTERNAL_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
/** Formulário interno (inativo) com o nome da Origem CRM do agente: é por ele que o lead entra, como nos simuladores de WhatsApp. */
async function ensureOriginForm(origin: string): Promise<string> {
  const { data } = await sb.from("smartops_forms").select("id").eq("name", origin).maybeSingle();
  if (data?.id) return data.id;
  const slug = origin.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const { data: c, error } = await sb.from("smartops_forms").insert({ name: origin, slug, title: origin, form_purpose: "sdr_captacao", active: false }).select("id").single();
  if (error) throw new Error(`form: ${error.message}`);
  return c.id;
}
/**
 * Passa o contato ao time comercial pela regra dos simuladores de WhatsApp: entra pelo caminho oficial dos formulários
 * (Regra de Ouro e vendedor definido pelo CRM) e devolve o vendedor designado, quando já houver um.
 */
async function registerTeamLead(o: { origin: string; name: string; phone: string; email?: string | null; product: string | null; key: string; onlyRegister?: boolean; extra?: Record<string, string>; extraLabels?: { label: string; value: string }[] }) {
  const formId = await ensureOriginForm(o.origin);
  const r = await fetch(`${SUPABASE_URL}/functions/v1/smart-ops-ingest-lead`, {
    method: "POST", headers: { "Content-Type": "application/json", apikey: ANON_KEY, Authorization: `Bearer ${INTERNAL_KEY}` },
    body: JSON.stringify({
      source: "form", form_name: o.origin, form_id: formId, form_purpose: "captacao", nome: o.name, telefone: `+${o.phone}`, telefone_raw: o.phone, ...(o.email ? { email: o.email } : {}),
      ...(o.product ? { produto_interesse: o.product } : {}), ...(o.extra ?? {}),
      utm_source: "crm_agente", utm_medium: "whatsapp_agente", utm_campaign: o.origin, submission_id: o.key,
      form_responses: [{ label: "Nome completo", value: o.name }, { label: "Seu WhatsApp", value: `+${o.phone}` }, ...(o.email ? [{ label: "E-mail", value: o.email }] : []), { label: "Canal", value: "Agente do CRM (WhatsApp)" }, ...(o.product ? [{ label: "Produto de interesse", value: o.product }] : []), ...(o.extraLabels ?? [])],
    }),
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out?.lead_id) throw new Error(`ingest_${r.status}: ${JSON.stringify(out).slice(0, 200)}`);
  const leadId = String(out.lead_id);
  if (o.onlyRegister) return { leadId, seller: null };
  // O vendedor é o dono do negócio aberto no Funil de vendas, lido só depois de o CRM terminar a distribuição.
  const { seller, deal } = await assignedSeller(sb, leadId);
  const sellerPhone = digits(seller?.whatsapp_number);
  if (!seller || !sellerPhone) return { leadId, seller: null };
  return { leadId, seller: { first: seller.nome_completo.split(" ")[0], phone: sellerPhone, ticket: deal?.piperun_deal_id ? String(deal.piperun_deal_id) : leadId.slice(0, 8) } };
}
/** Contato de suporte sem ficha: acha pelo telefone ou cria uma ficha simples (wa_inbound), que não entra no Funil de vendas. */
async function supportLead(name: string | null, phone: string): Promise<string> {
  const { data } = await sb.from("lia_attendances").select("id").is("merged_into", null).eq("telefone_normalized", `+${phone}`).limit(1);
  if (data?.[0]?.id) return data[0].id;
  const { data: c, error } = await sb.from("lia_attendances").insert({ nome: name || "Contato WhatsApp", telefone_raw: phone, telefone_normalized: `+${phone}`, source: "wa_inbound" }).select("id").single();
  if (error) throw new Error(`lead: ${error.message}`);
  return c.id;
}
const finish = (runId: string, status: string, patch: Record<string, unknown> = {}) =>
  sb.from("crm_agent_runs").update({ status, finished_at: new Date().toISOString(), ...patch }).eq("id", runId);

/** Lead canônico do contato: o que a caixa de entrada já vinculou, senão o identificador oculto do WhatsApp quando aponta para um lead só. */
async function resolveLead(inboxLeadId: string | null, remoteJid: string) {
  const cols = "id, nome, email, empresa_nome, pessoa_cargo, whatsapp_opt_out, do_not_contact, merged_into";
  let id = inboxLeadId;
  for (let i = 0; i < 5 && id; i++) {
    const { data } = await sb.from("lia_attendances").select(cols).eq("id", id).maybeSingle();
    if (!data) break;
    if (!data.merged_into) return data;
    id = data.merged_into as string;
  }
  if (remoteJid.endsWith("@lid")) {
    const { data } = await sb.from("lia_attendances").select(cols).is("merged_into", null).eq("whatsapp_lid", digits(remoteJid.split("@")[0])).limit(2);
    if (data?.length === 1) return data[0];
  }
  return null;
}

/** Cadastros canônicos do telefone do WhatsApp, como a busca dos simuladores: um só identifica o contato; vários pedem o e-mail para desempatar. */
async function leadsByPhone(phone: string) {
  const variants = phoneVariants(phone);
  if (!variants.length) return [];
  const { data } = await sb.from("lia_attendances").select("id, nome, email, empresa_nome, pessoa_cargo, whatsapp_opt_out, do_not_contact, merged_into")
    .is("merged_into", null).in("telefone_normalized", variants).limit(20);
  return data ?? [];
}

/**
 * Destino do envio pela Evolution. Contato com identificador oculto (@lid) não aceita envio pelo identificador:
 * usa o número real que o próprio WhatsApp informou nas mensagens dessa conversa. Nunca usa o telefone do cadastro
 * do lead, porque um vínculo errado mandaria a resposta para outra pessoa.
 */
async function evolutionTarget(instance: string, jid: string, inboxId: string): Promise<string> {
  if (!jid.endsWith("@lid")) return jid;
  // O número real é gravado logo depois da chegada da mensagem; relê na hora de enviar.
  const { data } = await sb.from("whatsapp_inbox").select("id, phone").eq("instance_name", instance).eq("remote_jid", jid).eq("direction", "inbound").order("created_at", { ascending: false }).limit(20);
  const rows = data ?? [];
  const pick = (r?: { phone: string | null }) => realPhone(r?.phone, jid);
  return pick(rows.find((r) => r.id === inboxId)) ?? rows.map(pick).find(Boolean) ?? jid;
}

async function process(inboxId: string, wantDry: boolean) {
  const { data: row } = await sb.from("whatsapp_inbox")
    .select("id, created_at, direction, message_text, media_type, media_url, lead_id, instance_name, team_member_id, wa_message_id, is_group, sender_name, remote_jid, phone, raw_payload")
    .eq("id", inboxId).maybeSingle();
  if (!row || row.is_group || !row.remote_jid) return;
  const zernioAccount = officialAccountId(row.instance_name);
  if (!zernioAccount && !row.team_member_id) return;
  const jid = String(row.remote_jid);
  if (jid.endsWith("@g.us") || jid.includes("broadcast")) return;

  // Uma vez por linha. Ensaio (dry_run) só existe para linhas que o administrador do sistema preparou no banco.
  let runId: string, dry = false;
  const claim = await sb.from("crm_agent_runs").insert({ inbox_id: inboxId }).select("id").maybeSingle();
  if (claim.data) runId = claim.data.id;
  else {
    if (!wantDry) return;
    const { data } = await sb.from("crm_agent_runs").update({ status: "dry_run_running" }).eq("inbox_id", inboxId).eq("dry_run", true).eq("status", "dry_run_pending").select("id").maybeSingle();
    if (!data) return;
    runId = data.id; dry = true;
  }

  try {
    // Número oficial: a instância do agente é a conta cadastrada (social_zernio_accounts.id), não o membro da equipe.
    let instanceId = row.team_member_id as string | null;
    let official: { id: string; handle: string | null; display_name: string | null } | null = null;
    if (zernioAccount) {
      official = (await sb.from("social_zernio_accounts").select("id, handle, display_name").eq("zernio_account_id", zernioAccount).eq("platform", "whatsapp").eq("active", true).maybeSingle()).data;
      instanceId = official?.id ?? null;
    }
    if (!instanceId) { await finish(runId, "skipped", { reason: "instancia_nao_suportada" }); return; }
    const { data: agents } = await sb.from("crm_agents").select("*").eq("is_active", true).contains("instance_ids", [instanceId]).limit(1);
    let agent = (agents?.[0] ?? null) as (AgentConfig & { id: string | null }) | null;
    if (!agent && dry) agent = { ...defaultAgent(), id: null, name: "Ensaio", assistant_name: "Assistente" };
    if (!agent) { await finish(runId, "skipped", { reason: "sem_agente_ativo" }); return; }
    let inst: Channel;
    if (official) {
      // deno-lint-ignore no-explicit-any
      const payload = (row.raw_payload ?? {}) as any;
      const conversationId = String(payload?.conversation?.id ?? payload?.message?.conversationId ?? "");
      const key = Deno.env.get("ZERNIO_API_KEY") ?? "";
      if (!key || (!conversationId && row.direction === "inbound")) { await finish(runId, "skipped", { reason: "numero_oficial_sem_conversa" }); return; }
      inst = {
        id: official.id, label: official.display_name || official.handle || "WhatsApp oficial", instance: `oficial ${official.handle ?? zernioAccount}`, official: true,
        send: async (text) => {
          const r = await fetch(`${ZERNIO}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
            method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ accountId: zernioAccount, message: text }), signal: AbortSignal.timeout(60_000),
          });
          return { ok: r.ok, status: r.status, detail: (await r.text().catch(() => "")).slice(0, 300) };
        },
        photo: async (url, caption) => {
          const r = await fetch(`${ZERNIO}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
            method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ accountId: zernioAccount, message: caption, attachmentUrl: url, attachmentType: "image" }), signal: AbortSignal.timeout(60_000),
          });
          const detail = (await r.text().catch(() => "")).slice(0, 300);
          if (!r.ok) console.error("[crm-agent-reply] foto catálogo", r.status, detail);
          return { ok: r.ok && !/"success"\s*:\s*false/.test(detail), status: r.status, detail };
        },
        buttons: async (message, buttons) => {
          const r = await fetch(`${ZERNIO}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
            method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ accountId: zernioAccount, message, buttons }), signal: AbortSignal.timeout(60_000),
          });
          const detail = (await r.text().catch(() => "")).slice(0, 300);
          return { ok: r.ok && !/"success"\s*:\s*false/.test(detail), status: r.status, detail };
        },
        button: async (interactive) => {
          const r = await fetch(`${ZERNIO}/inbox/conversations/${encodeURIComponent(conversationId)}/messages`, {
            method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ accountId: zernioAccount, interactive }), signal: AbortSignal.timeout(60_000),
          });
          const detail = (await r.text().catch(() => "")).slice(0, 300);
          return { ok: r.ok && !/"success"\s*:\s*false/.test(detail), status: r.status, detail };
        },
        media: async () => {
          const url = String(row.media_url ?? "");
          if (!/^https:\/\//.test(url)) return null;
          let r = await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
          if (!r?.ok) r = await fetch(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(60_000) }).catch(() => null);
          if (!r?.ok) return null;
          const bytes = new Uint8Array(await r.arrayBuffer());
          return bytes.length > MAX_MEDIA_BYTES ? null : { bytes, mime: String(r.headers.get("content-type") ?? "").split(";")[0].trim() };
        },
      };
    } else {
      const { data: tm } = await sb.from("team_members").select("id, nome_completo, evolution_instance_name, evolution_api_key, messaging_provider, ativo").eq("id", row.team_member_id).maybeSingle();
      if (!tm?.ativo || !tm.evolution_instance_name || tm.messaging_provider !== "evolution") { await finish(runId, "skipped", { reason: "instancia_nao_suportada" }); return; }
      const jidKey = (row.raw_payload as { key?: unknown } | null)?.key ?? { id: row.wa_message_id, remoteJid: String(row.remote_jid), fromMe: false };
      inst = {
        id: tm.id, label: tm.nome_completo, instance: tm.evolution_instance_name, official: false,
        send: async (text) => {
          const r = await evo("/message/sendText", tm as Instance, { number: await evolutionTarget(String(row.instance_name), String(row.remote_jid), inboxId), text });
          return { ok: r.ok, status: r.status, detail: (await r.text().catch(() => "")).slice(0, 300) };
        },
        media: () => downloadMedia(tm as Instance, jidKey),
        photo: async (url, caption) => {
          const r = await evo("/message/sendMedia", tm as Instance, { number: await evolutionTarget(String(row.instance_name), String(row.remote_jid), inboxId), mediatype: "image", media: url, caption });
          const detail = (await r.text().catch(() => "")).slice(0, 300);
          if (!r.ok) console.error("[crm-agent-reply] foto catálogo", r.status, detail);
          return { ok: r.ok, status: r.status, detail };
        },
      };
    }
    let crmDispatch: { bid: string; sessionId: string | null } | null = null;
    // No número oficial, qualquer número pode falar com o SDR, inclusive a equipe.
    // AUTO e respostas de campanhas mantêm seus fluxos próprios e prioridade.
    if (official && row.direction === "inbound" && !dry) {
      const { data: staff } = await sb.rpc("fn_team_member_by_phone", { p_phone: digits(row.phone) });
      if (staff) {
        if (!sdrPhoneAllowed(row.phone)) { await finish(runId, "skipped", { reason: "telefone_invalido" }); return; }
        // AUTO continua com prioridade absoluta, inclusive enquanto lê mídia/confirma o cadastro.
        const { data: capture, error: captureError } = await sb.from("field_capture_sessions").select("id")
          .eq("conversation_id", String((row.raw_payload as { conversation?: { id?: string }; message?: { conversationId?: string } } | null)?.conversation?.id ?? (row.raw_payload as { message?: { conversationId?: string } } | null)?.message?.conversationId ?? "")).in("status", ["collecting", "processing"]).limit(1);
        if (captureError || capture?.length || /^(AUTO|FIM|CANCELAR)$/i.test(String(row.message_text ?? "").trim())) {
          await finish(runId, "skipped", { reason: "captura_auto_prioritaria" }); return;
        }
      }
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const { data: sent } = await sb.from("whatsapp_inbox").select("raw_payload").eq("instance_name", row.instance_name).eq("remote_jid", jid).eq("direction", "outbound").gte("created_at", since).order("created_at", { ascending: false }).limit(20);
      const lastBroadcast = (sent ?? []).find((m) => automatedOutbound(m.raw_payload, "broadcast"));
      // A mensagem respondida (botão ou citação) decide de qual disparo é a resposta; sem ela, vale o disparo mais recente.
      const inMeta = (row.raw_payload as { metadata?: { quotedMessage?: { platformMessageId?: unknown }; quotedMessageId?: unknown } } | null)?.metadata;
      const quotedId = String(inMeta?.quotedMessage?.platformMessageId ?? inMeta?.quotedMessageId ?? "");
      let quotedBid = "";
      if (quotedId) {
        const { data: quotedRow } = await sb.from("whatsapp_inbox").select("raw_payload").eq("wa_message_id", quotedId).maybeSingle();
        quotedBid = String((quotedRow?.raw_payload as { message?: { broadcastId?: unknown } } | null)?.message?.broadcastId ?? "");
      }
      if (lastBroadcast || quotedBid) {
        // Disparo feito por um vendedor no CRM: o SDR assume a resposta; só o toque no botão do vendedor fica de fora.
        const bid = quotedBid || String((lastBroadcast?.raw_payload as { message?: { broadcastId?: unknown } } | null)?.message?.broadcastId ?? "");
        const { data: crmRules } = bid ? await sb.from("wa_button_reply_rules").select("id, crm, buttons, session_id").contains("broadcast_ids", [bid]).not("crm", "is", null).limit(1) : { data: null };
        const crmRule = crmRules?.[0];
        if (!crmRule) { await finish(runId, "skipped", { reason: "resposta_de_campanha" }); return; }
        const pressedButton = (row.raw_payload as { metadata?: { buttonPayload?: unknown } } | null)?.metadata?.buttonPayload;
        if (crmButtonRole(crmRule.buttons, pressedButton) === "seller") { await finish(runId, "skipped", { reason: "botao_do_vendedor" }); return; }
        crmDispatch = { bid, sessionId: crmRule.session_id ?? null };
      }
    }
    const origin = agent.conversion_origin?.trim() || null;
    const now = new Date();

    // Conversa do contato nesta instância
    let conv: Conv | null = null;
    if (!dry) {
      await sb.from("crm_agent_conversations").upsert({ instance_id: inst.id, remote_jid: jid, agent_id: agent.id, contact_name: row.direction === "inbound" ? row.sender_name : undefined }, { onConflict: "instance_id,remote_jid", ignoreDuplicates: false });
      const { data } = await sb.from("crm_agent_conversations").select("id, status, cycle, lead_id, last_inbound_at, last_agent_at, human_last_at").eq("instance_id", inst.id).eq("remote_jid", jid).maybeSingle();
      conv = data as Conv | null;
      if (!conv) throw new Error("conversa não criada");
      await sb.from("crm_agent_runs").update({ conversation_id: conv.id }).eq("id", runId);
    }
    // Resposta a um disparo do CRM: a conversa fica ligada ao lead que recebeu o envio e o SDR vê a mensagem enviada.
    if (crmDispatch?.sessionId && conv && row.direction === "inbound") {
      try {
        const { data: sentRows } = await sb.from("campaign_send_log").select("lead_id, mensagem_rendered").eq("campaign_id", crmDispatch.sessionId)
          .eq("provider_message_id", crmDispatch.bid).in("telefone", phoneVariants(digits(row.phone))).limit(1);
        const sentRow = sentRows?.[0];
        if (sentRow?.lead_id && !conv.lead_id) {
          await sb.from("crm_agent_conversations").update({ lead_id: sentRow.lead_id }).eq("id", conv.id).is("lead_id", null);
          conv.lead_id = sentRow.lead_id;
        }
        const sentText = String(sentRow?.mensagem_rendered ?? "").trim();
        if (sentText) {
          const { data: known } = await sb.from("crm_agent_messages").select("id").eq("conversation_id", conv.id).eq("role", "assistant").eq("content", sentText).limit(1);
          if (!known?.length) await sb.from("crm_agent_messages").insert({ conversation_id: conv.id, role: "assistant", content: sentText });
        }
      } catch (e) { console.error("[crm-agent-reply] contexto do disparo do CRM", e); }
    }
    const convKey = () => `${conv!.id}:${conv!.cycle}`;
    const base = () => ({ agent_id: agent!.id, conversation_id: convKey(), instance_id: inst.id, lead_id: conv!.lead_id, origin });

    // Mensagem enviada pelo número: eco da própria IA ou uma pessoa assumindo a conversa.
    if (row.direction !== "inbound") {
      if (dry) { await finish(runId, "dry_run_done", { reason: "saida" }); return; }
      // Disparo de campanha ou automação pelo número oficial não é uma pessoa assumindo a conversa.
      if (official && automatedOutbound(row.raw_payload, "any")) { await finish(runId, "skipped", { reason: "envio_automatico" }); return; }
      // Avisos do próprio sistema (resumo diário, respostas da captura AUTO) também não são uma pessoa: antes calavam o SDR por 12 h.
      if (official) {
        let notice = isSystemNotice(row.message_text);
        const outConvId = String((row.raw_payload as { message?: { conversationId?: unknown } } | null)?.message?.conversationId ?? "");
        if (!notice && outConvId) {
          const { data: cap } = await sb.from("field_capture_sessions").select("last_message_at, updated_at").eq("conversation_id", outConvId).order("updated_at", { ascending: false }).limit(1).maybeSingle();
          notice = captureReplyWindow(cap?.updated_at ?? null, now) || captureReplyWindow(cap?.last_message_at ?? null, now);
        }
        if (notice) { await finish(runId, "skipped", { reason: "aviso_do_sistema" }); return; }
      }
      const since = new Date(now.getTime() - 10 * 60_000).toISOString();
      const sent = String(row.message_text ?? "").trim();
      const mineOf = async () => (await sb.from("crm_agent_messages").select("id").eq("conversation_id", conv!.id).eq("role", "assistant").in("content", echoContents(sent)).gte("created_at", since).limit(1)).data;
      let mine = await mineOf();
      // A foto do catálogo é registrada só depois do envio: o aviso de saída pode chegar antes do registro.
      if (!mine?.length && isPhotoCaption(sent)) { await sleep(5000); mine = await mineOf(); }
      if (mine?.length) { await finish(runId, "skipped", { reason: "eco_do_agente" }); return; }
      await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: now.toISOString(), updated_at: now.toISOString() }).eq("id", conv!.id);
      await event({ ...base(), kind: "human_reply", member_name: inst.label });
      await finish(runId, "skipped", { reason: "resposta_humana" });
      return;
    }

    // Conferência silenciosa: o telefone é procurado na base de leads para saber se já há e-mail e dados de qualificação.
    const contactPhone = jid.endsWith("@s.whatsapp.net") ? digits(jid.split("@")[0]) : digits(realPhone(row.phone, jid));
    const phoneLeads = await leadsByPhone(contactPhone);
    // Quem é o contato: o cadastro que esta conversa já usa vem primeiro. Número com vários cadastros nunca adota o que a
    // caixa de entrada escolheu sozinha (o mais antigo), porque isso troca a pessoa no meio do atendimento.
    const convLead = conv?.lead_id ? await resolveLead(conv.lead_id, jid) : null;
    const inboxLead = convLead ? null : await resolveLead(row.lead_id ?? null, jid);
    const pickedId = pickContactLead({ convLeadId: convLead?.id ?? null, inboxLeadId: inboxLead?.id ?? null, phoneLeadIds: phoneLeads.map((l) => l.id) });
    let lead = [convLead, inboxLead, ...phoneLeads].find((l) => !!l && l.id === pickedId) ?? null;
    const profileName = usableName(row.sender_name);
    let contactName = usableName(lead?.nome) || profileName;
    const outside = !withinSchedule(agent.settings?.hours, now);

    if (!dry) {
      // Novo atendimento: fecha o anterior (resolvido pela IA ou por pessoa) e abre o próximo.
      if (opensNewAttendance(conv!.last_inbound_at, now)) {
        if (conv!.last_inbound_at) {
          const endedAt = [conv!.last_agent_at, conv!.human_last_at, conv!.last_inbound_at].filter(Boolean).sort().pop()!;
          await event({ ...base(), kind: conv!.human_last_at ? "resolved_human" : "resolved_ai", created_at: endedAt });
          conv!.cycle += 1; conv!.status = "ai"; conv!.human_last_at = null;
        }
        conv!.lead_id = lead?.id ?? conv!.lead_id;
        await sb.from("crm_agent_conversations").update({ cycle: conv!.cycle, status: "ai", human_last_at: null, opened_at: now.toISOString(), lead_id: conv!.lead_id }).eq("id", conv!.id);
        await event({ ...base(), kind: "opened", contact_name: contactName, outside_hours: outside });
      }
      conv!.lead_id = lead?.id ?? conv!.lead_id;
      await sb.from("crm_agent_conversations").update({ last_inbound_at: now.toISOString(), lead_id: conv!.lead_id, contact_name: contactName, updated_at: now.toISOString() }).eq("id", conv!.id);
    }

    // Imagem e áudio: baixa da instância e transforma em texto.
    const kind = String(row.media_type ?? "text");
    let mediaText = "";
    if (kind === "image" || kind === "audio") {
      try {
        const media = await inst.media(kind);
        if (media) mediaText = await readMedia(kind, media);
      } catch (e) { console.error("[crm-agent-reply] leitura de mídia", e); }
    }
    const content = inboundContent(kind, row.message_text, mediaText);
    await sb.from("crm_agent_runs").update({ media_text: mediaText || null }).eq("id", runId);
    if (!content) { await finish(runId, dry ? "dry_run_done" : "skipped", { reason: "sem_conteudo" }); return; }

    if (!dry) {
      await sb.from("crm_agent_messages").insert({ conversation_id: conv!.id, role: "user", content, media_type: kind, inbox_id: inboxId });
      if (mediaText) {
        await timeline(conv!.lead_id, "whatsapp_media_transcribed", `crmagent:${inboxId}`, {
          agent: agent.name, instance: inst.instance, media_type: kind, preview_texto: mediaText.slice(0, 2000), truncated: mediaText.length > 2000, message_id: row.wa_message_id,
        });
      }
      // Quem não deve receber resposta da IA
      if (lead?.whatsapp_opt_out || lead?.do_not_contact) { await finish(runId, "skipped", { reason: "contato_bloqueado" }); return; }
      const stop = agent.tools?.stop_ai;
      const word = stop?.enabled ? stopKeywordHit(content, stop.stop_keywords) : null;
      if (word) {
        await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: now.toISOString() }).eq("id", conv!.id);
        await event({ ...base(), kind: "handoff", contact_name: contactName, reason: `Pediu: ${word}` });
        await finish(runId, "skipped", { reason: "palavra_de_parada" });
        return;
      }
      if (conv!.status === "human") {
        if (humanPauseActive(conv!.human_last_at, now)) { await finish(runId, "skipped", { reason: "pessoa_atendendo" }); return; }
        await sb.from("crm_agent_conversations").update({ status: "ai" }).eq("id", conv!.id);
      }
      if (outside) { await finish(runId, "skipped", { reason: "fora_do_horario" }); return; }

      // Espera para juntar mensagens em sequência; se chegou outra depois, é ela que responde.
      const wait = Math.min(Math.max(Number(agent.settings?.debounce_seconds ?? 0), 0), MAX_DEBOUNCE_SECONDS);
      if (wait) await sleep(wait * 1000);
      const { data: newer } = await sb.from("whatsapp_inbox").select("id, direction").eq("instance_name", row.instance_name).eq("remote_jid", jid).gt("created_at", row.created_at).limit(5);
      if (newer?.some((n) => n.direction === "inbound")) { await finish(runId, "skipped", { reason: "mensagem_mais_nova" }); return; }
      const { data: fresh } = await sb.from("crm_agent_conversations").select("status, human_last_at, opened_at").eq("id", conv!.id).maybeSingle();
      if (fresh?.status === "human" && humanPauseActive(fresh.human_last_at, new Date())) { await finish(runId, "skipped", { reason: "pessoa_atendendo" }); return; }
    }

    // Resposta do agente com o histórico guardado
    let history: { role: string; content: string }[] = [{ role: "user", content }];
    if (!dry) {
      const { data: msgs } = await sb.from("crm_agent_messages").select("role, content").eq("conversation_id", conv!.id).order("created_at", { ascending: false }).limit(Math.min(Number(agent.settings?.history_max ?? 30), 200));
      history = (msgs ?? []).reverse();
    }
    // Telefone com mais de um cadastro: o e-mail que o contato escreveu escolhe o cadastro dele (só entre os do próprio número).
    if (phoneLeads.length > 1) {
      const typed = findEmail(history.filter((m) => m.role === "user").map((m) => m.content));
      const mine = typed ? phoneLeads.filter((l) => String(l.email ?? "").trim().toLowerCase() === typed) : [];
      if (mine.length === 1 && mine[0].id !== lead?.id) {
        lead = mine[0];
        contactName = usableName(lead.nome) || contactName;
        if (!dry) { conv!.lead_id = lead.id; await sb.from("crm_agent_conversations").update({ lead_id: lead.id, contact_name: contactName }).eq("id", conv!.id); }
      }
    }
    // SDR Adaptativo (ligado por agente): contexto de produto, formulário oficial, histórico do lead e base técnica. Só leitura.
    let adaptive = "";
    let adaptiveSource: AdaptiveSource | null = null;
    let adaptiveProduct: string | null = null;
    let adaptiveProductId: string | null = null;
    let adaptiveCatalog: CatalogProduct[] = [];
    let adaptiveAmbiguous = false;
    if (agent.settings?.adaptive?.enabled) {
      try {
        const ctx = await loadAdaptiveContext(sb, { userMessages: history.filter((m) => m.role === "user").map((m) => m.content), leadId: lead?.id ?? null, playbook: !!agent.settings?.adaptive?.playbook, coupons: agent.settings?.resources?.coupons });
        adaptive = "\n\n" + adaptiveBlock(ctx);
        adaptiveSource = ctx.source;
        adaptiveCatalog = ctx.catalog;
        adaptiveAmbiguous = ctx.interest.ambiguous.length > 0;
        adaptiveProduct = (ctx.interest.current ?? ctx.interest.original)?.name ?? null;
        adaptiveProductId = (ctx.interest.current ?? ctx.interest.original)?.id ?? null;
        await sb.from("crm_agent_runs").update({ reason: `adaptativo: ${(ctx.interest.current ?? ctx.interest.original)?.name ?? "sem produto"}${ctx.qualification?.coverage == null ? "" : ` · cobertura ${ctx.qualification.coverage}%`}` }).eq("id", runId);
      } catch (e) { console.error("[crm-agent-reply] sdr adaptativo", e); }
    }
    // Agendamento de demonstração (ligado por agente): o modelo só sinaliza; horários, reunião e links são do sistema.
    const schedOn = !!agent.settings?.scheduling?.enabled;
    let sched = "";
    const openOffer = schedOn && !dry ? await activeOffer(sb, conv!.id).catch(() => null) : null;
    if (schedOn) sched = "\n\n" + schedulingBlock(openOffer);
    // Toque num botão de horário da oferta ativa: agenda direto, sem passar pela IA.
    const slotClick = schedOn && !dry ? parseSlotClick((row.raw_payload as { metadata?: { buttonPayload?: unknown; interactiveId?: unknown; postbackPayload?: unknown } } | null)?.metadata?.buttonPayload ?? (row.raw_payload as { metadata?: { interactiveId?: unknown; postbackPayload?: unknown } } | null)?.metadata?.interactiveId ?? (row.raw_payload as { metadata?: { postbackPayload?: unknown } } | null)?.metadata?.postbackPayload, row.message_text, openOffer) : null;
    const raw = slotClick ? `Perfeito, vou confirmar esse horário. [[HORARIO|${slotClick}]]` : await aiText(agentSystemPrompt(agent, { leadName: contactName, profileName, leadCompany: lead?.empresa_nome ?? null, leadRole: lead?.pessoa_cargo ?? null }, false) + adaptive + sched, history);
    let schedMark: { text: string; hit: SchedMark | null } = schedOn ? parseSchedMarker(raw) : { text: raw, hit: null };
    const reply = schedMark.text;
    // Marca do fluxo "time comercial": sai do texto e vira ação do sistema depois das mensagens.
    let marked = schedMark.hit ? { text: parseTeamMarker(reply).text, hit: null } : parseTeamMarker(reply);
    // Resina/insumo nunca vira demonstração: a oferta de horários vira encaminhamento ao vendedor.
    const supply = isSupply(adaptiveProduct);
    if (schedMark.hit?.kind === "offer" && (supply || isSupply(schedMark.hit.product))) {
      marked = { text: marked.text, hit: { kind: "team", group: null, product: schedMark.hit.product ?? adaptiveProduct } };
      schedMark = { text: schedMark.text, hit: null };
    }
    // Promessa sem marca ("vou encaminhar", "vou consultar a agenda"): o sistema cumpre, uma vez só por atendimento.
    if (!schedMark.hit && !marked.hit && !alreadyForwarded(history.filter((m) => m.role === "assistant").map((m) => m.content))) {
      const implied = impliedAction(reply, schedOn, supply);
      const product = mentionsProduct(reply, adaptiveProduct) ? adaptiveProduct : null;
      if (implied === "offer" && !openOffer?.options.length) schedMark = { text: reply, hit: { kind: "offer", product, preference: null } };
      else if (implied === "team") marked = { text: reply, hit: { kind: "team", group: null, product } };
      // Suporte pós-venda: vira chamado no Suporte Técnico, sem negócio novo no Funil de vendas.
      else if (implied === "support") marked = { text: reply, hit: { kind: "support", equipment: null } };
      if (implied) console.log("[crm-agent-reply] promessa sem marca →", implied);
    }
    // O contato informou o e-mail pedido: o encaminhamento prometido acontece agora (demonstração com agenda ligada, senão time comercial).
    const userTexts = history.filter((m) => m.role === "user").map((m) => m.content);
    const assistantTexts = history.filter((m) => m.role === "assistant").map((m) => m.content);
    const knownEmail = String((lead as { email?: string | null } | null)?.email ?? "").trim() || findEmail(userTexts);
    const askEmail = emailAsked(assistantTexts) ? EMAIL_ASK_AGAIN : EMAIL_ASK;
    if (!marked.hit && !schedMark.hit && knownEmail && emailAnswerPending(history)) {
      if (schedOn && adaptiveProduct && !supply && !openOffer?.options.length) schedMark = { text: reply, hit: { kind: "offer", product: adaptiveProduct, preference: null } };
      else marked = { text: marked.text, hit: { kind: "team", group: null, product: adaptiveProduct } };
    }
    // Demonstração de produto fora do portfólio não existe: avisa e não oferece horários.
    if (schedMark.hit?.kind === "offer" && adaptiveCatalog.length && schedMark.hit.product && !inCatalog(schedMark.hit.product, adaptiveCatalog)) {
      marked = { text: offCatalogMessage(contactName, schedMark.hit.product, portfolioLines(adaptiveCatalog)), hit: null };
      schedMark = { text: schedMark.text, hit: null };
    }
    // Demonstração também abre negócio: sem e-mail não há oferta de horários.
    if (schedMark.hit?.kind === "offer" && !knownEmail) { schedMark = { text: schedMark.text, hit: null }; marked = { text: askEmail, hit: null }; }
    // Antes de passar ao time comercial: produto fora do portfólio não vira lead; e-mail é obrigatório.
    if (marked.hit?.kind === "team") {
      const gate = teamGate({
        product: marked.hit.product, catalogLoaded: adaptiveCatalog.length > 0, productInCatalog: inCatalog(marked.hit.product, adaptiveCatalog),
        conversationHasCatalogProduct: !!adaptiveProduct || adaptiveAmbiguous, replyDoubtsPortfolio: doubtsPortfolio(reply),
        email: knownEmail || null,
      });
      if (gate !== "register") console.log("[crm-agent-reply] encaminhamento retido →", gate, marked.hit.product);
      if (gate === "off_catalog") marked = { text: offCatalogMessage(contactName, marked.hit.product, portfolioLines(adaptiveCatalog)), hit: null };
      else if (gate === "ask_email") marked = { text: askEmail, hit: null };
    }
    // Dados do card (área, especialidade, scanner, impressora): obrigatórios antes de agendar, encaminhar ou passar cupom.
    let cardExtra: Record<string, string> = {};
    let cardLabels: { label: string; value: string }[] = [];
    const couponInReply = (agent.settings?.resources?.coupons ?? []).some((c) => c.code && marked.text.toUpperCase().includes(c.code.toUpperCase()));
    const cardResume = !marked.hit && !schedMark.hit && cardHandoffPending(assistantTexts);
    const gatedAction = marked.hit?.kind === "team" || schedMark.hit?.kind === "offer";
    if (adaptiveSource?.form && (gatedAction || couponInReply || cardResume)) {
      const card = await cardProfile({ form: adaptiveSource.form, values: adaptiveSource.values, history, aiText });
      cardExtra = card.extra;
      cardLabels = adaptiveSource.form.fields.filter((f) => f.db_column && card.extra[f.db_column]).map((f) => ({ label: f.label.trim(), value: card.extra[f.db_column!] }));
      const question = nextCardQuestion(card.missing.map((f) => f.label), assistantTexts);
      if (question && (gatedAction || couponInReply)) {
        console.log("[crm-agent-reply] ação retida: falta dado do card →", question);
        marked = { text: cardAskMessage(gatedAction ? "handoff" : "coupon", question), hit: null };
        schedMark = { text: schedMark.text, hit: null };
      } else if (!question && cardResume && knownEmail) {
        // Card completo: o encaminhamento que ficou retido acontece agora.
        if (schedOn && adaptiveProduct && !supply && !openOffer?.options.length) schedMark = { text: reply, hit: { kind: "offer", product: adaptiveProduct, preference: null } };
        else marked = { text: marked.text, hit: { kind: "team", group: null, product: adaptiveProduct } };
      }
    }
    // O contato corrigiu o e-mail do cadastro: o cadastro não é sobrescrito; o vendedor recebe o e-mail informado na nota.
    {
      const typed = findEmail(userTexts);
      const current = String(lead?.email ?? "").trim().toLowerCase();
      if (typed && current && typed !== current) cardLabels = [...cardLabels, { label: "E-mail informado no WhatsApp", value: typed }];
    }
    // Contato fora da base de leads: o e-mail é pedido já no início, junto da resposta (uma vez; o encaminhamento continua exigindo o e-mail).
    if (!marked.hit && !schedMark.hit && needsIdentityEmail({ leadFound: !!lead, email: knownEmail || null, emailAsked: emailAsked(assistantTexts), reply: marked.text })) {
      marked = { text: `${marked.text.trim()}\n\n${EMAIL_IDENTIFY}`, hit: null };
    }
    const segments = segmentReply(marked.text, agent.settings?.segment_limit ?? 350, agent.settings?.segment_min ?? 20);
    if (!segments.length) { await finish(runId, dry ? "dry_run_done" : "failed", { reason: "ia_sem_resposta" }); return; }
    if (dry && schedMark.hit) { await finish(runId, "dry_run_done", { reply: segments.join("\n---\n") + `\n---\n[agendamento: ${JSON.stringify(schedMark.hit)}]` }); return; }
    if (dry) { await finish(runId, "dry_run_done", { reply: segments.join("\n---\n") + (marked.hit ? `\n---\n[${marked.hit.kind === "team" ? "passaria ao time comercial" : marked.hit.kind === "support" ? "abriria chamado no Suporte Técnico" : "passaria para uma pessoa"}]` : "") }); return; }

    const sendText = async (seg: string): Promise<boolean> => {
      await sb.from("crm_agent_messages").insert({ conversation_id: conv!.id, role: "assistant", content: seg });
      const res = await inst.send(seg);
      if (!res.ok) console.error("[crm-agent-reply] envio", res.status, res.detail);
      return res.ok;
    };
    /** Horários como botões no número oficial; falha ou canal sem botão devolve false e a oferta vai em texto. */
    const sendButtons = async (message: string, buttons: unknown[]): Promise<boolean> => {
      if (!inst.buttons) return false;
      const res = await inst.buttons(message, buttons).catch((e) => ({ ok: false, status: 0, detail: String(e) }));
      if (!res.ok) { console.error("[crm-agent-reply] botões de horário", res.status, res.detail); return false; }
      await sb.from("crm_agent_messages").insert({ conversation_id: conv!.id, role: "assistant", content: message });
      return true;
    };
    /** Contato do vendedor: botão "Falar com <nome>" no número oficial; se o botão falhar ou o canal não tiver botão, o link vai no texto. */
    const sendLink = (body: string, label: string, url: string) => sendActionLink(body, label, url, {
      button: inst.button ? (interactive) => inst.button?.(interactive) ?? Promise.resolve({ ok: false }) : undefined,
      record: async (content) => { await sb.from("crm_agent_messages").insert({ conversation_id: conv?.id, role: "assistant", content }); },
      text: sendText,
    });
    const sendSeller = async (body: string, sellerName: string, url: string): Promise<boolean> => {
      if (inst.button) {
        const res = await inst.button(sellerButton(sellerName, body, url)).catch((e) => ({ ok: false, status: 0, detail: String(e) }));
        if (res.ok) { await sb.from("crm_agent_messages").insert({ conversation_id: conv!.id, role: "assistant", content: body }); return true; }
        console.error("[crm-agent-reply] botão do vendedor", res.status, res.detail);
      }
      return await sendText(`${body.replace(/Toque no botão[^.]*\.\s*/, "")} Fale direto com ${sellerName.trim().split(/\s+/)[0]} por aqui: ${url}`.trim());
    };
    const photo = await loadLinkedResinPhoto(sb, adaptiveProductId, segments.join("\n")).catch((e) => { console.error("[crm-agent-reply] catálogo foto", e); return null; });
    await sendResinPhoto(photo, (url, caption) => inst.photo(url, caption), async (content) => {
      await sb.from("crm_agent_messages").insert({ conversation_id: conv!.id, role: "assistant", content });
    });
    for (const seg of segments) {
      await sb.from("crm_agent_messages").insert({ conversation_id: conv!.id, role: "assistant", content: seg });
      const res = await inst.send(seg);
      if (!res.ok) {
        console.error("[crm-agent-reply] envio", res.status, res.detail);
        await finish(runId, "failed", { reason: `envio_${res.status}: ${res.detail}`, reply: segments.join("\n---\n") });
        return;
      }
      await sleep(1200);
    }
    const sentAt = new Date().toISOString();
    await sb.from("crm_agent_conversations").update({ last_agent_at: sentAt, updated_at: sentAt }).eq("id", conv!.id);
    const full = segments.join("\n");
    const links = classifyLinks(full);
    for (const url of links.ecommerce) await event({ ...base(), kind: "link_ecommerce", url });
    for (const url of links.knowledge) await event({ ...base(), kind: "link_knowledge", url });
    for (const c of agent.settings?.resources?.coupons ?? []) if (c.code && full.toUpperCase().includes(c.code.toUpperCase())) await event({ ...base(), kind: "coupon_sent", reason: c.code });
    let schedSummary = "";
    if (schedMark.hit) {
      const phone = jid.endsWith("@s.whatsapp.net") ? digits(jid.split("@")[0]) : digits(realPhone(row.phone, jid));
      try {
        const out = await runScheduling({
          sb, env: MEETING_ENV, agent: { id: agent.id, name: agent.name, assistant_name: agent.assistant_name, blockedDates: agent.settings?.scheduling?.blocked_dates ?? [] },
          conv: { id: conv!.id, cycle: conv!.cycle, lead_id: conv!.lead_id }, origin, contactName, phone, history, sendText, sendSeller, sendButtons, sendLink, aiText,
          register: async (product) => {
            const first = !conv!.lead_id;
            const r = await registerTeamLead({ origin: origin || `Agente IA - ${agent!.name}`, name: contactName || "Contato WhatsApp", phone, email: knownEmail || null, product, key: `crmagent:${convKey()}`, onlyRegister: true, extra: cardExtra, extraLabels: cardLabels });
            conv!.lead_id = r.leadId;
            await sb.from("crm_agent_conversations").update({ lead_id: r.leadId }).eq("id", conv!.id);
            if (first) await event({ ...base(), kind: "lead_created", contact_name: contactName, reason: product });
            return { leadId: r.leadId };
          },
        }, schedMark.hit);
        schedSummary = out.summary;
        for (const ev of out.events) await event({ ...base(), kind: ev.kind, contact_name: contactName, reason: ev.reason, deal_id: ev.deal_id ?? null, member_name: ev.member_name ?? null });
        // Só encaminhamento/pendência pausa; a reunião confirmada mantém o SDR disponível.
        if (out.pause) await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: new Date().toISOString() }).eq("id", conv!.id);
      } catch (e) {
        console.error("[crm-agent-reply] agendamento", e);
        schedSummary = `erro: ${String((e as Error)?.message ?? e).slice(0, 200)}`;
        await sendText("Tive um problema para consultar a agenda agora. Um especialista do nosso time comercial vai continuar com você por aqui.");
        await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: new Date().toISOString() }).eq("id", conv!.id);
        await event({ ...base(), kind: "handoff", contact_name: contactName, reason: "Agendamento: falha ao consultar a agenda" });
      }
    }
    if (marked.hit?.kind === "human") {
      await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: new Date().toISOString() }).eq("id", conv!.id);
      await event({ ...base(), kind: "handoff", contact_name: contactName, reason: "Fluxo: passou para uma pessoa" });
    } else if (marked.hit?.kind === "support") {
      // Suporte: chamado na tela Suporte Técnico (/suporte-tecnico) com a ficha e a conversa; nunca passa pela ingestão comercial.
      const phone = jid.endsWith("@s.whatsapp.net") ? digits(jid.split("@")[0]) : digits(row.phone);
      let ticket = "";
      try {
        const leadId = lead?.id ?? conv!.lead_id ?? await supportLead(contactName, phone);
        if (leadId !== conv!.lead_id) await sb.from("crm_agent_conversations").update({ lead_id: leadId }).eq("id", conv!.id);
        const r = await fetch(`${SUPABASE_URL}/functions/v1/create-technical-ticket`, {
          method: "POST", headers: { "Content-Type": "application/json", apikey: ANON_KEY, Authorization: `Bearer ${INTERNAL_KEY}` },
          body: JSON.stringify({
            lead_id: leadId, equipment: marked.hit.equipment ?? adaptiveProduct,
            client_summary: history.filter((m) => m.role === "user").slice(-6).map((m) => m.content).join("\n").slice(0, 1500),
            conversation_log: [...history, { role: "assistant", content: marked.text }],
          }),
        });
        const out = await r.json().catch(() => ({}));
        if (!r.ok || !out?.success) throw new Error(`ticket_${r.status}: ${JSON.stringify(out).slice(0, 200)}`);
        ticket = String(out.ticket_full_id ?? "");
        // Como a Dra. L.I.A.: o contato recebe o número do chamado.
        if (ticket) await sendText(`Chamado ${ticket} aberto com o nosso suporte técnico, com tudo o que você me contou. A equipe continua com você por aqui.`);
        await timeline(leadId, "crm_agent_support_ticket", `crmagent:suporte:${convKey()}`, { agent: agent.name, ticket });
      } catch (e) { console.error("[crm-agent-reply] chamado de suporte", e); }
      await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: new Date().toISOString() }).eq("id", conv!.id);
      await event({ ...base(), kind: "handoff", contact_name: contactName, reason: ticket ? `Suporte: chamado ${ticket}` : "Suporte: falha ao abrir o chamado" });
    } else if (marked.hit) {
      const hit = marked.hit;
      const phone = jid.endsWith("@s.whatsapp.net") ? digits(jid.split("@")[0]) : digits(row.phone);
      const group = (agent.settings?.resources?.wa_groups ?? []).find((g) => g.key === hit.group)?.invite_link ?? null;
      let seller: { first: string; phone: string; ticket: string } | null = null;
      try {
        if (phone.length >= 10) {
          const out = await registerTeamLead({ origin: origin || `Agente IA - ${agent.name}`, name: contactName || "Contato WhatsApp", phone, email: knownEmail || null, product: hit.product, key: `crmagent:${convKey()}`, extra: cardExtra, extraLabels: cardLabels });
          conv!.lead_id = out.leadId; seller = out.seller;
          await sb.from("crm_agent_conversations").update({ lead_id: out.leadId }).eq("id", conv!.id);
          await event({ ...base(), kind: "lead_created", contact_name: contactName, reason: hit.product });
        }
      } catch (e) { console.error("[crm-agent-reply] time comercial", e); }
      if (seller) {
        const hello = `Olá ${seller.first}, quero saber mais sobre ${hit.product || "os produtos da Smart Dent"}. Meu atendimento já foi registrado com o número ${seller.ticket}`;
        // A explicação vai em mensagem comum; o botão leva só a frase da ação.
        await sendText(`Seu atendimento foi registrado ✅ Quem vai te atender é ${seller.first}.`);
        await sendSeller(`Toque no botão para falar direto com ${seller.first}.`, seller.first, `https://wa.me/${seller.phone}?text=${encodeURIComponent(hello)}`);
      } else {
        // Sem vendedor definido (ou sem telefone visível do contato): a equipe assume esta conversa.
        await sendText("Seu atendimento foi registrado ✅ Um especialista do nosso time comercial vai continuar com você por aqui.");
        await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: new Date().toISOString() }).eq("id", conv!.id);
      }
      await event({ ...base(), kind: "handoff", contact_name: contactName, reason: seller ? `Fluxo: passou para ${seller.first}` : "Fluxo: time comercial" });
      if (group) { await sleep(2000); await sendLink("Toque no botão para entrar no nosso grupo.", "Entrar no grupo", group); }
    }
    // O que o contato informou na conversa vai para a ficha (campos do formulário oficial que ainda estavam vazios). Falha aqui não afeta o atendimento.
    if (adaptiveSource?.lead && adaptiveSource.form) {
      try { await saveChatAnswers(sb, { ...adaptiveSource, history, aiText, key: runId, agent: agent.name }); }
      catch (e) { console.error("[crm-agent-reply] respostas da conversa", e); }
    }
    await timeline(conv!.lead_id, "whatsapp_agent_reply", `crmagent:${runId}`, {
      agent: agent.name, instance: inst.instance, origin, preview_texto: full.slice(0, 2000), truncated: full.length > 2000,
    });
    await finish(runId, "replied", { reply: segments.join("\n---\n"), ...(schedSummary ? { reason: `agendamento: ${schedSummary}`.slice(0, 300) } : {}) });
  } catch (e) {
    console.error("[crm-agent-reply] erro", e);
    await finish(runId, "failed", { reason: String((e as Error)?.message ?? e).slice(0, 300) });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const parsed = BodyIn.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: parsed.error.flatten().fieldErrors }, 400);
  const work = process(parsed.data.inbox_id, parsed.data.dry_run === true);
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work); else await work;
  return json({ ok: true });
});
