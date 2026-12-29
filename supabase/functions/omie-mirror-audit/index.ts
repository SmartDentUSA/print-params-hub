// Conferência SOMENTE LEITURA: lista os clientes do ERP (Omie) e cruza com os leads.
// Nunca grava no ERP nem no banco; devolve apenas totais.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { requireAdminOrService } from "../_shared/require-admin.ts";
import { audit, digits, type ErpClient, type Lead } from "./logic.ts";

const PIPELINES = [83896, 72938]; // CS Onboarding e Estagnados
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function erpClients(): Promise<{ list: ErpClient[]; total: number }> {
  const list: ErpClient[] = [];
  let page = 1, pages = 1, total = 0;
  do {
    const res = await fetch("https://app.omie.com.br/api/v1/geral/clientes/", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        call: "ListarClientesResumido", // chamada de leitura
        app_key: Deno.env.get("OMIE_APP_KEY"), app_secret: Deno.env.get("OMIE_APP_SECRET"),
        param: [{ pagina: page, registros_por_pagina: 500 }],
      }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`ERP [${res.status}]: ${text.slice(0, 300)}`);
    const data = JSON.parse(text);
    pages = Number(data.total_de_paginas ?? 1);
    total = Number(data.total_de_registros ?? 0);
    for (const c of data.clientes_cadastro_resumido ?? []) list.push({ code: Number(c.codigo_cliente), doc: digits(c.cnpj_cpf) });
    page++;
    if (page <= pages) await sleep(300);
  } while (page <= pages);
  return { list, total };
}

// deno-lint-ignore no-explicit-any
async function allRows(build: (from: number, to: number) => any): Promise<any[]> {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) return out;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  // Entra o administrador, a chave de serviço ou um bilhete de uso único (válido por 3 minutos).
  const tick = String((await req.json().catch(() => ({})))?.tick ?? "");
  const ticket = /^[0-9a-f-]{36}$/i.test(tick)
    && (await db.rpc("fn_piperun_mirror_backfill_use_tick", { p_id: tick })).data === true;
  if (!ticket) {
    const denied = await requireAdminOrService(req, corsHeaders);
    if (denied) return denied;
  }
  try {
    const [erp, leadRows, dealRows, nfRows] = await Promise.all([
      erpClients(),
      allRows((a, b) => db.from("lia_attendances").select("id, omie_codigo_cliente, empresa_cnpj, pessoa_cpf")
        .is("merged_into", null).order("id").range(a, b)
        .or("omie_codigo_cliente.not.is.null,empresa_cnpj.not.is.null,pessoa_cpf.not.is.null")),
      allRows((a, b) => db.from("deals").select("lead_id").in("pipeline_id", PIPELINES).not("is_deleted", "is", true)
        .not("lead_id", "is", null).order("id").range(a, b)),
      allRows((a, b) => db.from("omie_notas_fiscais").select("cliente_cpf_cnpj").order("id").range(a, b)),
    ]);
    const scoped = new Set(dealRows.map((d) => d.lead_id));
    const leads: Lead[] = leadRows.map((l) => ({
      id: l.id, code: l.omie_codigo_cliente == null ? null : Number(l.omie_codigo_cliente),
      docs: [digits(l.empresa_cnpj), digits(l.pessoa_cpf)].filter(Boolean), scoped: scoped.has(l.id),
    }));
    const known = new Set(leads.map((l) => l.id));
    return json({
      lista_erp_completa: erp.list.length === erp.total, total_informado_pelo_erp: erp.total,
      leads_do_funil_sem_documento_nem_codigo: [...scoped].filter((id) => !known.has(id)).length,
      ...audit(erp.list, leads, new Set(nfRows.map((n) => digits(n.cliente_cpf_cnpj)).filter(Boolean))),
    });
  } catch (e) {
    console.error("omie-mirror-audit", e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
