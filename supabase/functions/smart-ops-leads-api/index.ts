import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireStaffOrService } from "../_shared/require-staff.ts";
import {
  loadCatalogResolver,
  buildCatalogIndex,
  normName,
} from "../_shared/catalog-sku-resolver.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

Deno.serve(async (req) => {
  { const __denied = await requireStaffOrService(req); if (__denied) return __denied; }
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
      return new Response(JSON.stringify({ error: "Missing Supabase credentials" }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
    const url = new URL(req.url);
    const action = url.searchParams.get("action");

    if (action === "detail") {
      return await handleDetail(supabase, url);
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    console.error("[leads-api] Error:", err);
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});

async function handleDetail(supabase: ReturnType<typeof createClient>, url: URL) {
  const id = url.searchParams.get("id");
  if (!id) {
    return new Response(JSON.stringify({ error: "id is required" }), {
      status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // 1. Lead
  const { data: lead, error: leadErr } = await supabase
    .from("lia_attendances")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (leadErr) {
    console.error("[leads-api] lead fetch error:", leadErr);
    return new Response(JSON.stringify({ error: leadErr.message }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  if (!lead) {
    return new Response(JSON.stringify({ error: "Lead não encontrado" }), {
      status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // 2. Person (if pessoa_piperun_id exists)
  let person = null;
  if (lead.pessoa_piperun_id) {
    const { data } = await supabase
      .from("people")
      .select("*")
      .eq("piperun_person_id", lead.pessoa_piperun_id)
      .maybeSingle();
    person = data;
  }

  // 3. Company
  let company = null;
  if (lead.empresa_piperun_id) {
    const { data } = await supabase
      .from("companies")
      .select("*")
      .eq("piperun_company_id", lead.empresa_piperun_id)
      .maybeSingle();
    company = data;
  }

  // 4. Deals history
  const { data: deals } = await supabase
    .from("deals")
    .select("*")
    .eq("lead_id", id)
    .order("piperun_created_at", { ascending: false })
    .limit(50);

  // ─── Merge JSONB history + table deals, pick richest source ───
  const jsonbDeals = (Array.isArray(lead.piperun_deals_history) ? lead.piperun_deals_history : []) as any[];
  const tableDeals = (deals || []).map((d: any) => ({
    deal_id: d.piperun_deal_id || d.id,
    pipeline_name: d.pipeline_name,
    stage_name: d.stage_name,
    status: d.status === "won" ? "ganha" : d.status === "lost" ? "perdida" : d.status,
    value: d.value,
    owner_name: d.owner_name,
    created_at: d.piperun_created_at || d.created_at,
    closed_at: d.closed_at,
    proposals: d.proposals || [],
  }));

  // Use whichever source has more deals (JSONB history is typically more complete)
  const allDealsList = jsonbDeals.length >= tableDeals.length ? jsonbDeals : tableDeals;
  lead.piperun_deals_history = allDealsList;

  // ALWAYS recalculate LTV & total_deals from deal history (never trust stale columns)
  const WON_STATUSES = ["ganha", "won", "Ganha"];
  const wonDeals = allDealsList.filter((d: any) => WON_STATUSES.includes(d.status || ""));
  lead.ltv_total = wonDeals.reduce((sum: number, d: any) => sum + (Number(d.value) || 0), 0);
  lead.total_deals = wonDeals.length;
  lead.total_deals_all = allDealsList.length;

  // Persist counters so the leads list (which reads columns directly) stays in sync.
  try {
    await supabase
      .from("lia_attendances")
      .update({
        total_deals: lead.total_deals,
        total_deals_all: lead.total_deals_all,
        ltv_total: lead.ltv_total,
      })
      .eq("id", id);
  } catch (e) {
    console.warn("[leads-api] persist counters failed:", e);
  }

  // 5. Opportunities
  const { data: opportunities } = await supabase
    .from("lead_opportunities")
    .select("opportunity_type, product_name, recommended_action, recommended_message, competitor_product, priority, score, value_est_brl")
    .eq("lead_id", id)
    .eq("status", "aberta")
    .order("score", { ascending: false })
    .limit(20);

  // 6. Support tickets
  const { data: tickets } = await supabase
    .from("technical_tickets")
    .select("id, ticket_full_id, equipment, client_summary, ai_summary, status, created_at, resolved_at")
    .eq("lead_id", id)
    .order("created_at", { ascending: false })
    .limit(20);

  // 6b. Activity log (e-commerce, forms, SDR, etc.)
  // Registros técnicos (enriquecimento, reprocessamento, fotos do negócio, respostas soltas) chegam em lotes
  // e empurravam para fora dos 100 mais recentes os toques reais (CRM, reuniões, WhatsApp, formulários).
  // A segunda leitura garante esses toques na linha do tempo, sem mudar o que já era devolvido.
  const ACTIVITY_COLS = "id, event_type, entity_type, entity_id, entity_name, event_data, source_channel, value_numeric, event_timestamp, created_at";
  const [recentRes, touchRes] = await Promise.all([
    supabase.from("lead_activity_log").select(ACTIVITY_COLS).eq("lead_id", id)
      .order("event_timestamp", { ascending: false }).limit(100),
    supabase.from("lead_activity_log").select(ACTIVITY_COLS).eq("lead_id", id)
      .not("event_type", "in", "(field_enriched,lead_ingested,crm_deal_snapshot,form_response)")
      .order("event_timestamp", { ascending: false }).limit(200),
  ]);
  const activityById = new Map<string, any>();
  for (const row of [...(recentRes.data || []), ...(touchRes.data || [])] as any[]) {
    if (activityById.has(row.id)) continue;
    // Transcrição integral da reunião fica só no relatório do negócio; aqui vai o resumo.
    if (String(row.event_type || "").startsWith("reuniao_") && row.event_data && typeof row.event_data === "object") {
      const { notes_text: _n, transcript: _t, transcript_text: _tt, ...rest } = row.event_data;
      row.event_data = rest;
    }
    activityById.set(row.id, row);
  }
  const activityLog = [...activityById.values()].sort((a, b) =>
    new Date(b.event_timestamp || b.created_at).getTime() - new Date(a.event_timestamp || a.created_at).getTime());

  // 6c. Respostas de formulário (campos dinâmicos do sistema)
  const { data: formFieldRows } = await supabase
    .from("smartops_form_field_responses")
    .select("id, form_id, field_label, value, created_at")
    .eq("lead_id", id)
    .order("created_at", { ascending: false })
    .limit(300);

  const formIds = [...new Set(((formFieldRows || []) as any[]).map((r) => r.form_id).filter(Boolean))];
  let formNameById: Record<string, string> = {};
  if (formIds.length > 0) {
    const { data: formsRows } = await supabase
      .from("smartops_forms")
      .select("id, name")
      .in("id", formIds);
    for (const f of ((formsRows || []) as any[])) formNameById[f.id] = f.name;
  }

  // Agrupa respostas por (form_id + minuto de envio) = uma submissão
  const submissionMap = new Map<string, any>();
  for (const r of ((formFieldRows || []) as any[])) {
    const ts = r.created_at ? new Date(r.created_at) : null;
    const bucket = ts ? new Date(Math.floor(ts.getTime() / 60000) * 60000).toISOString() : "unknown";
    const key = `${r.form_id || "?"}|${bucket}`;
    if (!submissionMap.has(key)) {
      submissionMap.set(key, {
        form_id: r.form_id,
        form_name: formNameById[r.form_id] || null,
        submitted_at: r.created_at,
        fields: [] as { label: string; value: string }[],
      });
    }
    const entry = submissionMap.get(key);
    if (r.field_label && r.value != null && String(r.value).trim() !== "") {
      entry.fields.push({ label: String(r.field_label), value: String(r.value) });
    }
  }
  const form_submissions = [...submissionMap.values()].filter((s) => s.fields.length > 0);

  // Enrich tickets with message counts
  const enrichedTickets = await Promise.all((tickets || []).map(async (t: any) => {
    const { count } = await supabase
      .from("technical_ticket_messages")
      .select("*", { count: "exact", head: true })
      .eq("ticket_id", t.id);

    const { data: lastMsg } = await supabase
      .from("technical_ticket_messages")
      .select("sender, message, created_at")
      .eq("ticket_id", t.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const openHours = t.status !== "resolved" && t.created_at
      ? Math.round((Date.now() - new Date(t.created_at).getTime()) / 3600000)
      : null;
    const resolutionHours = t.resolved_at && t.created_at
      ? Math.round((new Date(t.resolved_at).getTime() - new Date(t.created_at).getTime()) / 3600000)
      : null;

    return {
      ...t,
      n_messages: count || 0,
      last_message: lastMsg || null,
      messages_preview: lastMsg ? [lastMsg] : [],
      open_hours: openHours,
      resolution_hours: resolutionHours,
    };
  }));

  // Support summary
  const supportSummary = enrichedTickets.length > 0 ? {
    total: enrichedTickets.length,
    open: enrichedTickets.filter((t: any) => t.status !== "resolved").length,
    resolved: enrichedTickets.filter((t: any) => t.status === "resolved").length,
    avg_resolution_hours: (() => {
      const resolved = enrichedTickets.filter((t: any) => t.resolution_hours != null);
      if (resolved.length === 0) return null;
      return Math.round(resolved.reduce((s: number, t: any) => s + t.resolution_hours, 0) / resolved.length);
    })(),
  } : null;

  // 7a. Load product_taxonomy for JSONB portfolio matching
  const { data: taxonomyRows } = await supabase
    .from("product_taxonomy")
    .select("workflow_stage, subcategory, match_patterns");

  // Build pattern lookup: lowercase pattern → { stage, subcategory }
  const taxonomyMap: Map<string, { stage: string; subcategory: string }> = new Map();
  for (const row of (taxonomyRows || []) as any[]) {
    const patterns: string[] = Array.isArray(row.match_patterns) ? row.match_patterns : [];
    for (const p of patterns) {
      taxonomyMap.set(String(p).toLowerCase(), { stage: row.workflow_stage, subcategory: row.subcategory });
    }
  }

  // 7b. Portfolio from individual lead columns (workflow_portfolio JSONB is mostly null)
  // Prefer authoritative portfolio built from workflow_cell_mappings (223 curated rules).
  // Fallback to legacy heuristic when RPC returns nothing.
  let portfolio: any = null;
  try {
    const { data: portfolioFromMappings } = await supabase
      .rpc("compute_lead_portfolio_from_mappings", { p_lead_id: lead.id });
    if (portfolioFromMappings && typeof portfolioFromMappings === "object") {
      const normalized = normalizePortfolioCellKeys(portfolioFromMappings);
      const stageKeys = Object.keys(normalized).filter((k) => k !== "summary");
      const hasAny = stageKeys.some((k) => {
        const stg = normalized[k];
        return stg && typeof stg === "object" && Object.keys(stg).length > 0;
      });
      if (hasAny) {
        // Fill empty subcategories with vazio placeholders so the UI renders the full grid
        portfolio = fillEmptyCells(normalized);
      }
    }
  } catch (e) {
    console.warn("[leads-api] compute_lead_portfolio_from_mappings failed:", e);
  }
  if (!portfolio) portfolio = transformPortfolioFromLead(lead, taxonomyMap);
  const portfolio_embed_url = null;

  // 8. NPS pós-treinamento
  const { data: npsRows } = await supabase
    .from("smartops_nps_responses")
    .select("id, course_id, enrollment_id, score_satisfacao, score_treinamentos, score_recomendacao, comment, created_at")
    .eq("lead_id", id)
    .order("created_at", { ascending: false })
    .limit(20);
  const nps = buildNpsSummary((npsRows || []) as any[]);

  // 9. Índice canônico de catálogo (SKU oficial + nomenclatura)
  let catalog_index: Record<string, unknown> = {};
  try {
    const names = collectProductNames(lead, activityLog || []);
    if (names.size > 0) {
      const resolver = await loadCatalogResolver(supabase);
      catalog_index = buildCatalogIndex(resolver, names);
    }
  } catch (e) {
    console.warn("[leads-api] catalog index failed:", e);
  }

  const response = {
    lead,
    person,
    company,
    opportunities: opportunities || [],
    portfolio,
    portfolio_embed_url,
    support_tickets: enrichedTickets,
    support_summary: supportSummary,
    activity_log: activityLog || [],
    form_submissions,
    nps,
    catalog_index,
  };

  return new Response(JSON.stringify(response), {
    status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// ─── NPS summary ───
function buildNpsSummary(rows: any[]) {
  if (!rows || rows.length === 0) {
    return { count: 0, last: null, avg_satisfacao: null, avg_treinamentos: null, avg_recomendacao: null, nps_0_10: null, classificacao: null, responses: [] };
  }
  const avg = (k: string) =>
    Math.round((rows.reduce((s, r) => s + (Number(r[k]) || 0), 0) / rows.length) * 10) / 10;
  const last = rows[0];
  const nps010 = Math.round((Number(last.score_recomendacao) || 0) * 2 * 10) / 10;
  const classificacao = nps010 >= 9 ? "promotor" : nps010 >= 7 ? "neutro" : "detrator";
  return {
    count: rows.length,
    last,
    avg_satisfacao: avg("score_satisfacao"),
    avg_treinamentos: avg("score_treinamentos"),
    avg_recomendacao: avg("score_recomendacao"),
    nps_0_10: nps010,
    classificacao,
    responses: rows,
  };
}

// ─── Coleta de todos os nomes de produto que o card exibe ───
function collectProductNames(lead: any, activityLog: any[]): Set<string> {
  const names = new Set<string>();
  const push = (v: unknown) => {
    const s = String(v ?? "").trim();
    if (s && s.length <= 120 && !s.includes("<") && normName(s)) names.add(s);
  };

  const deals = Array.isArray(lead.piperun_deals_history) ? lead.piperun_deals_history : [];
  for (const d of deals) {
    const proposals = Array.isArray(d?.proposals) ? d.proposals : [];
    for (const p of proposals) {
      const items = Array.isArray(p?.items) ? p.items : [];
      for (const it of items) push(it?.product_name || it?.nome || it?.name);
    }
  }
  for (const p of (Array.isArray(lead.proposals_data) ? lead.proposals_data : [])) {
    for (const it of (Array.isArray(p?.items) ? p.items : [])) push(it?.product_name || it?.nome || it?.name);
  }
  for (const it of (Array.isArray(lead.itens_proposta_parsed) ? lead.itens_proposta_parsed : [])) {
    push(it?.name || it?.item);
  }
  for (const o of (Array.isArray(lead.lojaintegrada_pedidos_historico) ? lead.lojaintegrada_pedidos_historico : [])) {
    for (const it of (Array.isArray(o?.itens) ? o.itens : [])) push(it?.nome || it?.name);
  }
  for (const ev of activityLog) {
    push(ev?.entity_name);
    const items = ev?.event_data?.itens;
    if (Array.isArray(items)) for (const it of items) push(it?.nome || it?.name);
  }
  return names;
}

// ─── Subcategory mapping per stage ───
const STAGE_SUBCATEGORIES: Record<string, string[]> = {
  etapa_1_scanner:       ['scanner_intraoral', 'scanner_bancada', 'notebook', 'acessorios', 'pecas_partes'],
  etapa_2_cad:           ['software', 'creditos_ia', 'servico'],
  etapa_3_impressao:     ['resina', 'software_imp', 'impressora', 'acessorios', 'pecas_partes'],
  etapa_4_pos_impressao: ['equipamentos', 'limpeza_acabamento'],
  etapa_5_finalizacao:   ['caracterizacao', 'instalacao', 'dentistica_orto'],
  etapa_6_cursos:        ['presencial', 'online'],
  etapa_7_fresagem:      ['equipamentos', 'software', 'insumos', 'servico', 'acessorios', 'pecas_partes'],
};

// Cell-key aliases between workflow_cell_mappings (DB) and UI (WorkflowPortfolio.tsx)
const CELL_KEY_ALIASES: Record<string, string> = {
  credito_ia: 'creditos_ia',
  software_impressao: 'software_imp',
};

function normalizePortfolioCellKeys(raw: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [stageKey, stageVal] of Object.entries(raw)) {
    if (stageKey === 'summary') { out.summary = stageVal; continue; }
    if (!stageVal || typeof stageVal !== 'object') { out[stageKey] = stageVal; continue; }
    const normStage: Record<string, any> = {};
    for (const [cellKey, cellVal] of Object.entries(stageVal as Record<string, any>)) {
      const aliased = CELL_KEY_ALIASES[cellKey] || cellKey;
      normStage[aliased] = cellVal;
    }
    out[stageKey] = normStage;
  }
  return out;
}

function fillEmptyCells(portfolio: Record<string, any>): Record<string, any> {
  for (const [stageKey, subcats] of Object.entries(STAGE_SUBCATEGORIES)) {
    if (!portfolio[stageKey] || typeof portfolio[stageKey] !== 'object') portfolio[stageKey] = {};
    for (const sub of subcats) {
      if (!portfolio[stageKey][sub]) {
        portfolio[stageKey][sub] = { label: '—', layer: 'vazio' };
      }
    }
  }
  if (!portfolio.summary) portfolio.summary = { n_ativo: 0, n_conc: 0, n_sdr: 0, n_mapeamento: 0 };
  return portfolio;
}

// ─── Layer priority: higher number wins ───
// ativo (4) > conc (3) > sdr (2) > mapeamento (1) > vazio (0)
const LAYER_PRIORITY: Record<string, number> = {
  ativo: 4, conc: 3, sdr: 2, mapeamento: 1, vazio: 0,
};

// Maps lead columns to portfolio stages & layers.
//
// RULE (per business requirement):
//   ativo     = lead bought from SmartDent → ONLY from hits_* > 0 (won PipeRun deals)
//   conc      = lead has equipment but purchase source unverified (equip_* fields)
//   sdr       = lead expressed interest (sdr_* fields)
//
// hits_* are integer counters populated from deal_items of won deals.
// equip_* are string fields populated via NLP/import — indicate possession, NOT purchase source.
// label_col: when the column is a numeric hits_* field, use this companion field as the display label.
const LEAD_COLUMN_MAP: { stage: string; subcat: string; layer: string; col: string; label_col?: string }[] = [
  // ── E1 Scanner ───────────────────────────────────────────────────────────────
  { stage: 'etapa_1_scanner', subcat: 'scanner_intraoral', layer: 'ativo', col: 'hits_scanner',   label_col: 'equip_scanner' },
  { stage: 'etapa_1_scanner', subcat: 'scanner_intraoral', layer: 'conc',  col: 'equip_scanner' },
  { stage: 'etapa_1_scanner', subcat: 'scanner_intraoral', layer: 'sdr',   col: 'sdr_scanner_interesse' },
  // ── E2 CAD ───────────────────────────────────────────────────────────────────
  { stage: 'etapa_2_cad', subcat: 'software', layer: 'ativo', col: 'hits_cad',   label_col: 'equip_cad' },
  { stage: 'etapa_2_cad', subcat: 'software', layer: 'conc',  col: 'equip_cad' },
  { stage: 'etapa_2_cad', subcat: 'software', layer: 'conc',  col: 'software_cad' },
  { stage: 'etapa_2_cad', subcat: 'software', layer: 'sdr',   col: 'sdr_cad_interesse' },
  // ── E3 Impressão ─────────────────────────────────────────────────────────────
  { stage: 'etapa_3_impressao', subcat: 'impressora', layer: 'ativo', col: 'hits_impressao3d', label_col: 'equip_impressora' },
  { stage: 'etapa_3_impressao', subcat: 'impressora', layer: 'conc',  col: 'equip_impressora' },
  { stage: 'etapa_3_impressao', subcat: 'impressora', layer: 'sdr',   col: 'sdr_impressora_interesse' },
  { stage: 'etapa_3_impressao', subcat: 'resina',     layer: 'conc',  col: 'resina_interesse' },
  // ── E4 Pós-Impressão ─────────────────────────────────────────────────────────
  { stage: 'etapa_4_pos_impressao', subcat: 'equipamentos', layer: 'ativo', col: 'hits_pos_impressao', label_col: 'equip_pos_impressao' },
  { stage: 'etapa_4_pos_impressao', subcat: 'equipamentos', layer: 'conc',  col: 'equip_pos_impressao' },
  { stage: 'etapa_4_pos_impressao', subcat: 'equipamentos', layer: 'sdr',   col: 'sdr_pos_impressao_interesse' },
  // ── E5 Finalização ───────────────────────────────────────────────────────────
  { stage: 'etapa_5_finalizacao', subcat: 'caracterizacao',  layer: 'ativo', col: 'hits_finalizacao' },
  { stage: 'etapa_5_finalizacao', subcat: 'caracterizacao',  layer: 'sdr',   col: 'sdr_caracterizacao_interesse' },
  { stage: 'etapa_5_finalizacao', subcat: 'dentistica_orto', layer: 'sdr',   col: 'sdr_dentistica_interesse' },
  // ── E6 Cursos ────────────────────────────────────────────────────────────────
  { stage: 'etapa_6_cursos', subcat: 'presencial', layer: 'ativo', col: 'hits_insumos_cursos' },
  { stage: 'etapa_6_cursos', subcat: 'presencial', layer: 'conc',  col: 'cs_treinamento' },
  { stage: 'etapa_6_cursos', subcat: 'presencial', layer: 'sdr',   col: 'sdr_cursos_interesse' },
  // ── E7 Fresagem ──────────────────────────────────────────────────────────────
  { stage: 'etapa_7_fresagem', subcat: 'equipamentos', layer: 'ativo', col: 'hits_fresagem',  label_col: 'equip_fresadora' },
  { stage: 'etapa_7_fresagem', subcat: 'equipamentos', layer: 'conc',  col: 'equip_fresadora' },
  { stage: 'etapa_7_fresagem', subcat: 'equipamentos', layer: 'sdr',   col: 'sdr_fresagem_interesse' },
  { stage: 'etapa_7_fresagem', subcat: 'insumos',      layer: 'ativo', col: 'hits_e7_insumos' },
];

function transformPortfolioFromLead(lead: any, taxonomyMap?: Map<string, { stage: string; subcategory: string }>): any {
  const result: Record<string, any> = {};

  // ── Base: legacy JSONB or individual columns ──
  if (lead.workflow_portfolio && typeof lead.workflow_portfolio === 'object' && Object.keys(lead.workflow_portfolio).length > 1) {
    const fromJsonb = transformPortfolioFromJsonb(lead.workflow_portfolio, taxonomyMap);
    Object.assign(result, fromJsonb);
  } else {
    // Build from individual columns (unchanged logic)
    for (const [stageKey, subcats] of Object.entries(STAGE_SUBCATEGORIES)) {
      const stageResult: Record<string, any> = {};

      for (const mapping of LEAD_COLUMN_MAP.filter(m => m.stage === stageKey)) {
        const val = lead[mapping.col];
        const isValid = val !== null && val !== undefined && val !== '' && val !== 'nao' && val !== 'nao_tem'
          && (typeof val === 'number' ? val > 0 : typeof val === 'string' ? val.trim() !== '' : false);
        if (isValid) {
          const layerLabel = mapping.layer as string;
          const newPrio = LAYER_PRIORITY[layerLabel] ?? 0;
          const existingPrio = LAYER_PRIORITY[stageResult[mapping.subcat]?.layer ?? 'vazio'] ?? 0;
          if (newPrio > existingPrio) {
            const displayLabel = mapping.label_col
              ? String(lead[mapping.label_col] || 'SmartDent')
              : String(val);
            stageResult[mapping.subcat] = { label: displayLabel, layer: layerLabel, hits: typeof val === 'number' ? val : 1 };
          }
        }
      }

      for (const field of subcats) {
        if (!stageResult[field]) {
          stageResult[field] = { label: '—', layer: 'vazio' };
        }
      }

      result[stageKey] = stageResult;
    }
  }

  // ── Merge portfolio_json — cells from new format have priority over legacy ──
  const pJson = lead.portfolio_json;
  if (pJson && typeof pJson === 'object' && Object.keys(pJson).length > 0) {
    const LAYER_PRIO = ['ativo', 'conc', 'sdr', 'mapeamento'];
    for (const [stageKey, stageData] of Object.entries(pJson as Record<string, any>)) {
      if (!stageData || typeof stageData !== 'object') continue;
      if (!result[stageKey] || typeof result[stageKey] !== 'object') result[stageKey] = {};
      for (const [subcat, subcatData] of Object.entries(stageData as Record<string, any>)) {
        if (!subcatData || typeof subcatData !== 'object') continue;
        for (const layer of LAYER_PRIO) {
          const layerData = (subcatData as Record<string, any>)[layer];
          if (layerData && typeof layerData === 'object') {
            const valor = String(layerData.valor || layerData.status || '').trim();
            if (valor && valor !== 'nao' && valor !== 'nao_tem') {
              result[stageKey][subcat] = { label: valor, layer, hits: 1 };
              break;
            }
          }
        }
      }
    }
  }

  // ── Recount all cells after merge (handles overrides correctly) ──
  let rAtivo = 0, rConc = 0, rSdr = 0, rMap = 0;
  for (const [stageKey, subcats] of Object.entries(STAGE_SUBCATEGORIES)) {
    const stageResult = result[stageKey];
    if (!stageResult) continue;
    for (const subcat of subcats) {
      const cell = stageResult[subcat];
      if (cell?.layer && cell.layer !== 'vazio') {
        if (cell.layer === 'ativo') rAtivo++;
        else if (cell.layer === 'conc') rConc++;
        else if (cell.layer === 'sdr') rSdr++;
        else if (cell.layer === 'mapeamento') rMap++;
      }
    }
  }

  result.summary = { n_ativo: rAtivo, n_conc: rConc, n_sdr: rSdr, n_mapeamento: rMap };
  return result;
}

// Fallback: use the old JSONB-based approach when workflow_portfolio is populated
function transformPortfolioFromJsonb(raw: any, taxonomyMap?: Map<string, { stage: string; subcategory: string }>): any {
  const result: Record<string, any> = {};
  let nAtivo = 0, nConc = 0, nSdr = 0;

  // Match an item string against taxonomy patterns; return the subcategory for the given stage or fallback
  function matchSubcat(item: string, stageKey: string, subcats: string[]): string {
    if (taxonomyMap && taxonomyMap.size > 0) {
      const lower = item.toLowerCase();
      for (const [pattern, entry] of taxonomyMap) {
        if (entry.stage === stageKey && lower.includes(pattern)) {
          // Only use if the matched subcategory is valid for this stage
          if (subcats.includes(entry.subcategory)) return entry.subcategory;
        }
      }
    }
    return subcats[0] || 'default';
  }

  for (const [stageKey, subcats] of Object.entries(STAGE_SUBCATEGORIES)) {
    const stageData = raw[stageKey];
    const stageResult: Record<string, any> = {};

    if (stageData && typeof stageData === 'object') {
      const ativoItems = Array.isArray(stageData.ativo_smartdent) ? stageData.ativo_smartdent : [];
      const concItems = Array.isArray(stageData.mapeamento_concorrente) ? stageData.mapeamento_concorrente : [];
      const sdrItems = Array.isArray(stageData.sdr_interesse) ? stageData.sdr_interesse : [];

      ativoItems.forEach((item: string) => {
        const field = matchSubcat(item, stageKey, subcats);
        // Higher-priority ativo always wins over existing conc/sdr in same slot
        const existing = stageResult[field];
        if (!existing || existing.layer !== 'ativo') {
          stageResult[field] = { label: item, layer: 'ativo', hits: 1 };
          nAtivo++;
        }
      });
      concItems.forEach((item: string) => {
        const field = matchSubcat(item, stageKey, subcats);
        const existing = stageResult[field];
        if (!existing || (LAYER_PRIORITY[existing.layer] ?? 0) < LAYER_PRIORITY['conc']) {
          stageResult[field] = { label: item, layer: 'conc', hits: 1 };
          nConc++;
        }
      });
      sdrItems.forEach((item: string) => {
        const field = matchSubcat(item, stageKey, subcats);
        const existing = stageResult[field];
        if (!existing || (LAYER_PRIORITY[existing.layer] ?? 0) < LAYER_PRIORITY['sdr']) {
          stageResult[field] = { label: item, layer: 'sdr', hits: 1 };
          nSdr++;
        }
      });
    }

    for (const field of subcats) {
      if (!stageResult[field]) {
        stageResult[field] = { label: '—', layer: 'vazio' };
      }
    }
    result[stageKey] = stageResult;
  }

  result.summary = { n_ativo: nAtivo, n_conc: nConc, n_sdr: nSdr };
  return result;
}
