// Links e QR Codes rastreáveis dos eventos: leitura do painel, criação e arquivamento.
// Só a equipe interna; as rotinas do banco são chamadas com a chave de serviço depois
// de confirmar a sessão e a função da pessoa.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { BodySchema } from "./logic.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido" }, 405);

  const header = req.headers.get("Authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token || token === ANON_KEY) return json({ ok: false, error: "Autenticação obrigatória" }, 401);

  const service = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: userData, error: userErr } = await service.auth.getUser(token);
  if (userErr || !userData?.user) return json({ ok: false, error: "Sessão inválida ou expirada" }, 401);
  const user = userData.user;

  const { data: isStaff, error: staffErr } = await service.rpc("fn_is_internal_staff", { _user_id: user.id });
  if (staffErr) return json({ ok: false, error: "Não foi possível confirmar a permissão agora. Tente novamente." }, 503);
  if (isStaff !== true) return json({ ok: false, error: "Somente a equipe interna acessa os links dos eventos." }, 403);

  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ ok: false, error: "Corpo inválido" }, 400); }
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) return json({ ok: false, error: parsed.error.flatten().fieldErrors }, 400);
  const body = parsed.data;

  const overview = async () => {
    // Sem prazo em dias: o contato origina o próximo negócio criado para o lead.
    const { data, error } = await service.rpc("fn_event_tracking_overview_internal", { p_event_id: body.event_id, p_window_days: null });
    if (error) throw new Error(error.message);
    return data;
  };

  try {
    if (body.action === "overview") return json({ ok: true, overview: await overview() });

    if (body.action === "create") {
      const { data, error } = await service.rpc("fn_event_create_tracked_links_internal", {
        p_event_id: body.event_id, p_form_id: body.form_id, p_channel: body.channel, p_label: body.label ?? "",
        p_campaign_id: body.campaign_id ?? null, p_campaign_label: body.campaign_label ?? null,
        p_target: body.target, p_kinds: body.kinds, p_actor: user.id, p_actor_email: user.email ?? null,
      });
      if (error) return json({ ok: false, error: error.message }, 400);
      return json({ ok: true, results: data?.results ?? [], overview: await overview() });
    }

    // archive: o link continua funcionando (material impresso não quebra); só sai da lista ativa.
    const { data: owner } = await service.from("event_tracked_links").select("event_id").eq("id", body.link_id).maybeSingle();
    if (!owner || owner.event_id !== body.event_id) return json({ ok: false, error: "Link não encontrado neste evento." }, 404);
    const { error } = await service.rpc("fn_event_archive_tracked_link_internal", { p_link_id: body.link_id, p_archived: body.archived });
    if (error) return json({ ok: false, error: error.message }, 400);
    return json({ ok: true, overview: await overview() });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Erro inesperado" }, 500);
  }
});
