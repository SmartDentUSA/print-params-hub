// client-access-login — login de clientes por celular (magic link por SMS).
// Ações: request (envia link), lookup (dados do token), confirm (cria sessão).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { findTeamMemberByPhone } from "../_shared/team-phone-match.ts";
import { z } from "npm:zod@3.23.8";
import { newPasswordError } from "./password.ts";

const PasswordIn = z.object({ password: z.string().max(200).optional(), new_password: z.string().max(200).optional() });

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const FN = "client-access-login";
const DISPARO_PRO_URL = "https://apihttp.disparopro.com.br:8433/mt";
const DISPARO_PRO_SERVICO = Deno.env.get("DISPARO_PRO_SERVICO") || "short";
const PUBLIC_BASE = (Deno.env.get("NPS_PUBLIC_BASE_URL") ?? "https://www.smartdent.com.br").replace(/\/+$/, "");
const SHORT_BASE = (Deno.env.get("SHORT_LINK_BASE_R") ?? "https://admin.smartdent.com.br/r").replace(/\/+$/, "");
const TOKEN_TTL_MIN = 15;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

function normalizePhone(raw: string): string {
  let d = String(raw || "").replace(/\D+/g, "");
  if (!d) return "";
  // remove prefixos 55 repetidos (ex.: usuário digita "55199926123" -> não virar 5555...)
  while (d.length > 11 && d.startsWith("55")) {
    const rest = d.slice(2);
    if (rest.length >= 10) d = rest; else break;
  }
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return d.length > 11 ? `55${d.slice(-11)}` : d;
}
function maskPhone(p: string): string {
  const d = p.replace(/\D+/g, "");
  const local = d.startsWith("55") ? d.slice(2) : d;
  if (local.length < 8) return `(••) ••••-${local.slice(-4)}`;
  return `(${local.slice(0, 2)}) ••••-${local.slice(-4)}`;
}
function newToken(): string {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
function randomCode(len = 6): string {
  const alphabet = "abcdefghijkmnpqrstuvwxyz23456789";
  const b = new Uint8Array(len);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => alphabet[x % alphabet.length]).join("");
}
function firstName(n?: string | null): string {
  const s = (n ?? "").trim().split(/\s+/)[0] ?? "";
  return s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : "";
}
function technicalEmail(phone: string): string {
  return `${phone}@phone.smartdent.local`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const log = async (severity: string, error_type: string, details: unknown) => {
    try { await supabase.from("system_health_logs").insert({ function_name: FN, severity, error_type, details }); } catch { /* noop */ }
  };

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "request");

    // ---------- 1. Login direto pelo celular (base de clientes) ----------
    if (action === "request" || action === "direct") {
      const phone = normalizePhone(body?.phone);
      if (phone.length < 12) return json({ ok: false, error: "Informe um celular válido com DDD." }, 400);

      const local = phone.slice(2);
      const variants = [phone, local];
      // 9º dígito: tenta com e sem
      if (local.length === 11) variants.push(`55${local.slice(0, 2)}${local.slice(3)}`);
      if (local.length === 10) variants.push(`55${local.slice(0, 2)}9${local.slice(2)}`);

      let lead: { id: string; nome: string | null } | null = null;
      for (const v of variants) {
        const digits = v.replace(/\D+/g, "").slice(-10);
        const { data, error: eSel } = await supabase
          .from("lia_attendances")
          .select("id, nome, telefone_normalized, telefone_raw")
          .is("merged_into", null)
          .or(`telefone_normalized.ilike.%${digits}%,telefone_raw.ilike.%${digits}%`)
          .limit(1);
        if (eSel) await log("error", "lead_lookup_failed", { message: eSel.message });
        if (data?.[0]) { lead = { id: data[0].id, nome: data[0].nome }; break; }
      }

      // Team member (equipe Smart Dent): qualquer celular cadastrado no membro ativo
      // (WhatsApp, instância ou notificação), com ou sem 55 e 9º dígito.
      let teamMember: { id: string; nome_completo: string } | null = null;
      {
        const { data: tms, error: eTm } = await supabase
          .from("team_members")
          .select("id, nome_completo, whatsapp_number, evolution_phone, notification_phone")
          .eq("ativo", true);
        if (eTm) await log("error", "team_lookup_failed", { message: eTm.message });
        const hit = findTeamMemberByPhone((tms ?? []) as any[], phone);
        if (hit) teamMember = { id: hit.id, nome_completo: hit.nome_completo };
      }

      // Entrada do CRM: só a equipe; mesma resposta de senha errada para não revelar quem é da equipe.
      if (body?.team_only === true && !teamMember) {
        return json({ ok: false, password_required: true, error: "Celular ou senha incorretos." });
      }
      // Sem cadastro na base de clientes nem na equipe → não libera acesso.
      if (!lead && !teamMember) {
        return json({ ok: false, error: "Não encontramos este celular na nossa base de clientes." }, 404);
      }

      // Equipe: além do celular, exige a senha cadastrada (inicial com troca obrigatória).
      // Respostas com status 200 para o navegador conseguir ler o motivo.
      if (teamMember) {
        const parsed = PasswordIn.safeParse({ password: body?.password ?? undefined, new_password: body?.new_password ?? undefined });
        if (!parsed.success) return json({ ok: false, password_required: true, error: "Senha inválida." });
        const password = parsed.data.password ?? "";
        if (!password) return json({ ok: false, password_required: true, error: "Informe a sua senha." });
        const { data: verdict, error: eV } = await supabase.rpc("fn_team_password_verify", { p_member: teamMember.id, p_password: password });
        if (eV) throw eV;
        if (verdict === "locked") return json({ ok: false, password_required: true, error: "Muitas tentativas seguidas. Aguarde 10 minutos e tente de novo." });
        if (verdict === "must_change") {
          const next = parsed.data.new_password ?? "";
          if (!next) return json({ ok: false, password_required: true, must_change: true, error: "Crie uma nova senha para continuar." });
          const problem = newPasswordError(next);
          if (problem) return json({ ok: false, password_required: true, must_change: true, error: problem });
          const { error: eSet } = await supabase.rpc("fn_team_password_set", { p_member: teamMember.id, p_password: next });
          if (eSet) throw eSet;
          await log("info", "team_password_changed", { team_member_id: teamMember.id });
        } else if (verdict !== "ok") {
          return json({ ok: false, password_required: true, error: "Celular ou senha incorretos." });
        }
      }

      const email = technicalEmail(phone);
      const { data: created, error: eCreate } = await supabase.auth.admin.createUser({
        email,
        email_confirm: true,
        user_metadata: {
          nome: lead?.nome ?? teamMember?.nome_completo,
          phone,
          ...(lead ? { lead_id: lead.id } : {}),
          ...(teamMember ? { team_member_id: teamMember.id } : {}),
          tipo: teamMember ? "equipe" : "cliente",
        },
      });
      if (eCreate && !/already/i.test(eCreate.message)) throw eCreate;
      let userId = created?.user?.id ?? null;
      if (!userId) {
        const { data: list } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
        userId = list?.users?.find((u) => u.email === email)?.id ?? null;
      }

      if (userId && teamMember) {
        await supabase.auth.admin.updateUserById(userId, {
          // app_metadata: só o servidor grava; é o que o banco aceita para reconhecer a equipe.
          app_metadata: { team_member_id: teamMember.id },
          user_metadata: {
            nome: lead?.nome ?? teamMember.nome_completo, phone,
            ...(lead ? { lead_id: lead.id } : {}),
            team_member_id: teamMember.id, tipo: "equipe",
          },
        });
      }

      const { data: linkData, error: eLink } = await supabase.auth.admin.generateLink({ type: "magiclink", email });
      if (eLink) throw eLink;
      const hashed = linkData?.properties?.hashed_token;
      if (!hashed) throw new Error("Falha ao gerar sessão.");

      const nowIso = new Date().toISOString();
      if (lead) {
      // 1 registro por cliente: atualiza o existente em vez de duplicar a cada login
      const { data: existing } = await supabase
        .from("client_access_invites")
        .select("id, first_login_at")
        .eq("lead_id", lead.id)
        .order("created_at", { ascending: false })
        .limit(1);
      if (existing?.[0]?.id) {
        await supabase
          .from("client_access_invites")
          .update({
            nome: lead.nome,
            destino: phone,
            canal: "direto",
            status: "confirmado",
            confirmed_at: nowIso,
            first_login_at: existing[0].first_login_at ?? nowIso,
            last_seen_at: nowIso,
            user_id: userId,
          })
          .eq("id", existing[0].id);
      } else {
        await supabase.from("client_access_invites").insert({
          lead_id: lead.id,
          nome: lead.nome,
          destino: phone,
          canal: "direto",
          token: newToken(),
          status: "confirmado",
          confirmed_at: nowIso,
          first_login_at: nowIso,
          last_seen_at: nowIso,
          user_id: userId,
        });
      }

      // Timeline do lead: login do cliente no portal
      try {
        await supabase.from("lead_activity_log").insert({
          lead_id: lead.id,
          event_type: "client_portal_login",
          event_timestamp: nowIso,
          source_channel: "portal_cliente",
          entity_type: "client_access",
          entity_name: lead.nome ?? phone,
          event_data: {
            label: `Login do cliente no portal (celular ${maskPhone(phone)})`,
            phone,
            canal: "direto",
            user_id: userId,
          },
          dedupe_hash: `client_portal_login:${phone}:${nowIso.slice(0, 16)}`,
        });
      } catch { /* noop */ }
      }

      return json({
        ok: true,
        email,
        token_hash: hashed,
        nome: lead?.nome ?? teamMember?.nome_completo,
        team_member: !!teamMember,
        phone_masked: maskPhone(phone),
      });
    }

    // ---------- 2. Ler token ----------
    if (action === "lookup" || action === "confirm") {
      const token = String(body?.token || "").trim();
      if (!token) return json({ ok: false, error: "Token ausente." }, 400);

      const { data: invite } = await supabase
        .from("client_access_invites")
        .select("id, nome, destino, sent_at, confirmed_at, user_id, lead_id")
        .eq("token", token)
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!invite) return json({ ok: false, error: "Link inválido." }, 404);

      const ageMin = (Date.now() - new Date(invite.sent_at as string).getTime()) / 60000;
      if (!invite.confirmed_at && ageMin > TOKEN_TTL_MIN) {
        return json({ ok: false, error: "Link expirado. Solicite um novo acesso." }, 410);
      }

      if (action === "lookup") {
        return json({ ok: true, nome: invite.nome, phone_masked: maskPhone(String(invite.destino)) });
      }

      // ---------- 3. Confirmar celular -> sessão ----------
      const phone = normalizePhone(String(invite.destino));
      const email = technicalEmail(phone);

      let userId = invite.user_id as string | null;
      if (!userId) {
        const { data: created, error: eCreate } = await supabase.auth.admin.createUser({
          email,
          phone_confirm: false,
          email_confirm: true,
          user_metadata: { nome: invite.nome, phone, lead_id: invite.lead_id, tipo: "cliente" },
        });
        if (eCreate && !/already/i.test(eCreate.message)) throw eCreate;
        userId = created?.user?.id ?? null;
        if (!userId) {
          const { data: list } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
          userId = list?.users?.find((u) => u.email === email)?.id ?? null;
        }
      }

      const { data: linkData, error: eLink } = await supabase.auth.admin.generateLink({ type: "magiclink", email });
      if (eLink) throw eLink;
      const hashed = linkData?.properties?.hashed_token;
      if (!hashed) throw new Error("Falha ao gerar sessão.");

      await supabase.from("client_access_invites").update({
        confirmed_at: invite.confirmed_at ?? new Date().toISOString(),
        first_login_at: new Date().toISOString(),
        last_seen_at: new Date().toISOString(),
        user_id: userId,
        status: "confirmado",
      }).eq("id", invite.id);

      return json({ ok: true, email, token_hash: hashed });
    }

    return json({ ok: false, error: "Ação inválida." }, 400);
  } catch (e) {
    await log("error", "unhandled", { message: String((e as Error)?.message ?? e) });
    return json({ ok: false, error: String((e as Error)?.message ?? e) }, 500);
  }
});
