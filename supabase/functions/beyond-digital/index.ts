// Comunidade BEYOND DIGITAL: página pública (contexto, participação e envio de mídias
// direto para o Drive do evento) e área administrativa de publicação e curadoria.
// Ações públicas não exigem login, mas só funcionam com a página publicada e o termo de
// imagem aprovado; ações admin_* exigem sessão da equipe interna.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders as sdkCorsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { normalizeBrazilianPhone } from "../_shared/phone-normalize.ts";
import {
  driveCancelResumable, driveEnsureFolder, driveGetWebViewLink, driveStartResumableUpload, driveUploadChunk, driveUploadFile, getDriveAccessToken,
} from "../_shared/drive.ts";
import {
  AdminSchema, CASE_WORKFLOW_STAGE_LABELS, COMMUNITY_FOLDER, PublicSchema, buildProfessionalDirectory, canSelectMedia, checkFile, checkMediaPurpose, isOpen, matchIdentity, mediaFilename, participantFolderName,
} from "./logic.ts";
import { beyondPageSlugBase, beyondPageSlugCandidate } from "../_shared/beyond-page.ts";

const corsHeaders = {
  ...sdkCorsHeaders,
  "Access-Control-Allow-Headers": `${sdkCorsHeaders["Access-Control-Allow-Headers"]}, x-upload-id, x-participation-id, x-upload-token, x-chunk-start`,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const CHUNK_SIZE = 4 * 1024 * 1024;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const db = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

async function hmac(text: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_ROLE), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const uploadToken = async (participationId: string) => (await hmac("beyond-digital:upload:" + participationId)).slice(0, 48);

/** Sessão opcional: devolve o usuário e se é da equipe interna/administrador. */
async function staffOf(req: Request): Promise<{ id: string; email: string | null; staff: boolean; admin: boolean } | null> {
  const header = req.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || token === ANON_KEY) return null;
  const { data, error } = await db.auth.getUser(token);
  if (error || !data?.user) return null;
  const { data: staff } = await db.rpc("fn_is_internal_staff", { _user_id: data.user.id });
  const { data: roles } = await db.from("user_roles").select("role").eq("user_id", data.user.id).eq("role", "admin").limit(1);
  return { id: data.user.id, email: data.user.email ?? null, staff: staff === true, admin: (roles ?? []).length > 0 };
}

const EVENT_COLS = "id, name, short_name, slug, start_date, end_date, location, company_stand, speakers, drive_folder_id";

async function loadContext(eventRef?: string | null) {
  const { data: settingsRows, error } = await db.from("beyond_digital_settings").select("*").order("created_at");
  if (error) throw new Error(error.message);
  const ids = (settingsRows ?? []).map((s) => s.event_id);
  if (!ids.length) return null;
  const { data: events } = await db.from("smartops_events").select(EVENT_COLS).in("id", ids);
  const ref = (eventRef || "").trim();
  const event = (events ?? []).find((e) => e.id === ref || e.slug === ref) ?? (ref ? null : (events ?? []).find((e) => e.id === ids[0]));
  if (!event) return null;
  const settings = settingsRows!.find((s) => s.event_id === event.id)!;
  const { data: terms } = await db.from("beyond_digital_terms").select("*").order("version", { ascending: false });
  const approved = (terms ?? []).find((t) => t.status === "aprovado") ?? null;
  return { settings, event, terms: terms ?? [], approved, latest: (terms ?? [])[0] ?? null };
}

const limitsOf = (s: any) => ({ max_files: s.max_files, photo_max_mb: s.photo_max_mb, video_max_mb: s.video_max_mb });

function publicEvent(e: any) {
  const speakers = Array.isArray(e.speakers) ? e.speakers : [];
  const sessions = speakers.flatMap((sp: any) => (Array.isArray(sp?.sessions) ? sp.sessions : []).map((s: any) => ({
    speaker: String(sp?.name || ""), date: s?.date ?? null, start_time: s?.start_time ?? null, end_time: s?.end_time ?? null, title: s?.title ?? s?.topic ?? null,
  }))).filter((s: any) => s.date && s.start_time)
    .sort((a: any, b: any) => `${a.date} ${a.start_time}`.localeCompare(`${b.date} ${b.start_time}`));
  return { id: e.id, name: e.name, short_name: e.short_name, slug: e.slug, start_date: e.start_date, end_date: e.end_date, location: e.location, company_stand: e.company_stand, sessions };
}

/** Pasta do participante dentro de "BEYOND DIGITAL - Comunidade" na pasta do Drive do evento. */
async function ensureFolder(ctx: NonNullable<Awaited<ReturnType<typeof loadContext>>>, p: any): Promise<string> {
  if (p.drive_folder_id) return p.drive_folder_id;
  if (!ctx.event.drive_folder_id) throw new Error("A pasta do Drive deste evento ainda não foi criada.");
  const token = await getDriveAccessToken();
  let community = ctx.settings.drive_folder_id as string | null;
  if (!community) {
    community = await driveEnsureFolder(token, ctx.event.drive_folder_id, COMMUNITY_FOLDER);
    await db.from("beyond_digital_settings").update({ drive_folder_id: community, updated_at: new Date().toISOString() }).eq("event_id", ctx.event.id);
  }
  const folder = await driveEnsureFolder(token, community, participantFolderName(p.participant_name, p.id, p.created_at));
  await db.from("beyond_digital_participations").update({ drive_folder_id: folder, drive_folder_url: `https://drive.google.com/drive/folders/${folder}` }).eq("id", p.id);
  return folder;
}

// No profile is returned until a code delivered to this phone has been confirmed.
async function phoneVerification(req: Request, body: any) {
  const ctx = await loadContext(body.event);
  if (!ctx || (!isOpen(ctx.settings, ctx.approved) && !(await staffOf(req))?.staff)) return json({ ok: false, error: "As participações ainda não estão abertas." }, 403);
  const phone = normalizeBrazilianPhone(body.phone);
  if (!phone) return json({ ok: false, error: "Confira seu WhatsApp com DDD." }, 400);
  if (body.action === "request_code") {
    const id = crypto.randomUUID();
    const random = crypto.getRandomValues(new Uint32Array(1))[0];
    const code = String(100000 + random % 900000);
    const { error } = await db.from("beyond_digital_phone_sessions").insert({ id, event_id: ctx.event.id, phone, code_hash: await hmac(`${id}:${code}`), expires_at: new Date(Date.now() + 600000).toISOString() });
    if (error) throw error;
    const { data: sender } = await db.from("team_members").select("id").eq("evolution_instance_name", Deno.env.get("CS_EVOLUTION_INSTANCE") || "cs_principal").maybeSingle();
    if (!sender) return json({ ok: false, error: "Não foi possível enviar o código agora." }, 503);
    const { data: sent, error: sendError } = await db.functions.invoke("smart-ops-wa-send", { body: { to: phone, team_member_id: sender.id, source: "beyond_digital_verification", message: `Seu código para participar do BEYOND DIGITAL é: *${code}*. Válido por 10 minutos. Não compartilhe este código.` } });
    if (sendError || !sent || sent.success === false || sent.error) return json({ ok: false, error: "Não foi possível enviar o código. Tente novamente." }, 503);
    return json({ ok: true, session_id: id });
  }
  const { data: rows, error } = await db.rpc("bd_claim_phone_attempt", { p_id: body.session_id });
  if (error) throw error;
  const session = rows?.[0];
  if (!session || session.phone !== phone || session.event_id !== ctx.event.id || session.code_hash !== await hmac(`${session.id}:${body.code}`)) return json({ ok: false, error: "Código inválido ou expirado." }, 401);
  const token = crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
  const { data: claimed, error: claimError } = await db.from("beyond_digital_phone_sessions").update({ verified_at: new Date().toISOString(), token_hash: await hmac(token), expires_at: new Date(Date.now() + 7200000).toISOString() }).eq("id", session.id).is("verified_at", null).select("id").maybeSingle();
  if (claimError || !claimed) return json({ ok: false, error: "Solicite um novo código." }, 401);
  const { data: leads, error: leadError } = await db.from("lia_attendances").select("nome,email,instagram,area_atuacao,especialidade").eq("telefone_normalized", phone).is("merged_into", null).limit(2);
  if (leadError) throw leadError;
  const profile = leads?.length === 1 ? leads[0] : null;
  return json({ ok: true, identity_token: token, profile });
}

async function participate(req: Request, body: any) {
  const ctx = await loadContext(body.event);
  if (!ctx) return json({ ok: false, error: "Página não encontrada." }, 404);
  const open = isOpen(ctx.settings, ctx.approved);
  const who = open ? null : await staffOf(req);
  const preview = !open && who?.staff === true;
  if (!open && !preview) return json({ ok: false, error: "As participações ainda não estão abertas." }, 403);
  const term = open ? ctx.approved : (ctx.approved ?? ctx.latest);
  if (!term) return json({ ok: false, error: "O termo de autorização de imagem ainda não está disponível." }, 409);
  if (body.term_version !== term.version) return json({ ok: false, error: "O termo de autorização foi atualizado. Recarregue a página e leia a nova versão." }, 409);
  if (!body.story && !body.case_planning && !body.case_workflow_stage && body.files_planned < 1) return json({ ok: false, error: "Conte sua história, preencha o caso clínico ou envie ao menos uma foto ou vídeo." }, 400);
  if (body.files_planned > ctx.settings.max_files) return json({ ok: false, error: `Envie até ${ctx.settings.max_files} arquivos por participação.` }, 400);
  if (body.case_files_planned > body.files_planned) return json({ ok: false, error: "Confira os arquivos do caso clínico." }, 400);
  const phone = normalizeBrazilianPhone(body.phone);
  if (!phone) return json({ ok: false, error: "Confira o número de WhatsApp com DDD." }, 400);

  const { data: verified } = await db.from("beyond_digital_phone_sessions").select("id, phone, token_hash").eq("id", body.identity_session_id).eq("event_id", ctx.event.id).not("verified_at", "is", null).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (!verified || verified.phone !== phone || verified.token_hash !== await hmac(body.identity_token)) return json({ ok: false, error: "Confirme seu WhatsApp antes de participar." }, 401);

  // Identificação silenciosa: o visitante recebe sempre a mesma resposta, exista cadastro ou não.
  const { data: byPhone } = await db.from("lia_attendances").select("id, email").eq("telefone_normalized", phone).is("merged_into", null).order("created_at").limit(10);
  const { data: emailId } = await db.rpc("find_lead_id_by_email_ci", { p_email: body.email, p_exclude_id: null });
  let byEmailId: string | null = null;
  if (emailId) {
    const { data: row } = await db.from("lia_attendances").select("id, merged_into").eq("id", emailId).maybeSingle();
    byEmailId = row ? (row.merged_into ?? row.id) : null;
  }
  const found = matchIdentity(byPhone ?? [], byEmailId, body.email);
  let leadId = found.leadId;
  if (!leadId) {
    // Cadastro simplificado: sem formulário comercial, não gera negócio no CRM.
    const { data: created, error: createErr } = await db.from("lia_attendances").insert({
      nome: body.name, email: body.email, telefone_raw: body.phone, telefone_normalized: phone,
      instagram: body.instagram || null, area_atuacao: body.area_atuacao || null, especialidade: body.especialidade || null,
      source: "beyond_digital", origem_primeiro_contato: `BEYOND DIGITAL - ${ctx.event.short_name || ctx.event.name}`,
    }).select("id").single();
    if (createErr || !created) return json({ ok: false, error: "Não foi possível concluir seu cadastro agora. Tente novamente." }, 500);
    leadId = created.id;
  }

  // Only the single phone-verified profile may be edited; email matches are not proof of ownership.
  if (byPhone?.length === 1 && byPhone[0].id === leadId) {
    const { error: editError } = await db.from("lia_attendances").update({ area_atuacao: body.area_atuacao || null, especialidade: body.especialidade || null }).eq("id", leadId).is("merged_into", null);
    if (editError) throw editError;
  }

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("cf-connecting-ip") || "";
  const { data: p, error: pErr } = await db.from("beyond_digital_participations").insert({
    event_id: ctx.event.id, lead_id: leadId, participant_name: body.name, participant_phone: phone, participant_email: body.email,
    identity_match: found.match, story: body.story || null,
    case_planning: body.case_planning || null, case_workflow_stage: body.case_workflow_stage || null,
    term_id: term.id, term_version: term.version,
    consent_ip_hash: ip ? (await hmac("beyond-digital:ip:" + ip)).slice(0, 32) : null, is_preview: preview,
    utm_source: body.utm_source || null, utm_medium: body.utm_medium || null, utm_campaign: body.utm_campaign || null,
    utm_content: body.utm_content || null, utm_term: body.utm_term || null,
  }).select("*").single();
  if (pErr || !p) return json({ ok: false, error: "Não foi possível registrar sua participação. Tente novamente." }, 500);

  // Registro no cadastro central: pertencimento, participação no evento e linha do tempo.
  await db.from("beyond_digital_members").upsert({ lead_id: leadId, first_event_id: ctx.event.id }, { onConflict: "lead_id", ignoreDuplicates: true });
  await ensurePageSlugs([leadId]).catch((e) => console.error("[beyond-digital] page slug", e));
  if (!preview) {
    const key = `lead:${leadId}`;
    const { data: ep } = await db.from("event_participants").select("id, fontes").eq("event_id", ctx.event.id).eq("dedupe_key", key).maybeSingle();
    if (!ep) {
      await db.from("event_participants").insert({ event_id: ctx.event.id, dedupe_key: key, lead_id: leadId, nome: body.name, email: body.email, telefone: phone, fontes: ["beyond_digital"], captured_at: p.created_at, in_sistema_b: true });
    } else if (!(ep.fontes ?? []).includes("beyond_digital")) {
      await db.from("event_participants").update({ fontes: [...(ep.fontes ?? []), "beyond_digital"] }).eq("id", ep.id);
    }
  }
  await db.from("lead_activity_log").insert({
    lead_id: leadId, event_type: "beyond_digital_participation", entity_type: "community", entity_id: p.id,
    entity_name: "BEYOND DIGITAL - participação", source_channel: "beyond_digital", event_timestamp: p.created_at, dedupe_hash: `beyond_digital:${p.id}`,
    event_data: {
      label: `Participação na comunidade BEYOND DIGITAL${preview ? " (teste)" : ""}`, evento: ctx.event.short_name || ctx.event.name, event_id: ctx.event.id,
      participation_id: p.id, com_historia: !!body.story, com_caso_clinico: !!(body.case_planning || body.case_workflow_stage || body.case_files_planned),
      case_workflow_stage: body.case_workflow_stage || null, arquivos_previstos: body.files_planned, termo_versao: term.version, autorizacao_imagem: true,
      instagram: body.instagram || null, area_atuacao: body.area_atuacao || null, especialidade: body.especialidade || null,
    },
  });

  // História e planejamento também vão para a pasta do participante (sem bloquear a resposta em caso de falha).
  if (body.story || body.case_planning || body.case_workflow_stage) {
    try {
      const folder = await ensureFolder(ctx, p);
      const caseText = body.case_planning || body.case_workflow_stage
        ? `\n\nCASO CLÍNICO\nEtapa do fluxo digital: ${CASE_WORKFLOW_STAGE_LABELS[body.case_workflow_stage] || "Não informada"}\n\nDescrição do planejamento do tratamento:\n${body.case_planning || "Não informada"}\n`
        : "";
      await driveUploadFile({ token: await getDriveAccessToken(), folderId: folder, name: "00_HISTORIA.txt", mimeType: "text/plain",
        content: `${body.name}\nRecebida em ${p.created_at}\nTermo de imagem: versão ${term.version}\n\n${body.story || "História não informada"}\n${caseText}` });
    } catch (e) { console.warn("[beyond-digital] história no Drive falhou:", e instanceof Error ? e.message : e); }
  }
  return json({ ok: true, participation_id: p.id, token: await uploadToken(p.id), chunk_size: CHUNK_SIZE, limits: limitsOf(ctx.settings) });
}

async function uploadPrepare(body: any) {
  if (body.token !== (await uploadToken(body.participation_id))) return json({ ok: false, error: "Envio não autorizado." }, 403);
  const { data: p } = await db.from("beyond_digital_participations").select("*").eq("id", body.participation_id).maybeSingle();
  if (!p) return json({ ok: false, error: "Participação não encontrada." }, 404);
  if (p.consent_revoked_at) return json({ ok: false, error: "Esta participação não aceita novos arquivos." }, 409);
  // Envio só na janela da participação (2 horas), para o endereço não virar depósito permanente.
  if (Date.now() - new Date(p.created_at).getTime() > 2 * 60 * 60 * 1000) return json({ ok: false, error: "O prazo de envio desta participação terminou. Envie uma nova participação." }, 409);
  const ctx = await loadContext(p.event_id);
  if (!ctx) return json({ ok: false, error: "Página não encontrada." }, 404);
  const check = checkFile(body.mime_type, body.size_bytes, limitsOf(ctx.settings));
  if (!check.ok) return json({ ok: false, error: check.error }, 415);
  const purposeProblem = checkMediaPurpose(body.purpose, check.kind);
  if (purposeProblem) return json({ ok: false, error: purposeProblem }, 415);
  const { data: existing } = await db.from("beyond_digital_media").select("id, purpose").eq("participation_id", p.id).neq("status", "cancelled");
  if ((existing ?? []).length >= ctx.settings.max_files) return json({ ok: false, error: `Limite de ${ctx.settings.max_files} arquivos por participação atingido.` }, 409);
  if (body.purpose !== "community" && (existing ?? []).some((item) => item.purpose === body.purpose)) return json({ ok: false, error: "Esta foto do caso clínico já foi enviada." }, 409);

  const folder = await ensureFolder(ctx, p);
  const filename = mediaFilename(p.participant_name, check.kind, (existing ?? []).length + 1, check.ext, body.purpose);
  const sessionUri = await driveStartResumableUpload(await getDriveAccessToken(), folder, filename, body.mime_type, body.size_bytes);
  const { data: row, error } = await db.from("beyond_digital_media").insert({
    participation_id: p.id, kind: check.kind, purpose: body.purpose, original_filename: body.filename, generated_filename: filename, mime_type: body.mime_type,
    size_bytes: body.size_bytes, drive_folder_id: folder, resumable_session_uri: sessionUri,
  }).select("id").single();
  if (error || !row) { await driveCancelResumable(sessionUri).catch(() => {}); return json({ ok: false, error: "Não foi possível iniciar o envio." }, 500); }
  return json({ ok: true, upload_id: row.id, chunk_size: CHUNK_SIZE });
}

async function uploadChunk(req: Request) {
  const uploadId = req.headers.get("x-upload-id") || "";
  const participationId = req.headers.get("x-participation-id") || "";
  const start = Number(req.headers.get("x-chunk-start") || "0");
  if (!/^[0-9a-f-]{36}$/i.test(uploadId) || !/^[0-9a-f-]{36}$/i.test(participationId)) return json({ ok: false, error: "Envio inválido." }, 400);
  if (req.headers.get("x-upload-token") !== (await uploadToken(participationId))) return json({ ok: false, error: "Envio não autorizado." }, 403);
  const { data: row } = await db.from("beyond_digital_media").select("id, participation_id, size_bytes, resumable_session_uri, status, drive_file_id").eq("id", uploadId).maybeSingle();
  if (!row || row.participation_id !== participationId) return json({ ok: false, error: "Envio não encontrado." }, 404);
  if (row.status === "completed") return json({ ok: true, done: true, received: Number(row.size_bytes) });
  if (!row.resumable_session_uri || row.status === "cancelled") return json({ ok: false, error: "Sessão de envio indisponível." }, 409);
  const bytes = new Uint8Array(await req.arrayBuffer());
  if (!bytes.byteLength) return json({ ok: false, error: "Bloco vazio." }, 400);
  if (bytes.byteLength > CHUNK_SIZE + 1024) return json({ ok: false, error: "Bloco maior que o permitido." }, 413);
  if (!Number.isFinite(start) || start < 0 || start + bytes.byteLength > Number(row.size_bytes)) return json({ ok: false, error: "Bloco fora do tamanho declarado." }, 400);
  try {
    const res = await driveUploadChunk(row.resumable_session_uri, bytes, start, Number(row.size_bytes));
    const now = new Date().toISOString();
    if (res.done) {
      const link = res.webViewLink || (res.fileId ? await driveGetWebViewLink("gateway", res.fileId) : null);
      await db.from("beyond_digital_media").update({ status: "completed", bytes_uploaded: Number(row.size_bytes), drive_file_id: res.fileId ?? null, drive_web_view_link: link, resumable_session_uri: null, updated_at: now }).eq("id", uploadId);
      return json({ ok: true, done: true, received: Number(row.size_bytes) });
    }
    await db.from("beyond_digital_media").update({ status: "uploading", bytes_uploaded: res.received, updated_at: now }).eq("id", uploadId);
    return json({ ok: true, done: false, received: res.received });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Falha no envio" }, 502);
  }
}

/** Garante o identificador da página /kol/<nome.inicial>; grava uma única vez e nunca troca o que já existe. */
async function ensurePageSlugs(leadIds: string[]) {
  const out = new Map<string, string>();
  if (!leadIds.length) return out;
  const { data: rows } = await db.from("beyond_digital_members").select("lead_id, page_slug").in("lead_id", leadIds);
  const missing = (rows ?? []).filter((r) => !r.page_slug).map((r) => r.lead_id as string);
  for (const r of rows ?? []) if (r.page_slug) out.set(r.lead_id, r.page_slug);
  if (!missing.length) return out;
  const { data: leads } = await db.from("lia_attendances").select("id, nome, prof_display_name").in("id", missing);
  for (const id of missing) {
    const lead = (leads ?? []).find((l) => l.id === id);
    const base = beyondPageSlugBase(lead?.prof_display_name || lead?.nome);
    for (let n = 1; n <= 200; n++) {
      const slug = beyondPageSlugCandidate(base, n);
      const { data, error } = await db.from("beyond_digital_members").update({ page_slug: slug }).eq("lead_id", id).is("page_slug", null).select("page_slug");
      if (error?.code === "23505") continue;
      if (error) { console.error("[beyond-digital] page slug", error.message); break; }
      if (data?.length) out.set(id, slug);
      else {
        const { data: cur } = await db.from("beyond_digital_members").select("page_slug").eq("lead_id", id).maybeSingle();
        if (cur?.page_slug) out.set(id, cur.page_slug);
      }
      break;
    }
  }
  return out;
}

async function adminOverview(eventId: string) {
  const ctx = await loadContext(eventId);
  if (!ctx) return null;
  const { data: parts } = await db.from("beyond_digital_participations").select("*").eq("event_id", eventId).order("created_at", { ascending: false }).limit(500);
  const ids = (parts ?? []).map((p) => p.id);
  const { data: media } = ids.length ? await db.from("beyond_digital_media").select("id, participation_id, kind, purpose, original_filename, generated_filename, mime_type, size_bytes, drive_file_id, drive_web_view_link, status, curation, selected").in("participation_id", ids).order("created_at") : { data: [] as any[] };
  const termStatus = new Map(ctx.terms.map((t) => [t.id, t.status]));
  const real = (parts ?? []).filter((p) => !p.is_preview);
  const { data: members } = await db.from("beyond_digital_members").select("lead_id, joined_at").order("joined_at", { ascending: false }).limit(5000);
  const directoryIds = Array.from(new Set([...(members ?? []).map((m) => m.lead_id), ...(parts ?? []).map((p) => p.lead_id)]));
  const { data: directoryLeads } = directoryIds.length
    ? await db.from("lia_attendances").select("id, nome, prof_display_name, email, telefone_normalized, prof_photo_url, prof_cro, area_atuacao, especialidade, prof_updated_at").in("id", directoryIds).is("merged_into", null)
    : { data: [] as any[] };
  const slugs = await ensurePageSlugs((members ?? []).map((m) => m.lead_id));
  const professionals = buildProfessionalDirectory(members ?? [], directoryLeads ?? [], parts ?? [])
    .map((p) => ({ ...p, page_slug: slugs.get(p.lead_id) ?? null }));
  return {
    event: publicEvent(ctx.event), has_drive: !!ctx.event.drive_folder_id,
    settings: { published: ctx.settings.published, homologated_at: ctx.settings.homologated_at, homologated_by_email: ctx.settings.homologated_by_email, ...limitsOf(ctx.settings), drive_folder_id: ctx.settings.drive_folder_id },
    open: isOpen(ctx.settings, ctx.approved), terms: ctx.terms, professionals,
    stats: {
      participacoes: real.length, pessoas: new Set(real.map((p) => p.lead_id)).size, novos_cadastros: real.filter((p) => p.identity_match === "novo").length,
      aprovadas: real.filter((p) => p.status === "aprovada").length, revogadas: real.filter((p) => p.consent_revoked_at).length,
      midias: (media ?? []).filter((m) => m.status === "completed").length, selecionadas: (media ?? []).filter((m) => m.selected).length,
    },
    participations: (parts ?? []).map((p) => ({ ...p, consent_ip_hash: undefined, term_status: termStatus.get(p.term_id) ?? "rascunho", media: (media ?? []).filter((m) => m.participation_id === p.id) })),
  };
}

async function admin(req: Request, raw: any) {
  const who = await staffOf(req);
  if (!who) return json({ ok: false, error: "Autenticação obrigatória" }, 401);
  if (!who.staff) return json({ ok: false, error: "Somente a equipe interna acessa a curadoria." }, 403);
  const parsed = AdminSchema.safeParse(raw);
  if (!parsed.success) return json({ ok: false, error: parsed.error.flatten().fieldErrors }, 400);
  const b = parsed.data; const now = new Date().toISOString();
  const adminOnly = () => (who.admin ? null : json({ ok: false, error: "Somente administradores publicam a página e aprovam o termo." }, 403));
  if (b.action === "admin_events") {
    const { data: settings } = await db.from("beyond_digital_settings").select("event_id").order("created_at");
    const ids = (settings ?? []).map((setting) => setting.event_id);
    const { data: events } = ids.length
      ? await db.from("smartops_events").select("id, name, short_name").in("id", ids)
      : { data: [] as any[] };
    const ordered = ids.flatMap((id) => (events ?? []).filter((event) => event.id === id));
    return json({ ok: true, events: ordered });
  }
  const ctx = await loadContext(b.event_id);
  if (!ctx) return json({ ok: false, error: "Este evento não tem a comunidade BEYOND DIGITAL configurada." }, 404);
  const done = async () => json({ ok: true, overview: { ...(await adminOverview(b.event_id)), is_admin: who.admin } });

  if (b.action === "admin_overview") return done();

  if (b.action === "admin_save_term") {
    const denied = adminOnly(); if (denied) return denied;
    if (ctx.latest && ctx.latest.status === "rascunho") {
      await db.from("beyond_digital_terms").update({ body: b.body, created_by_email: who.email }).eq("id", ctx.latest.id);
    } else {
      await db.from("beyond_digital_terms").insert({ version: (ctx.latest?.version ?? 0) + 1, body: b.body, created_by_email: who.email });
    }
    return done();
  }
  if (b.action === "admin_approve_term") {
    const denied = adminOnly(); if (denied) return denied;
    const term = ctx.terms.find((t) => t.id === b.term_id);
    if (!term || term.status !== "rascunho") return json({ ok: false, error: "Só um termo em rascunho pode ser aprovado." }, 409);
    await db.from("beyond_digital_terms").update({ status: "substituido" }).eq("status", "aprovado");
    await db.from("beyond_digital_terms").update({ status: "aprovado", approved_at: now, approved_by: who.id, approved_by_email: who.email }).eq("id", term.id);
    return done();
  }
  if (b.action === "admin_publish") {
    const denied = adminOnly(); if (denied) return denied;
    if (b.published && !ctx.approved) return json({ ok: false, error: "Aprove o termo de autorização de imagem antes de publicar." }, 409);
    if (b.published && !ctx.event.drive_folder_id) return json({ ok: false, error: "Crie a pasta do Drive do evento antes de publicar." }, 409);
    await db.from("beyond_digital_settings").update(b.published
      ? { published: true, homologated_at: now, homologated_by: who.id, homologated_by_email: who.email, updated_at: now }
      : { published: false, updated_at: now }).eq("event_id", b.event_id);
    return done();
  }
  if (b.action === "admin_limits") {
    const denied = adminOnly(); if (denied) return denied;
    await db.from("beyond_digital_settings").update({ max_files: b.max_files, photo_max_mb: b.photo_max_mb, video_max_mb: b.video_max_mb, updated_at: now }).eq("event_id", b.event_id);
    return done();
  }

  if (b.action === "admin_media") {
    const { data: m } = await db.from("beyond_digital_media").select("id, curation, selected, participation_id").eq("id", b.media_id).maybeSingle();
    const { data: p } = m ? await db.from("beyond_digital_participations").select("*").eq("id", m.participation_id).maybeSingle() : { data: null };
    if (!m || !p || p.event_id !== b.event_id) return json({ ok: false, error: "Mídia não encontrada neste evento." }, 404);
    const curation = b.curation ?? m.curation;
    let selected = b.selected ?? m.selected;
    if (curation !== "aprovada") selected = false;
    if (selected) {
      const blocked = canSelectMedia({ ...p, term_status: ctx.terms.find((t) => t.id === p.term_id)?.status ?? "rascunho" }, curation);
      if (blocked) return json({ ok: false, error: blocked }, 409);
    }
    await db.from("beyond_digital_media").update({ curation, selected, curated_at: now, curated_by_email: who.email, updated_at: now }).eq("id", m.id);
    return done();
  }

  const { data: p } = await db.from("beyond_digital_participations").select("id, event_id").eq("id", b.participation_id).maybeSingle();
  if (!p || p.event_id !== b.event_id) return json({ ok: false, error: "Participação não encontrada neste evento." }, 404);
  if (b.action === "admin_curate") {
    await db.from("beyond_digital_participations").update({ status: b.status, curation_note: b.note ?? null, curated_at: now, curated_by_email: who.email, updated_at: now }).eq("id", p.id);
    if (b.status !== "aprovada") await db.from("beyond_digital_media").update({ selected: false, updated_at: now }).eq("participation_id", p.id);
    return done();
  }
  // admin_revoke: revogar retira toda mídia da seleção; o histórico da autorização é mantido.
  await db.from("beyond_digital_participations").update(b.revoked
    ? { consent_revoked_at: now, consent_revoked_reason: b.reason ?? null, consent_revoked_by_email: who.email, updated_at: now }
    : { consent_revoked_at: null, consent_revoked_reason: null, consent_revoked_by_email: null, updated_at: now }).eq("id", p.id);
  if (b.revoked) await db.from("beyond_digital_media").update({ selected: false, updated_at: now }).eq("participation_id", p.id);
  return done();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido" }, 405);
  try {
    if (new URL(req.url).searchParams.get("action") === "upload_chunk") return await uploadChunk(req);
    let raw: any;
    try { raw = await req.json(); } catch { return json({ ok: false, error: "Corpo inválido" }, 400); }
    if (typeof raw?.action === "string" && raw.action.startsWith("admin_")) return await admin(req, raw);

    const parsed = PublicSchema.safeParse(raw);
    if (!parsed.success) {
      const fields = parsed.error.flatten().fieldErrors as Record<string, string[] | undefined>;
      const first = Object.values(fields).flat().find(Boolean);
      return json({ ok: false, error: first || "Confira os dados informados.", fields }, 400);
    }
    const body = parsed.data;
    if (body.action === "request_code" || body.action === "verify_code") return await phoneVerification(req, body);
    if (body.action === "participate") return await participate(req, body);
    if (body.action === "upload_prepare") return await uploadPrepare(body);

    // context: o que a página pública pode mostrar agora.
    const ctx = await loadContext(body.event);
    if (!ctx) return json({ ok: false, error: "Página não encontrada." }, 404);
    const open = isOpen(ctx.settings, ctx.approved);
    const who = open ? null : await staffOf(req);
    const preview = !open && who?.staff === true;
    const term = open ? ctx.approved : preview ? (ctx.approved ?? ctx.latest) : null;
    return json({
      ok: true, open, preview, event: publicEvent(ctx.event), limits: limitsOf(ctx.settings),
      term: term ? { version: term.version, body: term.body, approved: term.status === "aprovado" } : null,
    });
  } catch (e) {
    console.error("[beyond-digital]", e);
    return json({ ok: false, error: "Não foi possível concluir agora. Tente novamente." }, 500);
  }
});
