import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { z } from "https://esm.sh/zod@3.23.8";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// The caller must already know the identifiers (they typed them on the public
// enrollment form). We only echo back non-sensitive profile fields and MASKED
// identifiers so the visitor can confirm "these data are correct?".
const BodySchema = z.object({
  email: z.string().trim().email().max(255),
  telefone: z.string().trim().min(10).max(20),
});

// Pipelines de Customer Success: quem está aqui já é cliente ativo.
const CS_PIPELINES = ["CS Onboarding", "Ganhos Aleatórios (CS)"];

function normalizePhone(raw: string): string {
  const digits = (raw || "").replace(/\D/g, "");
  if ((digits.length === 13 || digits.length === 12) && digits.startsWith("55")) {
    return digits.slice(2);
  }
  return digits;
}

function maskEmail(v?: string | null): string | null {
  if (!v) return null;
  const [user, domain] = v.split("@");
  if (!domain) return null;
  const head = user.slice(0, 2);
  return `${head}${"*".repeat(Math.max(user.length - 2, 1))}@${domain}`;
}

function maskPhone(v?: string | null): string | null {
  const d = normalizePhone(v || "");
  if (d.length < 8) return null;
  return `(${d.slice(0, 2)}) ****-${d.slice(-4)}`;
}


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const parsed = BodySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return new Response(JSON.stringify({ error: parsed.error.flatten().fieldErrors }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const email = parsed.data.email.toLowerCase().trim();
    const phone = normalizePhone(parsed.data.telefone);

    // `telefone_normalized` é gravado em formatos diferentes (`+5511...` na
    // maioria dos registros, dígitos puros em alguns). Casamos por sufixo.
    const { data: leads, error: eLeads } = await supabase
      .from("lia_attendances")
      .select(
        "id, nome, email, telefone_raw, telefone_normalized, area_atuacao, especialidade, cidade, empresa_nome, piperun_id, omie_codigo_cliente, real_status",
      )
      .or(
        `email.eq.${email},telefone_normalized.like.*${phone},telefone_raw.like.*${phone}`,
      )
      .is("merged_into", null)
      .order("updated_at", { ascending: false })
      .limit(1);
    if (eLeads) console.error("[public-lead-lookup] lead query", eLeads);



    const lead = leads?.[0];
    if (!lead) {
      return new Response(JSON.stringify({ found: false, is_client: false }), {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Cliente = tem proposta GANHA no CRM ou negócio em pipeline de CS.
    // Ter `piperun_id` apenas significa que o lead existe no CRM — não é cliente.
    let clientReason: "proposta_ganha" | "funil_cs" | "erp_omie" | null = null;

    const { data: wonDeals } = await supabase
      .from("deals")
      .select("id, status, pipeline_name")
      .eq("lead_id", lead.id)
      .eq("status", "ganha")
      .limit(1);
    if ((wonDeals?.length ?? 0) > 0) clientReason = "proposta_ganha";

    if (!clientReason) {
      const { data: csDeals } = await supabase
        .from("deals")
        .select("id, pipeline_name")
        .eq("lead_id", lead.id)
        .in("pipeline_name", CS_PIPELINES)
        .limit(1);
      if ((csDeals?.length ?? 0) > 0) clientReason = "funil_cs";
    }

    if (!clientReason && lead.omie_codigo_cliente) clientReason = "erp_omie";

    const isClient = clientReason !== null;

    // Dados pessoais só voltam para quem informou o e-mail E o celular do mesmo cadastro;
    // acertar apenas um dos dois não revela nome, cidade, empresa nem contatos de ninguém.
    const tail = (v?: string | null) => normalizePhone(v || "").slice(-8);
    const emailOk = String(lead.email ?? "").toLowerCase().trim() === email;
    const phoneOk = tail(phone).length === 8 && [lead.telefone_normalized, lead.telefone_raw].some((p) => tail(p) === tail(phone));
    const proven = emailOk && phoneOk;

    return new Response(
      JSON.stringify({
        // `found` reflete cadastro de CLIENTE confirmado: é o que libera o
        // fluxo de confirmação de dados + NPS.
        found: isClient,
        lead_exists: true,
        is_client: isClient,
        client_reason: clientReason,
        nome: proven ? lead.nome ?? null : null,
        area_atuacao: proven ? lead.area_atuacao ?? null : null,
        especialidade: proven ? lead.especialidade ?? null : null,
        cidade: proven ? lead.cidade ?? null : null,
        empresa: proven ? lead.empresa_nome ?? null : null,
        email_masked: proven ? maskEmail(lead.email) : null,
        telefone_masked: proven ? maskPhone(lead.telefone_normalized || lead.telefone_raw) : null,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err: any) {
    console.error("[public-lead-lookup]", err);
    return new Response(JSON.stringify({ error: "internal_error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
