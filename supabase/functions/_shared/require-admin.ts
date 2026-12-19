// Porta de entrada para funções que só o administrador (tela Equipe) ou o próprio
// servidor (chave de serviço) podem chamar. Devolve a resposta de recusa, ou null se liberado.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isAdminUser } from "./admin-role.ts";

const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

export function bearerOf(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  return /^bearer\s+/i.test(h) ? h.replace(/^bearer\s+/i, "").trim() : "";
}

export async function requireAdminOrService(req: Request, headers: Record<string, string> = {}): Promise<Response | null> {
  const deny = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), { status, headers: { ...headers, "Content-Type": "application/json" } });
  const token = bearerOf(req);
  if (!token) return deny(401, "Login necessário.");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (serviceKey && same(token, serviceKey)) return null;
  const service = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, { auth: { persistSession: false } });
  const { data, error } = await service.auth.getUser(token);
  if (error || !data?.user) return deny(401, "Sessão inválida.");
  try {
    if (!(await isAdminUser(service, data.user.id))) return deny(403, "Apenas administradores.");
  } catch {
    return deny(500, "Não foi possível confirmar a permissão.");
  }
  return null;
}
