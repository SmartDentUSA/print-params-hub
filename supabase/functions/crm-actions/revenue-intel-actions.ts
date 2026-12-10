// Revenue Intelligence do CRM — ações (banco, Product RAG V3 e IA).
// A tabela `crm_ri_meetings` é só do servidor: administrador vê tudo, vendedor só as próprias reuniões.
// deno-lint-ignore-file no-explicit-any
import { z } from "npm:zod@3.23.8";
import { streamResponse } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import {
  RI_ANALYSIS_SCHEMA, RI_MAX_CHARS, RI_MIN_CHARS, RI_MODEL, RI_MODEL_CHARS, RI_TOPICS_PROMPT, RI_TOPICS_SCHEMA,
  analysisPrompt, matchSeller, normalizeAnalysis, ragContext, riDashboard, type RagHit, type RiRow,
} from "./revenue-intel.ts";

type Ctx = { userId: string; tm: { id: string; nome_completo: string } | null; actor: { isAdmin: boolean }; displayName: string };
type Deps = {
  sb: any;
  HttpError: new (msg: string, status?: number) => Error;
  parse: <T>(schema: z.ZodType<T>, data: unknown) => T;
  aiFail: (e: unknown) => never;
  logTimeline: (deal: any, type: string, key: string, data: Record<string, unknown>, ctx: any) => Promise<void>;
};

const uuid = z.string().uuid();
const ListIn = z.object({ status: z.enum(["todas", "importada", "analisada", "erro", "sem_vinculo"]).optional(), q: z.string().max(120).optional().nullable(), page: z.number().int().min(0).max(500).optional() });
const IdIn = z.object({ id: uuid });
const ImportIn = z.object({
  title: z.string().trim().min(3).max(200), happened_at: z.string().datetime().optional().nullable(),
  transcript: z.string().min(RI_MIN_CHARS, "A transcrição está curta demais.").max(RI_MAX_CHARS, "A transcrição passa do limite de 400 mil caracteres."),
  lead_id: uuid.optional().nullable(), deal_id: uuid.optional().nullable(), team_member_id: uuid.optional().nullable(),
});
const LinkIn = z.object({ id: uuid, lead_id: uuid.nullable(), deal_id: uuid.optional().nullable(), team_member_id: uuid.optional().nullable() });
const SearchIn = z.object({ q: z.string().trim().min(3).max(120) });

const LIST_COLS = "id, source, title, happened_at, lead_id, deal_id, team_member_id, seller_name, client_name, link_status, status, lead_score, seller_score, interest, analyzed_at, error, created_at";
const PAGE = 40;

async function sha256(text: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function revenueIntelActions({ sb, HttpError, parse, aiFail, logTimeline }: Deps) {
  const admin = (ctx: Ctx) => { if (!ctx.actor.isAdmin) throw new HttpError("Somente administradores fazem isto no Revenue Intelligence.", 403); };
  /** Vendedor só enxerga as reuniões vinculadas a ele. */
  const scoped = (ctx: Ctx, q: any) => ctx.actor.isAdmin ? q : q.eq("team_member_id", ctx.tm?.id ?? "00000000-0000-0000-0000-000000000000");
  const team = async () => ((await sb.from("team_members").select("id, nome_completo, piperun_owner_id").eq("ativo", true).order("nome_completo")).data ?? []) as Array<{ id: string; nome_completo: string; piperun_owner_id: string | null }>;

  async function loadRow(ctx: Ctx, id: string, cols = "*") {
    const { data } = await scoped(ctx, sb.from("crm_ri_meetings").select(cols).eq("id", id)).maybeSingle();
    if (!data) throw new HttpError("Reunião não encontrada.", 404);
    return data as any;
  }

  /** Confere lead (canônico), negócio (do mesmo lead) e vendedor antes de gravar o vínculo. */
  async function resolveLink(input: { lead_id?: string | null; deal_id?: string | null; team_member_id?: string | null }) {
    let lead: any = null, deal: any = null, seller: any = null;
    if (input.lead_id) {
      const { data } = await sb.from("lia_attendances").select("id, nome, merged_into").eq("id", input.lead_id).is("merged_into", null).maybeSingle();
      if (!data) throw new HttpError("Lead não encontrado.", 404);
      lead = data;
    }
    if (input.deal_id) {
      const { data } = await sb.from("deals").select("id, lead_id, deal_title, owner_id, owner_name").eq("id", input.deal_id).maybeSingle();
      if (!data) throw new HttpError("Negócio não encontrado.", 404);
      if (lead && data.lead_id && data.lead_id !== lead.id) throw new HttpError("Este negócio pertence a outro lead.", 409);
      deal = data;
    }
    const tms = await team();
    if (input.team_member_id) {
      seller = tms.find((t) => t.id === input.team_member_id) ?? null;
      if (!seller) throw new HttpError("Vendedor não encontrado.", 404);
    } else if (deal?.owner_id != null) seller = tms.find((t) => String(t.piperun_owner_id ?? "") === String(deal.owner_id)) ?? null;
    return { lead, deal, seller };
  }

  async function overview(ctx: Ctx) {
    const { data, error } = await scoped(ctx, sb.from("crm_ri_meetings").select("id, title, happened_at, team_member_id, seller_name, client_name, lead_score, seller_score, interest, status, link_status, analysis")).order("happened_at", { ascending: false, nullsFirst: false }).limit(2000);
    if (error) throw new HttpError("Não foi possível carregar o painel.", 500);
    const rows = (data ?? []) as Array<RiRow & { status: string; link_status: string }>;
    return {
      me: { is_admin: ctx.actor.isAdmin, name: ctx.displayName },
      counts: {
        total: rows.length, analisadas: rows.filter((r) => r.status === "analisada").length, pendentes: rows.filter((r) => r.status === "importada").length,
        erros: rows.filter((r) => r.status === "erro").length, sem_vinculo: rows.filter((r) => r.link_status !== "confirmado").length,
      },
      dashboard: riDashboard(rows.map((r) => ({ ...r, analysis: r.status === "analisada" ? r.analysis : null }))),
      sellers: ctx.actor.isAdmin ? (await team()).map((t) => ({ id: t.id, nome: t.nome_completo })) : [],
    };
  }

  async function list(ctx: Ctx, raw: unknown) {
    const input = parse(ListIn, raw);
    let q = scoped(ctx, sb.from("crm_ri_meetings").select(LIST_COLS, { count: "exact" }));
    const st = input.status ?? "todas";
    if (st === "sem_vinculo") q = q.neq("link_status", "confirmado"); else if (st !== "todas") q = q.eq("status", st);
    const term = (input.q ?? "").replace(/[%,()]/g, " ").trim();
    if (term) q = q.or(`title.ilike.%${term}%,client_name.ilike.%${term}%,seller_name.ilike.%${term}%`);
    const page = input.page ?? 0;
    const { data, count, error } = await q.order("happened_at", { ascending: false, nullsFirst: false }).order("created_at", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw new HttpError("Não foi possível listar as reuniões.", 500);
    return { meetings: data ?? [], total: count ?? 0, page_size: PAGE };
  }

  async function get(ctx: Ctx, raw: unknown) {
    const { id } = parse(IdIn, raw);
    const row = await loadRow(ctx, id);
    const [{ data: lead }, { data: deal }] = await Promise.all([
      row.lead_id ? sb.from("lia_attendances").select("id, nome, email, cidade, uf").eq("id", row.lead_id).maybeSingle() : Promise.resolve({ data: null }),
      row.deal_id ? sb.from("deals").select("id, deal_title, pipeline_id, pipeline_name, stage_name, status").eq("id", row.deal_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    return { meeting: { ...row, lead, deal } };
  }

  async function importOne(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(ImportIn, raw);
    const transcript = input.transcript.replace(/\r\n/g, "\n").trim();
    const { lead, deal, seller } = await resolveLink(input);
    const ref = await sha256(transcript);
    const { data, error } = await sb.from("crm_ri_meetings").insert({
      source: "upload", source_ref: ref, title: input.title, happened_at: input.happened_at ?? null, transcript,
      lead_id: lead?.id ?? deal?.lead_id ?? null, deal_id: deal?.id ?? null, team_member_id: seller?.id ?? null, seller_name: seller?.nome_completo ?? null, client_name: lead?.nome ?? null,
      link_status: lead && seller ? "confirmado" : "pendente", created_by: ctx.displayName,
    }).select(LIST_COLS).single();
    if (error) {
      if (error.code === "23505") throw new HttpError("Esta transcrição já foi importada.", 409);
      throw new HttpError("Não foi possível importar a transcrição.", 500);
    }
    return { meeting: data };
  }

  /** Traz o que o sistema já tem: reuniões do Meet analisadas (timeline) e as transcrições históricas guardadas na Product RAG V3. */
  async function importExisting(ctx: Ctx) {
    admin(ctx);
    const started = Date.now();
    const { data: have } = await sb.from("crm_ri_meetings").select("source, source_ref").in("source", ["meet", "historico"]).limit(5000);
    const known = new Set((have ?? []).map((r: any) => `${r.source}:${r.source_ref}`));
    let meet = 0, hist = 0, remaining = 0;
    const { data: evs } = await sb.from("lead_activity_log").select("id, lead_id, event_timestamp, event_data").eq("event_type", "reuniao_analisada").order("event_timestamp", { ascending: false }).limit(500);
    for (const e of evs ?? []) {
      const d = (e.event_data ?? {}) as Record<string, any>;
      const ref = String(d.dedupe_key ?? e.id);
      const transcript = typeof d.notes_text === "string" ? d.notes_text.trim() : "";
      if (known.has(`meet:${ref}`) || transcript.length < RI_MIN_CHARS) continue;
      const { error } = await sb.from("crm_ri_meetings").insert({
        source: "meet", source_ref: ref, title: String(d.title ?? "Reunião do Meet").slice(0, 200), happened_at: d.scheduled_start ?? e.event_timestamp, transcript: transcript.slice(0, RI_MAX_CHARS),
        lead_id: e.lead_id, deal_id: z.string().uuid().safeParse(d.crm_deal_uuid).success ? d.crm_deal_uuid : null,
        team_member_id: z.string().uuid().safeParse(d.seller_team_member_id).success ? d.seller_team_member_id : null,
        seller_name: d.seller_name ?? null, client_name: d.lead_name ?? null, link_status: e.lead_id && d.seller_team_member_id ? "confirmado" : "sugerido", created_by: ctx.displayName,
      });
      if (!error) meet++;
    }
    const { data: srcs } = await sb.from("rag_v3_sources").select("id, metadata, created_at").eq("source_type", "transcricao_vendas").eq("active", true).order("created_at").limit(2000);
    const todo = (srcs ?? []).filter((s: any) => !known.has(`historico:${s.id}`));
    for (let i = 0; i < todo.length; i += 25) {
      if (Date.now() - started > 45_000) { remaining = todo.length - i; break; }
      const batch = todo.slice(i, i + 25);
      const { data: chunks } = await sb.from("rag_v3_chunks").select("source_id, chunk_index, chunk_text").in("source_id", batch.map((s: any) => s.id)).eq("active", true).order("chunk_index").limit(5000);
      const rows = batch.map((s: any) => {
        const transcript = (chunks ?? []).filter((c: any) => c.source_id === s.id).map((c: any) => c.chunk_text).join("\n").trim();
        const idx = s.metadata?.idx;
        return transcript.length < RI_MIN_CHARS ? null : { source: "historico", source_ref: s.id, title: `Transcrição histórica${idx != null ? ` nº ${idx}` : ""}`, transcript: transcript.slice(0, RI_MAX_CHARS), created_by: ctx.displayName };
      }).filter(Boolean);
      if (rows.length) { const { error } = await sb.from("crm_ri_meetings").upsert(rows, { onConflict: "source,source_ref", ignoreDuplicates: true }); if (!error) hist += rows.length; }
    }
    return { imported: { meet, historico: hist }, remaining };
  }

  async function leadSearch(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const { q } = parse(SearchIn, raw);
    const term = q.replace(/[%,()]/g, " ").trim();
    const digits = term.replace(/\D/g, "");
    const ors = [`nome.ilike.%${term}%`, `email.ilike.%${term}%`];
    if (digits.length >= 6) ors.push(`telefone_normalized.ilike.%${digits}%`);
    const { data: leads } = await sb.from("lia_attendances").select("id, nome, email, cidade, uf").is("merged_into", null).or(ors.join(",")).order("updated_at", { ascending: false }).limit(8);
    const ids = (leads ?? []).map((l: any) => l.id);
    const { data: deals } = ids.length ? await sb.from("deals").select("id, lead_id, deal_title, pipeline_name, stage_name, status, owner_name, piperun_created_at").in("lead_id", ids).order("piperun_created_at", { ascending: false }).limit(60) : { data: [] };
    return { leads: (leads ?? []).map((l: any) => ({ ...l, deals: (deals ?? []).filter((d: any) => d.lead_id === l.id).slice(0, 6) })) };
  }

  async function link(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(LinkIn, raw);
    await loadRow(ctx, input.id, "id");
    const { lead, deal, seller } = await resolveLink(input);
    const patch: Record<string, unknown> = { lead_id: lead?.id ?? null, deal_id: deal?.id ?? null, link_status: lead ? "confirmado" : "pendente" };
    if (lead) patch.client_name = lead.nome;
    if (seller) { patch.team_member_id = seller.id; patch.seller_name = seller.nome_completo; }
    const { data, error } = await sb.from("crm_ri_meetings").update(patch).eq("id", input.id).select(LIST_COLS).single();
    if (error) throw new HttpError("Não foi possível salvar o vínculo.", 500);
    return { meeting: data };
  }

  async function ask(instructions: string, input: string, name: string, schema: unknown) {
    const stream = await streamResponse({ model: RI_MODEL, reasoning: { effort: "low" }, instructions, input, text: { format: { type: "json_schema", name, strict: true, schema: schema as any } } });
    let text = "";
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") text += event.delta;
      else if (event.type === "response.refusal.delta") throw new HttpError("A IA recusou analisar esta transcrição.", 422);
    }
    return JSON.parse(text);
  }

  /** Consulta efetiva à Product RAG V3: busca oficial por assunto + regras de governança das entidades encontradas. */
  async function consultRag(queries: string[]) {
    const hits: RagHit[] = [], sourceIds = new Set<string>();
    await Promise.all(queries.slice(0, 8).map(async (query) => {
      const { data, error } = await sb.rpc("rag_v3_exact_search", { query_text: query, match_count: 6, filter_language: "pt", min_authority: 30 });
      if (error) { console.warn("[revenue-intel] rag", error.message); return; }
      for (const r of data ?? []) { hits.push({ title: r.title, source_type: r.source_type, text: r.chunk_text, authority: r.authority_level ?? 0, query }); sourceIds.add(r.source_id); }
    }));
    let rules: string[] = [];
    if (sourceIds.size) {
      const { data: ents } = await sb.from("rag_v3_source_entities").select("entity_id").in("source_id", [...sourceIds]).limit(200);
      const ids = [...new Set((ents ?? []).map((e: any) => e.entity_id))].slice(0, 40);
      const [{ data: byEntity }, { data: global }] = await Promise.all([
        ids.length ? sb.from("rag_v3_rules").select("rule_text, priority").in("entity_id", ids).eq("active", true).order("priority", { ascending: false }).limit(20) : Promise.resolve({ data: [] }),
        sb.from("rag_v3_rules").select("rule_text").eq("scope_type", "global").eq("active", true).in("rule_type", ["block", "warn"]).limit(6),
      ]);
      rules = [...(global ?? []), ...(byEntity ?? [])].map((r: any) => String(r.rule_text ?? ""));
    }
    return ragContext(hits, rules);
  }

  async function crmContext(row: any) {
    const out: string[] = [];
    if (row.lead_id) {
      const { data: l } = await sb.from("lia_attendances").select("nome, cidade, uf, area_atuacao, especialidade, produto_interesse, produto_interesse_auto, equip_scanner, equip_impressora").eq("id", row.lead_id).is("merged_into", null).maybeSingle();
      if (l) out.push(`Cliente: ${l.nome ?? "—"} · ${[l.cidade, l.uf].filter(Boolean).join("/") || "cidade não informada"} · área: ${l.area_atuacao ?? "—"} · especialidade: ${l.especialidade ?? "—"} · interesse registrado: ${l.produto_interesse ?? l.produto_interesse_auto ?? "—"} · scanner: ${l.equip_scanner ?? "—"} · impressora: ${l.equip_impressora ?? "—"}`);
    }
    if (row.deal_id) {
      const { data: d } = await sb.from("deals").select("deal_title, pipeline_name, stage_name, status, product").eq("id", row.deal_id).maybeSingle();
      if (d) out.push(`Negócio: ${d.deal_title ?? "—"} · ${d.pipeline_name ?? ""} / ${d.stage_name ?? ""} · situação: ${d.status ?? "—"} · produto: ${d.product ?? "—"}`);
    }
    return out.join("\n");
  }

  async function analyze(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const { id } = parse(IdIn, raw);
    const row = await loadRow(ctx, id);
    // Trava: só uma análise por reunião de cada vez (uma análise presa há mais de 10 min pode ser refeita).
    const stale = new Date(Date.now() - 10 * 60_000).toISOString();
    const { data: claimed } = await sb.from("crm_ri_meetings").update({ status: "analisando", error: null }).eq("id", id).or(`status.neq.analisando,updated_at.lt."${stale}"`).select("id");
    if (!claimed?.length) throw new HttpError("Esta reunião já está sendo analisada.", 409);
    try {
      const transcript = String(row.transcript).slice(0, RI_MODEL_CHARS);
      const topics = await ask(RI_TOPICS_PROMPT, transcript, "ri_topics", RI_TOPICS_SCHEMA);
      const queries = (Array.isArray(topics?.consultas) ? topics.consultas : []).map((q: unknown) => String(q).trim()).filter((q: string) => q.length >= 3);
      const rag = await consultRag(queries);
      const cliente = row.client_name || String(topics?.cliente_nome ?? ""), vendedor = row.seller_name || String(topics?.vendedor_nome ?? "");
      const analysis = normalizeAnalysis(await ask(analysisPrompt({ cliente, vendedor, rag: rag.text, contexto: await crmContext(row) }), transcript, "ri_analysis", RI_ANALYSIS_SCHEMA));
      const patch: Record<string, unknown> = {
        status: "analisada", analysis, lead_score: analysis.lead.score, seller_score: analysis.vendedor.score, interest: analysis.lead.temperatura,
        rag_sources: { consultas: queries, fontes: rag.sources }, model: RI_MODEL, analyzed_at: new Date().toISOString(), error: null,
        client_name: row.client_name || analysis.cliente_nome || null,
      };
      if (!row.team_member_id) {
        const m = matchSeller(analysis.vendedor_nome, await team());
        if (m) { patch.team_member_id = m.id; patch.seller_name = m.nome_completo; if (row.link_status === "pendente") patch.link_status = "sugerido"; }
        else if (!row.seller_name && analysis.vendedor_nome) patch.seller_name = analysis.vendedor_nome;
      }
      const { data: saved, error } = await sb.from("crm_ri_meetings").update(patch).eq("id", id).select(LIST_COLS).single();
      if (error) throw new Error(error.message);
      if (row.deal_id && row.link_status === "confirmado") {
        const { data: deal } = await sb.from("deals").select("id, piperun_deal_id, lead_id, deal_title").eq("id", row.deal_id).maybeSingle();
        if (deal) await logTimeline(deal, "crm_ri_analysis", id, { title: row.title, lead_score: analysis.lead.score, temperatura: analysis.lead.temperatura, seller_score: analysis.vendedor.score, resumo: analysis.resumo.slice(0, 600), proximo_passo: analysis.proximo_passo, ri_meeting_id: id }, ctx);
      }
      return { meeting: saved, rag_sources: rag.sources.length };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha na análise.";
      await sb.from("crm_ri_meetings").update({ status: "erro", error: msg.slice(0, 500) }).eq("id", id);
      aiFail(e);
    }
  }

  return {
    ri_overview: (ctx: Ctx) => overview(ctx), ri_list: list, ri_get: get, ri_import: importOne, ri_import_existing: (ctx: Ctx) => importExisting(ctx),
    ri_lead_search: leadSearch, ri_link: link, ri_analyze: analyze,
  } as Record<string, (ctx: any, data: unknown) => Promise<unknown>>;
}
