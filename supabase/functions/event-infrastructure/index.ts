// Painel de infraestrutura do evento: consulta a situação dos recursos, completa
// somente o que falta e registra a situação manual. Só administradores; as rotinas
// do banco são chamadas com a chave de serviço depois de confirmar o papel.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { isAdminUser } from "../_shared/admin-role.ts";
import { BodySchema, shouldCreateDrive, summarize, type StepResult } from "./logic.ts";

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

  let admin = false;
  try {
    admin = await isAdminUser(service, user.id);
  } catch (_e) {
    return json({ ok: false, error: "Não foi possível confirmar a permissão agora. Tente novamente." }, 503);
  }
  if (!admin) return json({ ok: false, error: "Somente administradores acessam a infraestrutura dos eventos." }, 403);

  let raw: unknown;
  try { raw = await req.json(); } catch { return json({ ok: false, error: "Corpo inválido" }, 400); }
  const parsed = BodySchema.safeParse(raw);
  if (!parsed.success) return json({ ok: false, error: parsed.error.flatten().fieldErrors }, 400);
  const body = parsed.data;

  const infra = async () => {
    const { data, error } = await service.rpc("fn_event_infrastructure_internal", { p_event_id: body.event_id });
    if (error) throw new Error(error.message);
    return data;
  };

  try {
    if (body.action === "get") return json({ ok: true, infrastructure: await infra() });

    if (body.action === "set_state") {
      const { error } = await service.rpc("fn_event_set_resource_state_internal", {
        p_event_id: body.event_id, p_resource: body.resource, p_state: body.state,
        p_note: body.note || null, p_actor: user.id, p_actor_email: user.email ?? null,
      });
      if (error) return json({ ok: false, error: error.message }, 400);
      return json({ ok: true, infrastructure: await infra() });
    }

    // complete
    const { data: run, error: runErr } = await service.rpc("fn_event_complete_structure_internal", {
      p_event_id: body.event_id, p_actor: user.id, p_actor_email: user.email ?? null,
    });
    if (runErr) return json({ ok: false, error: runErr.message }, 400);
    const results: StepResult[] = Array.isArray(run?.results) ? [...run.results] : [];

    const before = await infra();
    const drive = (before?.resources ?? []).find((r: { key: string }) => r.key === "drive");
    if (shouldCreateDrive(results, before?.event?.event_type ?? null, drive?.manual_state ?? null)) {
      let result = "created", detail: string | null = null, errorText: string | null = null;
      try {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/event-create-drive-folder`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, apikey: ANON_KEY },
          body: JSON.stringify({ event_id: body.event_id }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload?.folder_url) throw new Error(payload?.error || `Falha ao criar a pasta (${res.status})`);
        detail = "Pasta do Drive criada";
      } catch (e) {
        result = "error";
        errorText = e instanceof Error ? e.message : String(e);
      }
      await service.from("smartops_event_provisioning_log").insert({
        event_id: body.event_id, run_id: run?.run_id ?? null, resource_key: "drive", action: "provision",
        result, detail, error: errorText?.slice(0, 1000) ?? null, executed_by: user.id, executed_by_email: user.email ?? null,
      });
      const i = results.findIndex((r) => r.resource === "drive");
      const entry: StepResult = { resource: "drive", result, ...(errorText ? { error: errorText } : {}) };
      if (i >= 0) results[i] = entry; else results.push(entry);
    }

    return json({ ok: true, run_id: run?.run_id ?? null, results, summary: summarize(results), infrastructure: await infra() });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "Erro inesperado" }, 500);
  }
});
