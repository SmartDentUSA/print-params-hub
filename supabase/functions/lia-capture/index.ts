// @ts-nocheck
// LIA de captura (landing pages SDR e links de campanha).
// Fluxo roteirizado: identifica o lead (telefone → e-mail), cria no CRM pelo
// mesmo caminho dos formulários (smart-ops-ingest-lead), grava as respostas de
// qualificação e devolve o cartão do vendedor designado.
import { maskEmail } from "../_shared/mask-email.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version", "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS" };
import { normalizeBrazilianPhone } from "../_shared/phone-normalize.ts";
import { countryCode, normalizePhoneForCountry } from "../_shared/phone-country.ts";
import { buildKnownAnswers, filterPending, hasAnswer, normLabel } from "./qualification.ts";
import { syncFormNote } from "../_shared/form-note-sync.ts";
import { COMMERCIAL_TYPES, resolveFormProduct } from "../_shared/form-product.ts";
import { normalizeClickOrigin } from "../_shared/click-origin.ts";
import { composeConversation, priceFree } from "./conversation.ts";
import { aiComplete } from "../_shared/ai-router.ts";
import { searchKnowledge } from "../_shared/lia-rag.ts";
import { generateEmbedding } from "../_shared/generate-embedding.ts";
import { isPromptInjection } from "../_shared/lia-guards.ts";
import { pickSeller } from "../_shared/assignment-run.ts";
import { professionalCourseCard } from "./professional-course.ts";
import { VENDAS_PIPELINE } from "../_shared/sdr-seller.ts";
import { cleanPersonName } from "../_shared/piperun-field-map.ts";

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void };
import { buildProductSummary, buildModulesSummary } from "./product-summary.ts";
import { campaignButtons, campaignDisplayName, campaignMessageName, campaignOpening, chosenItemLabel, DEFAULT_INTEREST_QUESTION, GROUP_REDIRECT_MS, isCommercialCampaignForm, matchInterest, presetInterest, sellerWhatsAppText, simulatorItemLabel, type PresetInterest } from "./commercial-campaign.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const sb = createClient(SUPABASE_URL, SERVICE_KEY);

const IDENTITY_COLS = new Set(["nome", "email", "telefone_raw"]);
const ANSWER_COLS = new Set([
  "area_atuacao", "especialidade", "tem_scanner", "equip_scanner", "impressora_modelo",
  "imprime_modelos", "imprime_placas", "imprime_guias", "imprime_resinas_ld",
  "sdr_software_cad_interesse", "equip_pos_impressao", "cidade", "uf", "instagram",
]);
const FALLBACK_WA = "5516993831794";

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
/** Telefone digitado no chat. Em evento fora do Brasil, número sem "+" recebe o código do país do evento
 *  (senão um número dos EUA virava +7…/DDD inexistente); celular brasileiro com DDD + 9 continua Brasil. */
function normPhone(v: unknown, eventCountry = "") {
  const raw = str(v, 40);
  const cc = countryCode(eventCountry);
  if (cc && cc !== "55" && !raw.startsWith("+")) {
    const d = normalizePhoneForCountry(raw, "", eventCountry);
    if (d) return d;
  }
  return digits(normalizeBrazilianPhone(raw));
}
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");
// Nomes provisórios ("Nome não informado", "Sem nome", "Lead") não contam como nome real.
// Nomes-lixo de automações antigas ("22/8/2023 6:52 Zapier: ...") também são descartados
// pela mesma regra do PipeRun (cleanPersonName), para a conversa pedir o nome de novo.
const realName = (v: unknown) => { const n = str(v, 120); return !n || /^(nome( n[ãa]o informado)?|sem nome|n[ãa]o informado|lead|cliente|desconhecido|-+)$/i.test(n) || !cleanPersonName(n) ? "" : n; };
const isUuid = (v: unknown) => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v);

function whatsappGroupUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname === "chat.whatsapp.com" && /^\/[A-Za-z0-9]+\/?$/.test(url.pathname) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

async function sign(leadId: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SERVICE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("lia-capture:" + leadId));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}
async function checkToken(leadId: unknown, token: unknown) {
  return isUuid(leadId) && typeof token === "string" && token === (await sign(leadId as string));
}

async function resolveContext(body: any) {
  const formId = isUuid(body.form_id) ? body.form_id : null;
  const campaignSlug = str(body.campaign, 80) || null;
  let product = str(body.product, 160);
  let opening = "";
  let campaignName = "";
  let formName = "";
  let formPurpose: string | null = null;
  let formEventId: string | null = null;
  let productSummary: string | null = null;
  let modulesSummary: string | null = null;
  let groupUrl: string | null = null;
  let commercial: { question: string; options: string[]; group_message: string | null; redirect_ms: number; display_name: string; promotional_table_id: string | null; promotional_table_name: string | null } | null = null;
  let commercialButtons: ReturnType<typeof campaignButtons> = [];
  let commercialPreset: PresetInterest | null = null;
  let itemLabel: string | null = null;
  if (campaignSlug) {
    const { data: c } = await sb.from("campaigns").select("nome, lia_opening_message, lia_product_name").ilike("lia_slug", campaignSlug).maybeSingle();
    if (c) {
      campaignName = c.nome ?? "";
      product = product || c.lia_product_name || "";
      opening = c.lia_opening_message ?? "";
    }
  }
  if (formId) {
    const linkedProduct = await resolveFormProduct(sb, {
      source: "form", form_id: formId, product_catalog_id: body.product_catalog_id, product,
    });
    if (linkedProduct) product = linkedProduct.name;
    const { data: f } = await sb.from("smartops_forms").select("name, title, subtitle, description, extra_sections, product_catalog_id, capture_buttons_enabled, capture_buttons, capture_buttons_question, capture_group_message, promotional_table_id, is_commercial_campaign, success_redirect_url, form_purpose, event_id").eq("id", formId).maybeSingle();
    formName = f?.name ?? "";
    formPurpose = (f as any)?.form_purpose ?? null;
    formEventId = (f as any)?.event_id ?? null;
    groupUrl = whatsappGroupUrl(f?.success_redirect_url);
    if (isCommercialCampaignForm(f)) {
      commercialButtons = campaignButtons((f as any)?.capture_buttons_enabled, (f as any)?.capture_buttons);
      let promo: { id: string; name: string } | null = null;
      const promoId = (f as any)?.promotional_table_id;
      if (promoId) {
        const { data: t, error: tErr } = await sb.from("promotional_tables").select("id, name, event_id").eq("id", promoId).maybeSingle();
        if (tErr) console.warn("[lia-capture] promotional table unavailable", tErr.code);
        if (t?.name) promo = { id: t.id, name: String(t.name).trim() };
        // A campanha herda o evento da tabela promocional quando o formulário não tem um próprio.
        if (!formEventId && (t as any)?.event_id) formEventId = String((t as any).event_id);
      }
      // Item da landing já escolhido: produto do catálogo (pid) ou botão do formulário; só vale se for válido.
      const presetId = isUuid(body.product_catalog_id) ? String(body.product_catalog_id) : null;
      let presetCatalog: { id: string; name: string } | null = null;
      if (presetId && !commercialButtons.some((b) => b.product_catalog_id === presetId)) {
        const { data: pc, error: pcErr } = await sb.from("system_a_catalog").select("id, name")
          .eq("id", presetId).eq("active", true).in("category", COMMERCIAL_TYPES).maybeSingle();
        if (pcErr) console.warn("[lia-capture] preset product unavailable", pcErr.code);
        if (pc?.name) presetCatalog = { id: pc.id, name: String(pc.name).trim() };
      }
      commercialPreset = commercialButtons.length
        ? presetInterest(commercialButtons, { product_catalog_id: presetId, interest: body.preset_interest }, presetCatalog)
        : null;
      if (commercialPreset) product = commercialPreset.product_name || commercialPreset.label;
      // Card da landing que abriu o simulador: nome do item para as frases depois da conversão (CRM segue com o botão/produto).
      const simulatorId = str(body.simulator, 80);
      if (commercialPreset && simulatorId && simulatorId !== "geral") {
        const { data: lpSims, error: simErr } = await sb.from("smartops_form_landing_pages").select("custom_simulators")
          .eq("form_id", formId).eq("status", "published").limit(1).maybeSingle();
        if (simErr) console.warn("[lia-capture] landing simulators unavailable", simErr.code);
        itemLabel = simulatorItemLabel(lpSims?.custom_simulators, simulatorId);
      }
      if (commercialButtons.length) commercial = {
        question: str((f as any)?.capture_buttons_question, 200) || DEFAULT_INTEREST_QUESTION,
        options: commercialButtons.map((b) => b.label),
        group_message: str((f as any)?.capture_group_message, 1000) || null,
        redirect_ms: GROUP_REDIRECT_MS,
        display_name: promo?.name || campaignDisplayName(formName, (f as any)?.title),
        promotional_table_id: promo?.id ?? null,
        promotional_table_name: promo?.name ?? null,
      };
    }
    let boundProduct = "";
    if (f?.product_catalog_id) {
      const { data: p } = await sb.from("system_a_catalog").select("name").eq("id", f.product_catalog_id).maybeSingle();
      boundProduct = p?.name ?? "";
      product = product || boundProduct;
    }
    // A selected button must not inherit another product's claims.
    if (boundProduct && product.toLowerCase() === boundProduct.toLowerCase()) {
      const { data: landing, error } = await sb.from("smartops_form_landing_pages").select("content")
        .eq("form_id", formId).eq("status", "published").limit(1).maybeSingle();
      if (error) console.warn("[lia-capture] summary unavailable", error.code);
      productSummary = buildProductSummary(product, landing?.content);
      modulesSummary = buildModulesSummary(landing?.content);
    }
  }
  const label = product || campaignName || formName || "Smart Dent";
  // Formulário vinculado a curso de profissional parceiro (credenciamento) tem origem fixa
  let isProfessionalCourseForm = false;
  if (formId) {
    const { data: pc } = await sb.from("professional_courses").select("id").eq("credenciamento_form_id", formId).limit(1).maybeSingle();
    isProfessionalCourseForm = !!pc;
  }
  // Campanhas comerciais: origem = nome exato do formulário (não varia com o botão escolhido).
  const origin = (formPurpose === "distribuicao" || commercial) && formName
    ? formName
    : isProfessionalCourseForm
    ? "# CHAT - Qualificação Curso - Profissional"
    : campaignSlug && !formId ? `# CHAT - Campanha - ${campaignName || campaignSlug}` : `# CHAT - Landing - ${label}`;
  opening = commercial
    ? campaignOpening(commercial.display_name, commercialPreset ? (itemLabel || commercialPreset.product_name || commercialPreset.label) : null)
    : `Vamos lá, vou te mandar todas as informações sobre o ${label}. Qual é o seu telefone de contato?`;

  // Perguntas de qualificação: do formulário de origem ou de um formulário de captação padrão
  let qFormId = formId;
  const loadFields = async (id: string) => {
    const { data } = await sb.from("smartops_form_fields")
      .select("id, label, db_column, custom_field_name, field_type, options, order_index, conditions")
      .eq("form_id", id).order("order_index");
    return data ?? [];
  };
  let fields = qFormId ? await loadFields(qFormId) : [];
  if (!qFormId) {
    const { data: tpl } = await sb.from("smartops_forms").select("id").eq("slug", "exocad_dentalcad_rms").eq("active", true).maybeSingle();
    if (tpl?.id) { qFormId = tpl.id; fields = await loadFields(tpl.id); }
  }
  const questions = fields.filter((f: any) => !IDENTITY_COLS.has(f.db_column)).map((f: any) => ({
    id: f.id,
    conditions: f.conditions,
    field_type: f.field_type,
    field_id: f.id,
    form_id: qFormId,
    db_column: f.db_column,
    custom_field_name: f.custom_field_name,
    label: String(f.label).trim(),
    options: Array.isArray(f.options) ? f.options.map((o: any) => (typeof o === "string" ? o : o?.label ?? o?.value)).filter(Boolean) : [],
  }));
  const areaIndex = questions.findIndex((q: any) => q.db_column === "area_atuacao");
  const area = areaIndex >= 0 ? questions.splice(areaIndex, 1)[0] : {
    id: "area_atuacao", conditions: null, field_id: null, form_id: null, db_column: "area_atuacao", options: ["CLÍNICA OU CONSULTÓRIO", "LABORATÓRIO DE PRÓTESE", "RADIOLOGIA ODONTOLÓGICA", "PLANNING CENTER", "EMPRESA DE ALINHADORES", "GESTOR DE REDE DE CLÍNICAS", "GESTOR DE FRANQUIAS", "CENTRAL DE IMPRESSÕES", "EDUCAÇÃO"],
  };
  if (qFormId) {
    if (areaIndex >= 0) questions.splice(areaIndex, 0, area);
  } else questions.unshift({ ...area, label: "Me diz, qual é a sua área de atuação? Assim eu entendo exatamente como essa solução pode ser aplicada ao seu dia a dia." });
  for (const question of questions) {
    if (!question.options.length && question.db_column === "area_atuacao") question.options = ["CLÍNICA OU CONSULTÓRIO", "LABORATÓRIO DE PRÓTESE", "RADIOLOGIA ODONTOLÓGICA", "PLANNING CENTER", "EMPRESA DE ALINHADORES", "GESTOR DE REDE DE CLÍNICAS", "GESTOR DE FRANQUIAS", "CENTRAL DE IMPRESSÕES", "EDUCAÇÃO"];
    if (!question.options.length && question.db_column === "especialidade") question.options = ["CLÍNICO GERAL", "DENTÍSTICA", "IMPLANTODONTISTA", "PROTESISTA", "ORTODONTISTA", "ODONTOPEDIATRIA", "PERIODONTISTA", "ENDODONTISTA", "RADIOLOGISTA", "CIRURGIA BUCO MAXILO FACIAL", "TÉCNICO EM RADIOLOGIA", "TÉCNICO EM PRÓTESE ODONTOLÓGICA", "OUTROS"];
  }
  if (!qFormId && !questions.some((q: any) => q.db_column === "especialidade")) questions.splice(1, 0, {
    id: "especialidade", conditions: null, field_id: null, form_id: null, db_column: "especialidade",
    label: "E qual é a sua especialidade?", options: ["CLÍNICO GERAL", "DENTÍSTICA", "IMPLANTODONTISTA", "PROTESISTA", "ORTODONTISTA", "ODONTOPEDIATRIA", "PERIODONTISTA", "ENDODONTISTA", "RADIOLOGISTA", "CIRURGIA BUCO MAXILO FACIAL", "TÉCNICO EM RADIOLOGIA", "TÉCNICO EM PRÓTESE ODONTOLÓGICA", "OUTROS"],
  });
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "numeric", hourCycle: "h23" }).format(new Date()));
  const greeting = hour < 12 ? "Bom dia!" : hour < 18 ? "Boa tarde!" : "Boa noite!";
  return { form_id: formId, form_purpose: formPurpose, event_id: formEventId, campaign: campaignSlug, product, origin, opening, greeting, questions, product_summary: productSummary, modules_summary: modulesSummary, whatsapp_group_url: groupUrl, commercial_campaign: commercial, commercial_buttons: commercialButtons, commercial_preset: commercialPreset, item_label: itemLabel, qualification_form_id: qFormId, fields };
}

const validEmail = (v: unknown) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v ?? "")) && !/@(no-email|placeholder|example|test)\b/i.test(String(v));
async function pendingQuestions(leadId: string, body: any) {
  const ctx = await resolveContext(body);
  // Read the canonical profile internally; only pending question definitions leave this endpoint.
  const { data, error } = await sb.from("lia_attendances").select("*")
    .eq("id", leadId).is("merged_into", null).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("canonical lead not found");
  const profile = data as unknown as Record<string, unknown>;
  // Respostas anteriores do lead em QUALQUER formulário (sistema, timeline e snapshots), para não repetir perguntas.
  const [{ data: rows, error: historyError }, { data: timeline }] = await Promise.all([
    sb.from("smartops_form_field_responses")
      .select("field_id, field_label, value, field:smartops_form_fields(db_column, custom_field_name, label)").eq("lead_id", leadId).order("created_at", { ascending: false }).limit(1000),
    sb.from("lead_activity_log").select("event_data").eq("lead_id", leadId).eq("event_type", "form_response")
      .order("event_timestamp", { ascending: false }).limit(500),
  ]);
  if (historyError) throw historyError;
  const history: any[] = rows ?? [];
  const labelAnswers = new Map<string, unknown>();
  const addLabel = (label: unknown, value: unknown) => {
    const k = normLabel(label);
    if (k && hasAnswer(value) && !labelAnswers.has(k) && !/^nome n[aã]o informado$/i.test(String(value))) labelAnswers.set(k, value);
  };
  for (const r of history) addLabel(r.field_label ?? r.field?.label, r.value);
  for (const t of timeline ?? []) addLabel((t as any).event_data?.label, (t as any).event_data?.value);
  const formData = (profile.form_data ?? {}) as Record<string, any>;
  for (const bucket of Object.values(formData)) {
    const snaps = Array.isArray(bucket) ? [...bucket].reverse() : [bucket];
    for (const s of snaps) for (const r of Array.isArray(s?.responses) ? s.responses : []) addLabel(r?.label, r?.value);
  }
  return filterPending(ctx.questions, buildKnownAnswers(ctx.fields, profile, history, labelAnswers));
}
async function findLead(phone: string, email: string) {
  if (phone) {
    const { data, error, count } = await sb.from("lia_attendances").select("nome, email", { count: "exact" }).is("merged_into", null)
      .in("telefone_normalized", [`+${phone}`, phone, ...(phone.startsWith("55") ? [phone.slice(2)] : [])]).limit(20);
    if (error) throw error;
    if (data?.length === 1 && !email) return data[0];
    if ((count ?? 0) > 1 && !email) {
      const names = (data ?? []).map((row) => realName(row.nome).split(/\s+/)[0]);
      const commonName = count === data?.length && names[0] && names.every((name) => name.toLowerCase() === names[0].toLowerCase()) ? names[0] : null;
      return {
        ambiguous: true, nome: commonName, email: null, match_count: count,
        email_hints: [...new Set((data ?? []).filter((row) => validEmail(row.email)).map((row) => maskEmail(String(row.email))))],
      };
    }
    if (data?.length === 1 && email && data[0].email?.toLowerCase() === email) return data[0];
  }
  if (validEmail(email)) {
    const { data, error } = await sb.from("lia_attendances").select("nome, email").is("merged_into", null)
      .eq("email", email).limit(1).maybeSingle();
    if (error) throw error;
    return data;
  }
  return null;
}

// Knowledge generation is independent of ingestion and seller polling.
async function conversation(leadId: string, body: any) {
  const ctx = await resolveContext(body);
  const { data: lead } = await sb.from("lia_attendances")
    .select("area_atuacao, especialidade, impressora_modelo, equip_scanner, imprime_modelos, imprime_placas, imprime_guias, imprime_resinas_ld")
    .eq("id", leadId).is("merged_into", null).maybeSingle();
  if (!lead || !ctx.product || isPromptInjection(ctx.product)) return { message: null };
  const { data: rows } = ctx.qualification_form_id ? await sb.from("smartops_form_field_responses")
    .select("field_label, value").eq("lead_id", leadId).eq("form_id", ctx.qualification_form_id)
    .order("created_at", { ascending: false }).limit(80) : { data: [] };
  const allowedLabels = new Set(ctx.questions.map((q: any) => normLabel(q.label)));
  const seen = new Set<string>();
  const answers = (rows ?? []).filter((row: any) => {
    const key = normLabel(row.field_label);
    if (!allowedLabels.has(key) || seen.has(key)) return false;
    seen.add(key); return true;
  }).map((row: any) => ({ label: priceFree(row.field_label), value: priceFree(row.value) }))
    .filter((row: any) => row.label && row.value);
  const knowledge = await searchKnowledge(sb, ctx.product, "pt-BR", "products", [], "https://www.smartdent.com.br",
    (text: string) => generateEmbedding({ text, taskType: "RETRIEVAL_QUERY" })).catch(() => ({ results: [] }));
  const titles = new Set<string>();
  const sources = knowledge.results.filter((r: any) => {
    const title = normLabel(r.metadata?.title || r.id);
    if (r.similarity < 0.56 || r.source_type === "video" || titles.has(title)) return false;
    titles.add(title); return true;
  }).slice(0, 4).map((r: any) => priceFree(r.chunk_text));
  const message = await composeConversation({
    product: ctx.product, positioning: ctx.product_summary, modules: ctx.modules_summary,
    profile: Object.fromEntries(Object.entries(lead).map(([key, value]) => [key, typeof value === "string" ? priceFree(value) : value])), answers, sources,
  }, async (messages) => {
    const result = await aiComplete({ task: "dra_lia_chat", functionName: "lia-capture", messages, temperature: 0.3, maxTokens: 250 });
    if (!result.ok) console.warn("[lia-capture] conversation unavailable", result.error_code);
    return result.ok ? result.text ?? null : null;
  }, isPromptInjection);
  return { message };
}

async function sellerCard(leadId: string, body: any) {
  const { data: lead } = await sb.from("lia_attendances")
    .select("nome, proprietario_lead_crm, piperun_owner_id, produto_interesse, produto_interesse_auto, area_atuacao, especialidade, impressora_modelo, equip_scanner, sdr_software_cad_interesse, imprime_modelos, imprime_placas, imprime_guias, imprime_resinas_ld")
    .eq("id", leadId).is("merged_into", null).maybeSingle();
  if (!lead) return { ready: false };
  const ctx = await resolveContext(body ?? {}).catch(() => null);
  // Curso feito pelo próprio profissional: o contato final é o dele, sem esperar a distribuição.
  if (ctx?.form_id) {
    const { data: pc } = await sb.from("professional_courses")
      .select("title, source_smartops_course_id, whatsapp_ddi, whatsapp_number, producer_lead_id")
      .eq("credenciamento_form_id", ctx.form_id).limit(1).maybeSingle();
    if (pc?.producer_lead_id && !pc.source_smartops_course_id) {
      const { data: prof } = await sb.from("lia_attendances")
        .select("nome, prof_display_name, prof_photo_url, prof_course_wa_ddi, prof_course_wa_number, prof_wa_ddi, prof_wa_number, telefone_normalized")
        .eq("id", pc.producer_lead_id).is("merged_into", null).maybeSingle();
      const card = professionalCourseCard(pc, prof);
      if (card) return { ready: true, ...card, lead_first_name: realName(lead.nome).split(/\s+/)[0] || null };
    }
  }
  // Vendedor confirmado NESTA conversão: enquanto a distribuição roda, o cartão aguarda;
  // o dono antigo do cadastro nunca é mostrado no lugar do vendedor do novo negócio.
  const [{ data: run }, { data: vendasDeal }, { data: lastDeal }] = await Promise.all([
    sb.from("lead_assignment_runs").select("started_at, finished_at, owner_name, owner_id, deal_id")
      .eq("lead_id", leadId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    sb.from("deals").select("piperun_deal_id, owner_id, owner_name")
      .eq("lead_id", leadId).eq("status", "aberta").eq("pipeline_id", VENDAS_PIPELINE).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    sb.from("deals").select("piperun_deal_id")
      .eq("lead_id", leadId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const pick = pickSeller({ now: Date.now(), run: run ?? null, vendasDeal: vendasDeal ?? null, lead });
  if (!pick || pick.wait) return { ready: false };
  const memberCols = "nome_completo, photo_url, whatsapp_number";
  let member: any = null;
  if (pick.ownerId) {
    const { data } = await sb.from("team_members").select(memberCols).eq("piperun_owner_id", Number(pick.ownerId)).limit(1).maybeSingle();
    member = data;
  }
  if (!member && pick.ownerName) {
    const { data } = await sb.from("team_members").select(memberCols).ilike("nome_completo", pick.ownerName).limit(1).maybeSingle();
    member = data;
  }
  const ownerName = member?.nome_completo || pick.ownerName || "";
  const deal = { piperun_deal_id: pick.dealId || lastDeal?.piperun_deal_id || null };
  if (!ownerName || /distribuidor/i.test(ownerName)) return { ready: false };
  const first = ownerName.split(" ")[0];
  // Campanha comercial: o item é a escolha validada do lead (card da landing, produto do botão ou categoria).
  const preset = ctx?.commercial_preset && matchInterest([ctx.commercial_preset], body?.interest) ? ctx.commercial_preset : null;
  const chosen = ctx?.commercial_campaign ? (matchInterest(ctx.commercial_buttons, body?.interest) ?? preset) : null;
  const item = chosenItemLabel(chosen, preset, ctx?.item_label ?? null);
  const product = item || ctx?.product || lead.produto_interesse || lead.produto_interesse_auto || "seus produtos";
  const dealId = deal?.piperun_deal_id ? String(deal.piperun_deal_id) : "";
  const phone = normPhone(member?.whatsapp_number) || FALLBACK_WA;
  const text = sellerWhatsAppText({ sellerFirst: first, item: product, campaign: ctx?.commercial_campaign?.display_name ?? null, ticket: dealId || leadId.slice(0, 8) });
  return {
    ready: true,
    seller_name: ownerName,
    seller_first_name: first,
    lead_first_name: realName(lead.nome).split(/\s+/)[0] || null,
    photo_url: member?.photo_url ?? null,
    deal_id: dealId || null,
    wa_url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`,
  };
}

// Conversa terminada no formulário KOL Expansão: reenvia as respostas ao funil KOL
// (mesmo deal aberto) para gravar produto de interesse e nota completa.
async function syncKolExpansion(leadId: string, formId: string, origin: string) {
  try {
    const { data: rows } = await sb.from("lead_activity_log").select("event_data, event_timestamp")
      .eq("lead_id", leadId).eq("event_type", "form_response").eq("event_data->>form_name", origin)
      .order("event_timestamp", { ascending: true }).limit(80);
    const seen = new Map<string, string>();
    for (const r of rows ?? []) { const d = (r as any).event_data ?? {}; if (d.label) seen.set(String(d.label), String(d.value ?? "")); }
    const form_responses = [...seen].map(([label, value]) => ({ label, value }));
    await fetch(`${SUPABASE_URL}/functions/v1/kol-expansao-crm-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
      body: JSON.stringify({ lead_id: leadId, form_id: formId, form_responses }),
    });
  } catch (e) { console.error("[lia-capture] kol expansion sync failed", e); }
}

/** País do evento ligado ao formulário (ou à tabela promocional dele), para completar o código do país. */
async function formEventCountry(body: any): Promise<string> {
  const formId = isUuid(body?.form_id) ? body.form_id : null;
  if (!formId) return "";
  const { data: f } = await sb.from("smartops_forms").select("event_id, promotional_table_id").eq("id", formId).maybeSingle();
  let eventId = (f as any)?.event_id ?? null;
  if (!eventId && (f as any)?.promotional_table_id) {
    const { data: t } = await sb.from("promotional_tables").select("event_id").eq("id", (f as any).promotional_table_id).maybeSingle();
    eventId = (t as any)?.event_id ?? null;
  }
  if (!eventId) return "";
  const { data: e } = await sb.from("smartops_events").select("country").eq("id", eventId).maybeSingle();
  return String((e as any)?.country ?? "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method" }, 405);
  let body: any;
  try { body = await req.json(); } catch { return json({ error: "invalid json" }, 400); }
  const action = str(body?.action, 20);

  try {
    if (action === "context") return json(await resolveContext(body));

    if (action === "lookup") {
      const phone = normPhone(body.phone, await formEventCountry(body));
      const email = str(body.email, 200).toLowerCase();
      const row = await findLead(phone, email);
      return json({ found: !!row && !("ambiguous" in row), ambiguous: !!row && "ambiguous" in row, first_name: realName(row?.nome) ? realName(row?.nome).split(" ")[0] : null, has_email: validEmail(row?.email), has_name: !!realName(row?.nome),
        ...(row && "ambiguous" in row ? { match_count: row.match_count, email_hints: row.email_hints } : {}),
      });
    }

    if (action === "create") {
      const phone = normPhone(body.phone, await formEventCountry(body));
      const providedEmail = str(body.email, 200).toLowerCase();
      const existing = await findLead(phone, providedEmail);
      if (existing && "ambiguous" in existing) return json({ error: "Confirme seu e-mail para identificar o cadastro correto." }, 409);
      const nome = realName(existing?.nome) || realName(body.name);
      const email = validEmail(existing?.email) ? String(existing?.email).toLowerCase() : providedEmail;
      if (!nome || !phone || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Nome, e-mail e telefone válidos são obrigatórios." }, 400);
      const base = await resolveContext(body);
      // Campanha comercial: o botão escolhido precisa ser um dos botões do formulário.
      const preset = base.commercial_preset && matchInterest([base.commercial_preset], body.interest) ? base.commercial_preset : null;
      const chosen = base.commercial_campaign ? (matchInterest(base.commercial_buttons, body.interest) ?? preset) : null;
      if (base.commercial_campaign && !chosen) return json({ error: "Escolha uma das opções da promoção." }, 400);
      const ctx = chosen ? await resolveContext({ ...body, product: chosen.label, product_catalog_id: chosen.product_catalog_id }) : base;
      const payload: Record<string, unknown> = {
        source: "form",
        form_name: ctx.origin,
        form_id: ctx.form_id,
        // Distribuição e KOL Expansão têm funis próprios no CRM (nunca o Funil de vendas).
        form_purpose: ctx.form_purpose === "distribuicao" || ctx.form_purpose === "kol_expansao" ? ctx.form_purpose : "captacao",
        ...(ctx.form_purpose === "distribuicao" && ctx.event_id ? { distribuicao_event_id: ctx.event_id } : {}),
        // Campanha comercial: grava o evento na inscrição para o card do evento contar leads e conversões.
        ...(ctx.commercial_campaign && ctx.event_id ? { event_id: ctx.event_id } : {}),
        nome, email, telefone_raw: phone,
        produto_interesse: ctx.product || undefined,
        ...(chosen?.product_catalog_id ? { product_catalog_id: chosen.product_catalog_id } : {}),
        utm_source: str(body.utm_source, 120) || (ctx.campaign ? "lia_campaign" : "landing_page"),
        utm_medium: str(body.utm_medium, 120) || "whatsapp_lia",
        utm_campaign: str(body.utm_campaign, 120) || ctx.campaign || undefined,
        ...(normalizeClickOrigin(body.utm_term) ? { utm_term: normalizeClickOrigin(body.utm_term) } : {}),
        ...(str(body.utm_content, 200) ? { utm_content: str(body.utm_content, 200) } : {}),
        ...(/^[a-z0-9]{8}$/.test(str(body.tracked_link_code, 8)) ? { tracked_link_code: str(body.tracked_link_code, 8) } : {}),
        form_responses: [
          { label: "Nome completo", value: nome },
          { label: "Seu e-mail", value: email },
          { label: "Seu WhatsApp", value: `+${phone}` },
          { label: "Canal", value: "Chat Dra. LIA (WhatsApp)" },
          ...(chosen ? [{ label: ctx.commercial_campaign?.question || "O que você busca nesta promoção?", value: chosen.label }] : []),
          ...(ctx.product ? [{ label: "Produto de interesse", value: ctx.product }] : []),
        ],
      };
      const r = await fetch(`${SUPABASE_URL}/functions/v1/smart-ops-ingest-lead`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: ANON_KEY, Authorization: `Bearer ${SERVICE_KEY}` },
        body: JSON.stringify({ ...payload, submission_id: crypto.randomUUID() }),
      });
      const out = await r.json().catch(() => ({}));
      const leadId = out?.lead_id;
      if (!r.ok || !isUuid(leadId)) return json({ error: "Não foi possível registrar o atendimento." }, 502);
      await sb.from("attendance_channel_events").insert({
        channel: "whatsapp_lia", event_type: "lead", form_id: ctx.form_id, campaign_slug: ctx.campaign,
        product_name: ctx.product || null, lead_id: leadId, session_id: str(body.session_id, 120) || null, simulator_id: str(body.simulator, 80) || null,
        origin_channel: normalizeClickOrigin(body.utm_term),
      });
      if (chosen) {
        // Escolha registrada na timeline do lead (mesmo formato das respostas de formulário).
        const label = ctx.commercial_campaign?.question || "O que você busca nesta promoção?";
        const { error: tlError } = await sb.from("lead_activity_log").insert({
          lead_id: leadId, event_type: "form_response", source_channel: "form",
          entity_type: "form_field", entity_id: ctx.origin, entity_name: label,
          event_data: { label, value: chosen.label, product: ctx.product || chosen.label, form_name: ctx.origin, description: `${label}: ${chosen.label}`, channel: "whatsapp_lia", promotional_table_id: ctx.commercial_campaign?.promotional_table_id ?? null, promotional_table_name: ctx.commercial_campaign?.promotional_table_name ?? null },
          dedupe_hash: `lia_interest:${leadId}:${ctx.form_id}:${Date.now()}`,
        });
        if (tlError && tlError.code !== "23505") console.warn("[lia-capture] interest timeline insert failed", tlError.code);
      }
      // Nota "Resumo do Lead" no CRM logo na criação (mesmo comportamento dos formulários),
      // mesmo que o lead nunca responda as perguntas de qualificação.
      // KOL Expansão: a nota vai no deal do funil KOL (kol-expansao-crm-sync), nunca no deal de vendas do lead.
      if (ctx.form_purpose !== "kol_expansao") EdgeRuntime.waitUntil(syncFormNote(sb, leadId).catch(async (error) => {
        console.error("[lia-capture] CRM note sync on create failed", error);
        await sb.from("system_health_logs").insert({ function_name: "lia-capture", severity: "error", error_type: "crm_note_sync_failed", details: { lead_id: leadId, stage: "create" } });
      }));
      return json({ lead_id: leadId, token: await sign(leadId), product: chosen ? chosen.label : undefined, item_label: chosenItemLabel(chosen, preset, base.item_label) ?? undefined, questions: await pendingQuestions(leadId, chosen ? { ...body, product: chosen.label } : body) });
    }

    if (action === "qualification") {
      if (!(await checkToken(body.lead_id, body.token))) return json({ error: "unauthorized" }, 401);
      return json({ questions: await pendingQuestions(body.lead_id, body) });
    }

    if (action === "answer") {
      if (!(await checkToken(body.lead_id, body.token))) return json({ error: "unauthorized" }, 401);
      const context = { ...body, form_id: body.form_id_context ?? body.form_id };
      const pending = await pendingQuestions(body.lead_id, context);
      const field = pending.find((q: any) => q.field_id === (body.field_id || null) && q.db_column === body.db_column);
      const rawValues = Array.isArray(body.value) ? body.value.map((v: unknown) => str(v, 300)) : [str(body.value, 300)];
      // Opções do formulário podem ter espaços extras; compara normalizado e grava a opção canônica do formulário.
      const norm = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
      const options: string[] = field?.options ?? [];
      const values = rawValues.map((v: string) => (options.length ? options.find((o) => norm(o) === norm(v)) ?? "" : v));
      if (!field || !values.length || values.some((v: string) => !v) || (Array.isArray(body.value) && field.field_type !== "checkbox")) return json({ error: "invalid field or answer" }, 400);
      const value = Array.isArray(body.value) ? JSON.stringify(values) : values[0];
      if (field.db_column && ANSWER_COLS.has(field.db_column)) {
        const { error } = await sb.from("lia_attendances").update({ [field.db_column]: value }).eq("id", body.lead_id).is("merged_into", null);
        if (error) throw error;
      }
      if (field.field_id && field.form_id) {
        const { error } = await sb.rpc("fn_store_form_answers", { p_lead_id: body.lead_id, p_form_id: field.form_id,
          p_answers: [{ field_id: field.field_id, value }] });
        if (error) throw error;
      }
      // Registra a resposta na timeline do lead (mesmo formato das respostas de formulário).
      const ctxOrigin = (await resolveContext(context).catch(() => null))?.origin ?? "# CHAT - Dra. LIA";
      const label = String(field.label ?? field.db_column ?? "Resposta").trim();
      const shown = Array.isArray(body.value) ? values.join(", ") : values[0];
      const { error: tlError } = await sb.from("lead_activity_log").insert({
        lead_id: body.lead_id, event_type: "form_response", source_channel: "form",
        entity_type: "form_field", entity_id: ctxOrigin, entity_name: label,
        event_data: { label, value: shown, form_name: ctxOrigin, description: `${label}: ${shown}`, channel: "whatsapp_lia" },
        dedupe_hash: `lia_answer:${body.lead_id}:${field.field_id ?? field.db_column}:${normLabel(shown)}`,
      });
      if (tlError && tlError.code !== "23505") console.warn("[lia-capture] timeline insert failed", tlError.code);
      const answerCtx = await resolveContext(context).catch(() => null);
      if (answerCtx?.form_purpose === "kol_expansao" && answerCtx.form_id) {
        const remaining = await pendingQuestions(body.lead_id, context);
        if (!remaining.length) EdgeRuntime.waitUntil(syncKolExpansion(body.lead_id, answerCtx.form_id, answerCtx.origin));
        return json({ ok: true, questions: remaining });
      }
      EdgeRuntime.waitUntil(syncFormNote(sb, body.lead_id).catch(async (error) => {
        console.error("[lia-capture] CRM note refresh failed", error);
        await sb.from("system_health_logs").insert({ function_name: "lia-capture", severity: "error", error_type: "crm_note_sync_failed", details: { lead_id: body.lead_id } });
      }));
      return json({ ok: true, questions: await pendingQuestions(body.lead_id, context) });
    }

    if (action === "conversation") {
      if (!(await checkToken(body.lead_id, body.token))) return json({ error: "unauthorized" }, 401);
      return json(await conversation(body.lead_id, body));
    }

    if (action === "seller") {
      if (!(await checkToken(body.lead_id, body.token))) return json({ error: "unauthorized" }, 401);
      return json(await sellerCard(body.lead_id, body));
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) {
    console.error("[lia-capture]", e);
    return json({ error: "internal" }, 500);
  }
});
