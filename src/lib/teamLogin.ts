import { supabase } from "@/integrations/supabase/client";

export type PhoneLoginResult =
  | { status: "ok"; nome: string | null; teamMember: boolean }
  | { status: "password_required" | "must_change" | "error"; message: string };

/** Entrada por celular: clientes entram direto; a equipe precisa de senha (e troca a inicial no primeiro acesso). */
export async function phoneLogin(input: { phone: string; password?: string; newPassword?: string; teamOnly?: boolean }): Promise<PhoneLoginResult> {
  const { data, error } = await supabase.functions.invoke("client-access-login", {
    body: { action: "direct", phone: input.phone, password: input.password || undefined, new_password: input.newPassword || undefined, team_only: input.teamOnly === true },
  });
  let payload = data as Record<string, unknown> | null;
  if (error) {
    try { payload = await (error as { context?: Response }).context?.json(); } catch { payload = null; }
  }
  if (!payload?.ok) {
    const message = typeof payload?.error === "string" ? payload.error : "Não foi possível entrar. Tente novamente.";
    if (payload?.must_change) return { status: "must_change", message };
    if (payload?.password_required) return { status: "password_required", message };
    return { status: "error", message };
  }
  const { error: eSess } = await supabase.auth.verifyOtp({ type: "email", token_hash: String(payload.token_hash) });
  if (eSess) return { status: "error", message: "Não foi possível abrir a sessão. Tente novamente." };
  return { status: "ok", nome: typeof payload.nome === "string" ? payload.nome : null, teamMember: payload.team_member === true };
}
