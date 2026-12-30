// Porta de entrada para funções internas: só o próprio servidor (chave de serviço)
// ou alguém da equipe interna logado (admin, autor, suporte ou membro ativo da equipe).
// Devolve a resposta de recusa, ou null se liberado. OPTIONS sempre passa (preflight).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { bearerOf } from "./require-admin.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

function roleOf(token: string): string {
  try {
    const p = token.split(".")[1];
    if (!p) return "";
    return String(JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/"))).role ?? "");
  } catch {
    return "";
  }
}

let knownInternalKey = "";
async function internalKeyOk(url: string, serviceKey: string, key: string): Promise<boolean> {
  if (key.length < 40 || !serviceKey) return false;
  if (knownInternalKey && same(key, knownInternalKey)) return true;
  try {
    const service = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { data, error } = await service.rpc("fn_internal_key_ok", { p_key: key });
    if (error || data !== true) return false;
    knownInternalKey = key;
    return true;
  } catch {
    return false;
  }
}

export async function requireStaffOrService(req: Request): Promise<Response | null> {
  if (req.method === "OPTIONS") return null;
  const deny = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const url = Deno.env.get("SUPABASE_URL")!;
  // Rotinas agendadas e disparos do banco mandam a chave interna do sistema (guardada no cofre do banco);
  // a conferência é feita no próprio banco e a chave nunca sai de lá.
  const internalKey = (req.headers.get("x-internal-key") ?? "").trim();
  if (internalKey) {
    if (await internalKeyOk(url, serviceKey, internalKey)) return null;
    return deny(401, "Chave interna inválida.");
  }
  const token = bearerOf(req);
  if (!token) return deny(401, "Login necessário.");
  if (serviceKey && same(token, serviceKey)) return null;
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? serviceKey;
  if (same(token, anon)) return deny(401, "Login necessário.");
  // Rotinas agendadas mandam a chave de serviço guardada no cofre do banco; ela pode ter
  // formato diferente da variável de ambiente, então confirmamos que é mesmo de serviço.
  if (roleOf(token) === "service_role") {
    try {
      const r = await fetch(`${url}/auth/v1/admin/users?page=1&per_page=1`, {
        headers: { apikey: token, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000),
      });
      await r.body?.cancel();
      return r.ok ? null : deny(401, "Chave inválida.");
    } catch {
      return deny(500, "Não foi possível confirmar a permissão.");
    }
  }
  try {
    // A regra de equipe vive no banco (fn_is_internal_staff) e lê o próprio token do usuário.
    const asUser = createClient(url, anon, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: u, error: uErr } = await asUser.auth.getUser(token);
    if (uErr || !u?.user) return deny(401, "Sessão inválida.");
    const { data, error } = await asUser.rpc("fn_is_internal_staff");
    if (error) return deny(500, "Não foi possível confirmar a permissão.");
    if (data !== true) return deny(403, "Apenas a equipe interna.");
  } catch {
    return deny(500, "Não foi possível confirmar a permissão.");
  }
  return null;
}
