// crm-agent-reply — atendimento dos agentes do CRM no WhatsApp (instâncias Evolution).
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
import { classifyLinks, humanPauseActive, inboundContent, MAX_DEBOUNCE_SECONDS, opensNewAttendance, stopKeywordHit, withinSchedule } from "./logic.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const EVO_BASE = Deno.env.get("EVOLUTION_API_URL") ?? "http://82.25.75.61:8080";
const EVO_GLOBAL_KEY = Deno.env.get("EVOLUTION_API_KEY") ?? "";
const TRANSCRIBE_MODEL = "openai/gpt-transcribe";
const MAX_MEDIA_BYTES = 18 * 1024 * 1024;
const BodyIn = z.object({ inbox_id: z.string().uuid(), dry_run: z.boolean().optional() });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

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
const finish = (runId: string, status: string, patch: Record<string, unknown> = {}) =>
  sb.from("crm_agent_runs").update({ status, finished_at: new Date().toISOString(), ...patch }).eq("id", runId);

/** Lead canônico do contato: o que a caixa de entrada já vinculou, senão o identificador oculto do WhatsApp quando aponta para um lead só. */
async function resolveLead(inboxLeadId: string | null, remoteJid: string) {
  const cols = "id, nome, empresa_nome, pessoa_cargo, whatsapp_opt_out, do_not_contact, merged_into";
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

async function process(inboxId: string, wantDry: boolean) {
  const { data: row } = await sb.from("whatsapp_inbox")
    .select("id, created_at, direction, message_text, media_type, lead_id, instance_name, team_member_id, wa_message_id, is_group, sender_name, remote_jid, phone, raw_payload")
    .eq("id", inboxId).maybeSingle();
  if (!row || !row.team_member_id || row.is_group || !row.remote_jid || String(row.instance_name ?? "").startsWith("zernio:")) return;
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
    const { data: agents } = await sb.from("crm_agents").select("*").eq("is_active", true).contains("instance_ids", [row.team_member_id]).limit(1);
    let agent = (agents?.[0] ?? null) as (AgentConfig & { id: string | null }) | null;
    if (!agent && dry) agent = { ...defaultAgent(), id: null, name: "Ensaio", assistant_name: "Assistente" };
    if (!agent) { await finish(runId, "skipped", { reason: "sem_agente_ativo" }); return; }
    const { data: inst } = await sb.from("team_members").select("id, nome_completo, evolution_instance_name, evolution_api_key, messaging_provider, ativo").eq("id", row.team_member_id).maybeSingle();
    if (!inst?.ativo || !inst.evolution_instance_name || inst.messaging_provider !== "evolution") { await finish(runId, "skipped", { reason: "instancia_nao_suportada" }); return; }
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
    const convKey = () => `${conv!.id}:${conv!.cycle}`;
    const base = () => ({ agent_id: agent!.id, conversation_id: convKey(), instance_id: inst.id, lead_id: conv!.lead_id, origin });

    // Mensagem enviada pelo número: eco da própria IA ou uma pessoa assumindo a conversa.
    if (row.direction !== "inbound") {
      if (dry) { await finish(runId, "dry_run_done", { reason: "saida" }); return; }
      const since = new Date(now.getTime() - 10 * 60_000).toISOString();
      const { data: mine } = await sb.from("crm_agent_messages").select("id").eq("conversation_id", conv!.id).eq("role", "assistant").eq("content", String(row.message_text ?? "").trim()).gte("created_at", since).limit(1);
      if (mine?.length) { await finish(runId, "skipped", { reason: "eco_do_agente" }); return; }
      await sb.from("crm_agent_conversations").update({ status: "human", human_last_at: now.toISOString(), updated_at: now.toISOString() }).eq("id", conv!.id);
      await event({ ...base(), kind: "human_reply", member_name: inst.nome_completo });
      await finish(runId, "skipped", { reason: "resposta_humana" });
      return;
    }

    const lead = await resolveLead(row.lead_id ?? conv?.lead_id ?? null, jid);
    const contactName = lead?.nome || row.sender_name || null;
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
        const key = (row.raw_payload as { key?: unknown } | null)?.key ?? { id: row.wa_message_id, remoteJid: jid, fromMe: false };
        const media = await downloadMedia(inst as Instance, key);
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
          agent: agent.name, instance: inst.evolution_instance_name, media_type: kind, preview_texto: mediaText.slice(0, 2000), truncated: mediaText.length > 2000, message_id: row.wa_message_id,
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
      const { data: newer } = await sb.from("whatsapp_inbox").select("id, direction").eq("team_member_id", inst.id).eq("remote_jid", jid).gt("created_at", row.created_at).limit(5);
      if (newer?.some((n) => n.direction === "inbound")) { await finish(runId, "skipped", { reason: "mensagem_mais_nova" }); return; }
      const { data: fresh } = await sb.from("crm_agent_conversations").select("status, human_last_at").eq("id", conv!.id).maybeSingle();
      if (fresh?.status === "human" && humanPauseActive(fresh.human_last_at, new Date())) { await finish(runId, "skipped", { reason: "pessoa_atendendo" }); return; }
    }

    // Resposta do agente com o histórico guardado
    let history: { role: string; content: string }[] = [{ role: "user", content }];
    if (!dry) {
      const { data: msgs } = await sb.from("crm_agent_messages").select("role, content").eq("conversation_id", conv!.id).order("created_at", { ascending: false }).limit(Math.min(Number(agent.settings?.history_max ?? 30), 200));
      history = (msgs ?? []).reverse();
    }
    const reply = await aiText(agentSystemPrompt(agent, { leadName: contactName, leadCompany: lead?.empresa_nome ?? null, leadRole: lead?.pessoa_cargo ?? null }, false), history);
    const segments = segmentReply(reply, agent.settings?.segment_limit ?? 350, agent.settings?.segment_min ?? 20);
    if (!segments.length) { await finish(runId, dry ? "dry_run_done" : "failed", { reason: "ia_sem_resposta" }); return; }
    if (dry) { await finish(runId, "dry_run_done", { reply: segments.join("\n---\n") }); return; }

    for (const seg of segments) {
      await sb.from("crm_agent_messages").insert({ conversation_id: conv!.id, role: "assistant", content: seg });
      const res = await evo("/message/sendText", inst as Instance, { number: jid, text: seg });
      if (!res.ok) {
        const detail = (await res.text()).slice(0, 300);
        console.error("[crm-agent-reply] envio", res.status, detail);
        await finish(runId, "failed", { reason: `envio_${res.status}: ${detail}`, reply: segments.join("\n---\n") });
        return;
      }
      await res.text().catch(() => "");
      await sleep(1200);
    }
    const sentAt = new Date().toISOString();
    await sb.from("crm_agent_conversations").update({ last_agent_at: sentAt, updated_at: sentAt }).eq("id", conv!.id);
    const full = segments.join("\n");
    const links = classifyLinks(full);
    for (const url of links.ecommerce) await event({ ...base(), kind: "link_ecommerce", url });
    for (const url of links.knowledge) await event({ ...base(), kind: "link_knowledge", url });
    await timeline(conv!.lead_id, "whatsapp_agent_reply", `crmagent:${runId}`, {
      agent: agent.name, instance: inst.evolution_instance_name, origin, preview_texto: full.slice(0, 2000), truncated: full.length > 2000,
    });
    await finish(runId, "replied", { reply: segments.join("\n---\n") });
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
