// Revenue Intelligence do CRM — ações (banco, Product RAG V3 e IA), motor v2.
// A tabela `crm_ri_meetings` é só do servidor: administrador vê tudo, vendedor só as próprias reuniões.
// deno-lint-ignore-file no-explicit-any
import { z } from "npm:zod@3.23.8";
import { streamResponse } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import {
  ELIGIBLE_STATUS, PORTFOLIO_CATEGORIES, RI_BUYER_SCHEMA, RI_ENGINE_VERSION, RI_FRAGMENT_CHARS, RI_LABELS, RI_MAX_CHARS, RI_MIN_CHARS, RI_MODEL, RI_MODEL_CHARS, RI_SELLER_SCHEMA, RI_TRIAGE_PROMPT, RI_TRIAGE_SCHEMA,
  buildAnalysis, buyerPrompt, matchEntities, matchSeller, meetingOutcome, normName, qualityGate, ragContext, sellerPrompt, type RagClaim, type RagHit,
} from "./revenue-intel.ts";
import { record, riAggregate, type RiRow } from "./revenue-intel-dashboard.ts";
import { contextStatus, formSnapshotText, patchMeetingMetadata, reconstructMetadata, riMeetKnown, riMeetRow } from "../_shared/meeting-metadata.ts";
import { RI_AUTO_KEY, autoAfter, autoBudget, autoConfig, autoEligible, autoSpend, type AutoConfig } from "./revenue-intel-auto.ts";
import { KNOWLEDGE_TYPES, canMove, editRec, knowledgeCandidates, marketingNeeds, mergeRec, playbookCandidates, rollbackRec, sdrIndicators, type RecItem, type RecRow } from "./revenue-intel-learning.ts";
import { CONTENT_VERDICTS, RAG_TYPES } from "./revenue-intel-knowledge.ts";
import { isHomologRecord } from "./revenue-intel-homolog.ts";
import { homologActions } from "./revenue-intel-homolog-actions.ts";
import { saveMetadataFile } from "../_shared/meeting-metadata-drive.ts";

type Ctx = { userId: string; tm: { id: string; nome_completo: string } | null; actor: { isAdmin: boolean }; displayName: string; service?: boolean };
/** Identidade da rotina automática (só o servidor chega aqui, com a chave de serviço). */
export const RI_SYSTEM_CTX: Ctx = { userId: "", tm: null, actor: { isAdmin: true }, displayName: "Análise automática", service: true };
type Deps = {
  sb: any;
  HttpError: new (msg: string, status?: number) => Error;
  parse: <T>(schema: z.ZodType<T>, data: unknown) => T;
  aiFail: (e: unknown) => never;
  logTimeline: (deal: any, type: string, key: string, data: Record<string, unknown>, ctx: any) => Promise<void>;
};

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const OverviewIn = z.object({ from: day.optional().nullable(), to: day.optional().nullable(), seller: uuid.optional().nullable(), categoria: z.enum([...PORTFOLIO_CATEGORIES, "Outra"]).optional().nullable(), produto: z.string().trim().max(80).optional().nullable(), resultado: z.enum(["ganho", "perdido", "aberto", "sem_vinculo"]).optional().nullable(), especialidade: z.string().trim().max(120).optional().nullable(), uf: z.string().trim().max(4).optional().nullable(), origem: z.string().trim().max(200).optional().nullable() }).optional();
const AutoSetIn = z.object({ enabled: z.boolean(), daily_limit: z.number().int().min(1).max(50).optional(), max_attempts: z.number().int().min(1).max(5).optional() });
const REC_KINDS = ["playbook", "marketing", "knowledge"] as const;
const RecListIn = z.object({ kind: z.enum(REC_KINDS) });
const RecSaveIn = z.object({ id: uuid, title: z.string().trim().min(3).max(200).optional(), classification: z.string().trim().max(60).nullable().optional(), payload: z.record(z.string().max(40), z.union([z.string().max(2000), z.null()])).optional() });
const RecMoveIn = z.object({ id: uuid, status: z.enum(["rascunho", "aprovada", "publicada", "arquivada", "rejeitada"]) });
/** Campos de texto que a equipe pode editar em cada tipo de recomendação. */
const REC_EDITABLE: Record<string, string[]> = { playbook: ["lacuna", "pergunta_atual", "pergunta_sugerida", "contexto", "beneficio"], marketing: ["necessidade", "observacao"], knowledge: ["texto", "justificativa", "observacao", "texto_validado", "fonte", "conflito_resolvido"] };
const IdIn = z.object({ id: uuid });
const AnalyzeIn = z.object({ id: uuid, batch: z.boolean().optional() });
const ReviewIn = z.object({ id: uuid, status: z.enum(["pendente", "aprovada", "reprovada"]), note: z.string().trim().max(1000).optional().nullable() });
const ImportIn = z.object({
  title: z.string().trim().min(3).max(200), happened_at: z.string().datetime().optional().nullable(),
  transcript: z.string().min(RI_MIN_CHARS, "A transcrição está curta demais.").max(RI_MAX_CHARS, "A transcrição passa do limite de 400 mil caracteres."),
  lead_id: uuid.optional().nullable(), deal_id: uuid.optional().nullable(), team_member_id: uuid.optional().nullable(),
});
const LinkIn = z.object({ id: uuid, lead_id: uuid.nullable(), deal_id: uuid.optional().nullable(), team_member_id: uuid.optional().nullable() });
const SearchIn = z.object({ q: z.string().trim().min(3).max(120) });

const LIST_COLS = "id, source, title, happened_at, lead_id, deal_id, team_member_id, seller_name, client_name, link_status, status, lead_score, seller_score, interest, analyzed_at, error, created_at, meeting_type, eligible, engine_version, review_status, chars";
const ROW_COLS = LIST_COLS + ", content_hash, analysis, metadata";
const uniq = (xs: Array<string | null | undefined>) => [...new Set(xs.map((x) => String(x ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")).slice(0, 200);
const chunk = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

async function sha256(text: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function revenueIntelActions({ sb, HttpError, parse, aiFail, logTimeline }: Deps) {
  const admin = (ctx: Ctx) => { if (!ctx.actor.isAdmin) throw new HttpError("Somente administradores fazem isto no Revenue Intelligence.", 403); };
  /** Vendedor só enxerga as reuniões vinculadas a ele. */
  const scoped = (ctx: Ctx, q: any) => ctx.actor.isAdmin ? q : q.eq("team_member_id", ctx.tm?.id ?? "00000000-0000-0000-0000-000000000000");
  const team = async () => ((await sb.from("team_members").select("id, nome_completo, piperun_owner_id").eq("ativo", true).order("nome_completo")).data ?? []) as Array<{ id: string; nome_completo: string; piperun_owner_id: string | null }>;

  /** Indicadores comerciais nunca incluem registros de homologação. */
  const prod = (rows: RiRow[]) => rows.filter((r) => !isHomologRecord(r));
  // deno-lint-ignore prefer-const
  let H: ReturnType<typeof homologActions>;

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

  /** Reuniões do escopo com o resultado comercial real do CRM (negócio vinculado ou negócios do cliente depois da reunião). */
  async function loadRows(ctx: Ctx): Promise<RiRow[]> {
    const { data, error } = await scoped(ctx, sb.from("crm_ri_meetings").select(ROW_COLS)).order("happened_at", { ascending: false, nullsFirst: false }).limit(3000);
    if (error) throw new HttpError("Não foi possível carregar o Revenue Intelligence.", 500);
    const rows = (data ?? []) as any[];
    const dealIds = [...new Set(rows.map((r) => r.deal_id).filter(Boolean))], leadIds = [...new Set(rows.map((r) => r.lead_id).filter(Boolean))];
    const [linked, leadDeals, leads] = await Promise.all([
      Promise.all(chunk(dealIds, 150).map((ids) => sb.from("deals").select("id, status, pipeline_id, loss_reason, origin_name").in("id", ids))).then((rs) => rs.flatMap((r: any) => r.data ?? [])),
      Promise.all(chunk(leadIds, 150).map((ids) => sb.from("deals").select("lead_id, status, closed_at, piperun_created_at, loss_reason").in("lead_id", ids).eq("is_deleted", false).limit(2000))).then((rs) => rs.flatMap((r: any) => r.data ?? [])),
      Promise.all(chunk(leadIds, 150).map((ids) => sb.from("lia_attendances").select("id, area_atuacao, especialidade, uf").in("id", ids).is("merged_into", null))).then((rs) => rs.flatMap((r: any) => r.data ?? [])),
    ]);
    const dealById = new Map(linked.map((d: any) => [d.id, d])), perfil = new Map(leads.map((l: any) => [l.id, l.area_atuacao])), leadById = new Map(leads.map((l: any) => [l.id, l]));
    return rows.map((r) => {
      const d: any = r.deal_id ? dealById.get(r.deal_id) ?? null : null;
      const mine = r.lead_id ? leadDeals.filter((x: any) => x.lead_id === r.lead_id) : [];
      const outcome = meetingOutcome(r.happened_at, d, mine.map((x: any) => ({ status: x.status, closed_at: x.closed_at, created_at: x.piperun_created_at })));
      return { ...r, chars: r.chars ?? 0, pipeline_id: d?.pipeline_id ?? null, outcome, loss_reason: d?.loss_reason ?? (outcome === "perdido" ? mine.find((x: any) => x.loss_reason)?.loss_reason ?? null : null), perfil: (r.lead_id && perfil.get(r.lead_id)) || null,
        especialidade: (r.lead_id && (leadById.get(r.lead_id) as any)?.especialidade) || null, uf: (r.lead_id && (leadById.get(r.lead_id) as any)?.uf) || null, origem: d?.origin_name ?? r.metadata?.identificacao?.origem_conversao ?? null } as RiRow;
    });
  }

  async function overview(ctx: Ctx, raw: unknown) {
    const f = parse(OverviewIn, raw ?? {}) ?? {};
    const all = await loadRows(ctx);
    const term = normName(f.produto);
    const filtered = all.filter((r) => {
      // Registros de homologação ficam fora dos indicadores comerciais.
      if (isHomologRecord(r)) return false;
      if (f.from && !(r.happened_at && r.happened_at.slice(0, 10) >= f.from)) return false;
      if (f.to && !(r.happened_at && r.happened_at.slice(0, 10) <= f.to)) return false;
      if (f.seller && r.team_member_id !== f.seller) return false;
      if (f.resultado && r.outcome !== f.resultado) return false;
      if (f.especialidade && normName(r.especialidade) !== normName(f.especialidade)) return false;
      if (f.uf && String(r.uf ?? "").toUpperCase() !== f.uf.toUpperCase()) return false;
      if (f.origem && normName(r.origem) !== normName(f.origem)) return false;
      const prods = r.analysis?.portfolio?.produtos ?? [];
      if (f.categoria && !prods.some((p) => p.categoria === f.categoria && ELIGIBLE_STATUS.includes(p.status))) return false;
      if (term && !normName([r.analysis?.interesse_original, ...(r.analysis?.interesse_ampliado ?? []), ...prods.filter((p) => p.status === "interesse_confirmado").map((p) => p.produto)].join(" ")).includes(term)) return false;
      return true;
    });
    const dash = riAggregate(filtered);
    return {
      me: { is_admin: ctx.actor.isAdmin, name: ctx.displayName }, labels: RI_LABELS, categorias: [...PORTFOLIO_CATEGORIES, "Outra"],
      // Cobertura do processamento é sempre do conjunto inteiro, sem os filtros da tela.
      ...dash, processamento: riAggregate(all).processamento, qualidade: qualityGate(all),
      registros: (ctx.actor.isAdmin ? all : filtered).map(record), filtrados: filtered.map((r) => r.id),
      sellers: ctx.actor.isAdmin ? (await team()).map((t) => ({ id: t.id, nome: t.nome_completo })) : [],
      // Opções dos filtros: só o que existe nas reuniões do escopo.
      filtros: { especialidades: uniq(all.map((r) => r.especialidade)), ufs: uniq(all.map((r) => r.uf?.toUpperCase())), origens: uniq(all.map((r) => r.origem)) },
    };
  }

  async function get(ctx: Ctx, raw: unknown) {
    const { id } = parse(IdIn, raw);
    const row = await loadRow(ctx, id);
    const [{ data: lead }, { data: deal }] = await Promise.all([
      row.lead_id ? sb.from("lia_attendances").select("id, nome, email, cidade, uf").eq("id", row.lead_id).is("merged_into", null).maybeSingle() : Promise.resolve({ data: null }),
      row.deal_id ? sb.from("deals").select("id, deal_title, pipeline_id, pipeline_name, stage_name, status").eq("id", row.deal_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    const history = (Array.isArray(row.analysis_history) ? row.analysis_history : []).map((h: any) => ({ versao: h.versao ?? 1, model: h.model ?? null, analyzed_at: h.analyzed_at ?? null, lead_score: h.lead_score ?? null, seller_score: h.seller_score ?? null }));
    const { analysis_history: _h, ...rest } = row;
    return { meeting: { ...rest, history, lead, deal, contexto: contextStatus(row) }, labels: RI_LABELS };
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
    const { data: have } = await sb.from("crm_ri_meetings").select("source, source_ref, happened_at").in("source", ["meet", "historico"]).limit(5000);
    const known = new Set((have ?? []).map((r: any) => `${r.source}:${r.source_ref}`));
    const meetKnown = riMeetKnown((have ?? []).filter((r: any) => r.source === "meet"));
    let meet = 0, hist = 0, remaining = 0;
    const { data: evs } = await sb.from("lead_activity_log").select("id, lead_id, event_timestamp, event_data").eq("event_type", "reuniao_analisada").order("event_timestamp", { ascending: false }).limit(500);
    // Ficha da reunião (identificadores e briefing pré-reunião), guardada na linha do agendamento do CRM.
    const acts = (evs ?? []).map((e: any) => e.event_data?.crm_activity_id).filter(Boolean).map((id: string) => `meet:crm:${id}`);
    const metaBy = new Map<string, any>();
    for (const part of chunk(acts, 100)) {
      const { data: st } = await sb.from("lead_activity_log").select("dedupe_hash, event_data").eq("event_type", "reuniao_agendada").in("dedupe_hash", part);
      for (const r of st ?? []) if (r.event_data?.metadata) metaBy.set(String(r.dedupe_hash).replace("meet:crm:", ""), r.event_data.metadata);
    }
    for (const e of evs ?? []) {
      const d = (e.event_data ?? {}) as Record<string, any>;
      if (meetKnown(d, e.id, d.scheduled_start ?? e.event_timestamp)) continue;
      const row = riMeetRow(e as any, { minChars: RI_MIN_CHARS, maxChars: RI_MAX_CHARS, createdBy: ctx.displayName, metadata: metaBy.get(String(d.crm_activity_id ?? "")) ?? null });
      if (!row) continue;
      const { error } = await sb.from("crm_ri_meetings").insert(row);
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


  /** Revisão de qualidade: o administrador aprova ou reprova a análise; as aprovações liberam o processamento em lote. */
  async function review(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(ReviewIn, raw);
    const row = await loadRow(ctx, input.id, "id, status, engine_version");
    if (row.status !== "analisada" || row.engine_version < RI_ENGINE_VERSION) throw new HttpError("Só análises feitas pelo motor atual podem ser revisadas.", 409);
    const { error } = await sb.from("crm_ri_meetings").update({ review_status: input.status, review_note: input.note ?? null, reviewed_by: input.status === "pendente" ? null : ctx.displayName, reviewed_at: input.status === "pendente" ? null : new Date().toISOString() }).eq("id", input.id);
    if (error) throw new HttpError("Não foi possível salvar a revisão.", 500);
    return { ok: true };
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

  /** Consulta efetiva à Product RAG V3: entidades e apelidos dos produtos citados, seus fatos, relações, regras e conflitos, mais a busca nos documentos por assunto. */
  async function consultRag(queries: string[], products: string[]) {
    const [{ data: ents }, { data: aliases }] = await Promise.all([
      sb.from("rag_v3_entities").select("id, entity_type, canonical_name").eq("active", true).limit(3000),
      sb.from("rag_v3_entity_aliases").select("entity_id, alias").limit(5000),
    ]);
    const entities = matchEntities(products, ents ?? [], aliases ?? []).slice(0, 14);
    const ids = entities.map((e) => e.id), name = new Map<string, string>((ents ?? []).map((e: any) => [e.id as string, String(e.canonical_name)]));
    const hits: RagHit[] = [];
    const search = [...new Set([...queries, ...entities.map((e) => e.canonical_name)])].slice(0, 16);
    const [claims, relations, rules, globalRules, conflicts] = await Promise.all([
      ids.length ? sb.from("rag_v3_claims").select("subject_entity_id, predicate, object_text, numeric_value, unit, validation_status, effective_to").in("subject_entity_id", ids).eq("active", true).limit(500) : { data: [] },
      ids.length ? sb.from("rag_v3_relations").select("subject_entity_id, relation_type, object_entity_id, object_text").in("subject_entity_id", ids).eq("active", true).in("relation_type", ["requires", "must_not_confuse", "belongs_to"]).limit(300) : { data: [] },
      ids.length ? sb.from("rag_v3_rules").select("entity_id, rule_type, rule_text, priority").in("entity_id", ids).eq("active", true).order("priority", { ascending: false }).limit(40) : { data: [] },
      sb.from("rag_v3_rules").select("rule_type, rule_text").eq("scope_type", "global").eq("active", true).in("rule_type", ["block", "warn", "abstain", "require_source"]).limit(8),
      ids.length ? sb.from("rag_v3_conflicts").select("entity_id, status, resolution_note").in("entity_id", ids).limit(40) : { data: [] },
      ...search.map(async (query) => {
        const { data, error } = await sb.rpc("rag_v3_exact_search", { query_text: query, match_count: 5, filter_language: "pt", min_authority: 30 });
        if (error) { console.warn("[revenue-intel] rag", error.message); return; }
        for (const r of data ?? []) hits.push({ title: r.title, source_type: r.source_type, text: r.chunk_text, authority: r.authority_level ?? 0, query });
      }),
    ]) as any[];
    const now = Date.now();
    return ragContext({
      queries: search, products, entities,
      claims: (claims.data ?? []).map((c: any): RagClaim => ({ entity: name.get(c.subject_entity_id) ?? "", predicate: String(c.predicate ?? ""), value: String(c.object_text ?? (c.numeric_value != null ? `${c.numeric_value} ${c.unit ?? ""}`.trim() : "")).slice(0, 300), status: String(c.validation_status ?? ""), expired: !!c.effective_to && Date.parse(c.effective_to) < now })).filter((c: RagClaim) => c.entity && c.value),
      relations: (relations.data ?? []).map((r: any) => ({ entity: name.get(r.subject_entity_id) ?? "", type: r.relation_type, object: name.get(r.object_entity_id) ?? String(r.object_text ?? "") })).filter((r: any) => r.entity && r.object),
      rules: [...(globalRules.data ?? []).map((r: any) => ({ entity: null, type: r.rule_type, text: String(r.rule_text ?? "") })), ...(rules.data ?? []).map((r: any) => ({ entity: name.get(r.entity_id) ?? null, type: r.rule_type, text: String(r.rule_text ?? "") }))],
      conflicts: (conflicts.data ?? []).map((c: any) => ({ entity: name.get(c.entity_id) ?? "", status: String(c.status ?? ""), note: String(c.resolution_note ?? "").slice(0, 300) })).filter((c: any) => c.entity),
      hits,
    });
  }

  /** O que o CRM já sabe do cliente: cadastro, negócio, propostas, compras e oportunidades abertas (para não duplicar). */
  async function crmContext(row: any) {
    const out: string[] = [], open: string[] = [];
    if (row.lead_id) {
      const [{ data: l }, { data: opps }, { data: deals }] = await Promise.all([
        sb.from("lia_attendances").select("nome, cidade, uf, area_atuacao, especialidade, produto_interesse, produto_interesse_auto, equip_scanner, equip_impressora, origem_campanha").eq("id", row.lead_id).is("merged_into", null).maybeSingle(),
        sb.from("lead_opportunities").select("product_name, opportunity_type").eq("lead_id", row.lead_id).in("status", ["aberta", "em_andamento"]).limit(40),
        sb.from("deals").select("id, status").eq("lead_id", row.lead_id).eq("is_deleted", false).limit(60),
      ]);
      if (l) out.push(`Cliente: ${l.nome ?? "—"} · ${[l.cidade, l.uf].filter(Boolean).join("/") || "cidade não informada"} · área: ${l.area_atuacao ?? "—"} · especialidade: ${l.especialidade ?? "—"} · interesse registrado: ${l.produto_interesse ?? l.produto_interesse_auto ?? "—"} · scanner: ${l.equip_scanner ?? "—"} · impressora: ${l.equip_impressora ?? "—"} · campanha: ${l.origem_campanha ?? "—"}`);
      for (const o of opps ?? []) if (o.product_name) open.push(String(o.product_name));
      if (open.length) out.push(`Oportunidades já abertas no CRM: ${[...new Set(open)].slice(0, 20).join("; ")}`);
      const wonIds = (deals ?? []).filter((d: any) => /ganh|won/i.test(String(d.status ?? ""))).map((d: any) => d.id);
      if (wonIds.length) {
        const { data: items } = await sb.from("deal_items").select("product_name, nome_produto").in("deal_id", wonIds.slice(0, 40)).limit(200);
        const bought = [...new Set((items ?? []).map((i: any) => String(i.product_name ?? i.nome_produto ?? "").trim()).filter(Boolean))].slice(0, 40);
        if (bought.length) out.push(`Histórico de compras (negócios ganhos): ${bought.join("; ")}`);
      }
    }
    if (row.deal_id) {
      const [{ data: d }, { data: props }] = await Promise.all([
        sb.from("deals").select("deal_title, pipeline_name, stage_name, status, product, origin_name, loss_reason").eq("id", row.deal_id).maybeSingle(),
        sb.from("crm_proposals").select("number, status, items").eq("deal_id", row.deal_id).order("created_at", { ascending: false }).limit(3),
      ]);
      if (d) out.push(`Negócio: ${d.deal_title ?? "—"} · ${d.pipeline_name ?? ""} / ${d.stage_name ?? ""} · situação: ${d.status ?? "—"} · produto: ${d.product ?? "—"} · origem: ${d.origin_name ?? "—"}${d.loss_reason ? ` · motivo de perda: ${d.loss_reason}` : ""}`);
      for (const p of props ?? []) {
        const names = (Array.isArray(p.items) ? p.items : []).map((i: any) => String(i?.name ?? i?.product ?? i?.product_name ?? i?.title ?? "").trim()).filter(Boolean).slice(0, 20);
        if (names.length) out.push(`Proposta ${p.number ?? ""} (${p.status ?? "—"}): ${names.join("; ")}`);
      }
    }
    return { text: out.join("\n"), open };
  }

  async function analyze(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const { id, batch } = parse(AnalyzeIn, raw);
    return await analyzeCore(ctx, id, !!batch);
  }
  /** A análise do Revenue Intelligence (única): usada pelo botão do administrador e pela fila automática. */
  async function analyzeCore(ctx: Ctx, id: string, batch: boolean, opts: { homolog?: boolean } = {}) {
    const row = await loadRow(ctx, id);
    if (String(row.transcript).length < RI_FRAGMENT_CHARS) throw new HttpError("Este texto é um trecho curto (menos de 3 mil caracteres), não uma reunião completa. Trechos não são analisados.", 422);
    const { data: gateRows } = await sb.from("crm_ri_meetings").select("engine_version, status, review_status, eligible, team_member_id").limit(5000);
    const gate = qualityGate(gateRows ?? []);
    if (batch && !gate.liberado) throw new HttpError("O processamento em lote só é liberado depois de aprovar 5 reuniões comerciais (de pelo menos 2 vendedores) e 1 não comercial.", 409);
    const reanalysis = row.status === "analisada" && row.engine_version >= RI_ENGINE_VERSION && row.review_status === "pendente";
    if (!gate.pode_analisar && !reanalysis && !opts.homolog) throw new HttpError("Há muitas análises aguardando revisão. Aprove ou reprove as já feitas antes de analisar mais.", 409);
    // Trava: só uma análise por reunião de cada vez (uma análise presa há mais de 10 min pode ser refeita).
    const stale = new Date(Date.now() - 10 * 60_000).toISOString();
    const { data: claimed } = await sb.from("crm_ri_meetings").update({ status: "analisando", error: null }).eq("id", id).or(`status.neq.analisando,updated_at.lt."${stale}"`).select("id");
    if (!claimed?.length) throw new HttpError("Esta reunião já está sendo analisada.", 409);
    try {
      const transcript = String(row.transcript).slice(0, RI_MODEL_CHARS);
      const triage = await ask(RI_TRIAGE_PROMPT, transcript, "ri_triage", RI_TRIAGE_SCHEMA);
      const clean = (v: unknown, max: number) => (Array.isArray(v) ? v : []).map((q: unknown) => String(q).trim()).filter((q: string) => q.length >= 3).slice(0, max);
      const queries = clean(triage?.consultas, 10), products = clean(triage?.produtos_citados, 20);
      const cliente = row.client_name || String(triage?.cliente_nome ?? ""), vendedor = row.seller_name || String(triage?.vendedor_nome ?? "");
      let analysis, audit: unknown = null;
      const probe = buildAnalysis(triage, null, null, transcript);
      if (probe.elegivel) {
        const [rag, crm] = await Promise.all([consultRag(queries, products), crmContext(row)]);
        // Fotografia pré-reunião guardada na ficha (nunca reescrita depois da reunião).
        const q = row.metadata?.qualificacao ?? null;
        // Só o que estava registrado no agendamento: resumo do SDR e respostas do formulário daquele momento.
        const formText = formSnapshotText(q?.respostas_formulario);
        const briefing = q?.briefing_comercial || formText ? [`Produto de interesse registrado: ${row.metadata?.produto?.principal ?? "não informado"}`, q?.briefing_comercial ? String(q.briefing_comercial) : "O SDR não registrou resumo da conversa.", formText].filter(Boolean).join("\n").slice(0, 10000) : "";
        const pc = { cliente, vendedor, tipo: RI_LABELS.tipo[probe.tipo], contexto: crm.text, rag: "", briefing };
        // A base técnica só entra na avaliação técnica e de portfólio; a leitura do cliente usa só a reunião e o CRM.
        const [a, b] = await Promise.all([ask(buyerPrompt(pc), transcript, "ri_buyer", RI_BUYER_SCHEMA), ask(sellerPrompt({ ...pc, rag: rag.text }), transcript, "ri_seller", RI_SELLER_SCHEMA)]);
        analysis = buildAnalysis({ ...triage, cliente_nome: cliente || triage?.cliente_nome, vendedor_nome: vendedor || triage?.vendedor_nome }, a, b, transcript, { openOpportunities: crm.open, preBriefing: briefing ? { lead_score_pre: q?.lead_score_pre ?? null } : null });
        audit = rag.audit;
      } else analysis = probe;
      const history = [...(Array.isArray(row.analysis_history) ? row.analysis_history : []), ...(row.analysis ? [{ versao: row.engine_version ?? 1, model: row.model, analyzed_at: row.analyzed_at, lead_score: row.lead_score, seller_score: row.seller_score, review_status: row.review_status, analysis: row.analysis, rag_sources: row.rag_sources }] : [])].slice(-5);
      const patch: Record<string, unknown> = {
        status: "analisada", analysis, analysis_history: history, engine_version: RI_ENGINE_VERSION, meeting_type: analysis.tipo, eligible: analysis.elegivel,
        lead_score: analysis.lead?.score ?? null, seller_score: analysis.vendedor?.score ?? null, qualification_coverage: analysis.lead?.cobertura ?? null, interest: analysis.lead?.classificacao ?? null,
        rag_sources: audit, model: RI_MODEL, analyzed_at: new Date().toISOString(), error: null, review_status: "pendente", review_note: null, reviewed_by: null, reviewed_at: null,
        client_name: row.client_name || analysis.cliente_nome || null,
      };
      if (!row.team_member_id) {
        const m = matchSeller(analysis.vendedor_nome, await team());
        if (m) { patch.team_member_id = m.id; patch.seller_name = m.nome_completo; if (row.link_status === "pendente") patch.link_status = "sugerido"; }
        else if (!row.seller_name && analysis.vendedor_nome) patch.seller_name = analysis.vendedor_nome;
      }
      // A ficha recebe a situação no Revenue Intelligence (banco e arquivo do Drive); a parte pré-reunião não muda.
      if (row.metadata?.identificacao?.meeting_id) {
        let md = patchMeetingMetadata(row.metadata, { revenue_intelligence: { status: analysis.elegivel ? "analisada" : "nao_elegivel", ri_meeting_id: id, analysis_id: `${id}:v${history.length + 1}`, versao_motor: RI_ENGINE_VERSION, versao_playbook: null, processado_em: String(patch.analyzed_at) } }, String(patch.analyzed_at));
        try { await saveMetadataFile(md, md.integracoes?.metadata_file_id ?? null); }
        catch (e) { console.warn("[revenue-intel] ficha no Drive", (e as Error)?.message ?? e); md = patchMeetingMetadata(md, { integracoes: { metadata_file_status: "falha_drive" } }, String(patch.analyzed_at)); }
        patch.metadata = md;
      }
      const { data: saved, error } = await sb.from("crm_ri_meetings").update(patch).eq("id", id).select(LIST_COLS).single();
      if (error) throw new Error(error.message);
      // Alimenta a linha do tempo do negócio a cada versão da análise (o histórico do CRM continua sendo o lugar da ficha).
      if (row.deal_id && row.link_status === "confirmado" && analysis.elegivel && analysis.lead) {
        const { data: deal } = await sb.from("deals").select("id, piperun_deal_id, lead_id, deal_title").eq("id", row.deal_id).maybeSingle();
        if (deal) await logTimeline(deal, "crm_ri_analysis", `${id}:v${history.length + 1}`, { title: row.title, versao: history.length + 1, motor: RI_ENGINE_VERSION, classificacao: analysis.lead.classificacao, lead_score: analysis.lead.score, cobertura: analysis.lead.cobertura, temperatura: analysis.lead.classificacao, seller_score: analysis.vendedor?.score ?? null, resumo: analysis.resumo.slice(0, 600), proximo_passo: analysis.acoes?.proximo_passo ?? "", ri_meeting_id: id }, ctx);
      }
      const r = audit as ReturnType<typeof ragContext>["audit"] | null;
      return { meeting: saved, tipo: analysis.tipo, elegivel: analysis.elegivel, rag: r ? { entidades: r.entidades.length, fatos: r.fatos, fontes: r.fontes.length } : null, evidencias: analysis.evidencias };
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha na análise.";
      await sb.from("crm_ri_meetings").update({ status: "erro", error: msg.slice(0, 500) }).eq("id", id);
      aiFail(e);
    }
  }

  // ---------- análise automática ----------
  async function readAuto(): Promise<AutoConfig> {
    const { data } = await sb.from("cron_state").select("meta").eq("key", RI_AUTO_KEY).maybeSingle();
    return autoConfig(data?.meta);
  }
  const writeAuto = async (c: AutoConfig) => { const { error } = await sb.from("cron_state").upsert({ key: RI_AUTO_KEY, value: c.enabled ? "on" : "off", meta: c, updated_at: new Date().toISOString() }, { onConflict: "key" }); if (error) throw new HttpError("Não foi possível salvar a configuração.", 500); };
  const AUTO_COLS = "id, title, source, status, chars, auto_status, auto_attempts, auto_next_at, auto_error, created_at, happened_at";

  async function autoGet(ctx: Ctx) {
    admin(ctx);
    const cfg = await readAuto(), now = new Date();
    const { data } = await sb.from("crm_ri_meetings").select(AUTO_COLS).eq("source", "meet").in("status", ["importada", "erro", "analisando"]).order("created_at", { ascending: false }).limit(200);
    const fila = (data ?? []).map((r: any) => ({ id: r.id, title: r.title, happened_at: r.happened_at, tentativas: r.auto_attempts ?? 0, proxima: r.auto_next_at, erro: r.auto_error, situacao: r.auto_status, motivo: autoEligible(r, cfg, now) }));
    return { config: { enabled: cfg.enabled, daily_limit: cfg.daily_limit, max_attempts: cfg.max_attempts, enabled_at: cfg.enabled_at, updated_by: cfg.updated_by }, hoje: { usadas: cfg.daily_limit - autoBudget(cfg, now), limite: cfg.daily_limit }, fila: fila.filter((f: any) => f.motivo !== "anterior_a_ativacao" && f.motivo !== "desligada").slice(0, 50), prontas: fila.filter((f: any) => f.motivo === "ok").length };
  }
  async function autoSet(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(AutoSetIn, raw), cur = await readAuto();
    // Ao ligar, só entram as transcrições que chegarem dali em diante: o acervo antigo continua sob decisão do administrador.
    const next: AutoConfig = { ...cur, enabled: input.enabled, daily_limit: input.daily_limit ?? cur.daily_limit, max_attempts: input.max_attempts ?? cur.max_attempts, enabled_at: input.enabled ? (cur.enabled && cur.enabled_at ? cur.enabled_at : new Date().toISOString()) : cur.enabled_at, updated_by: ctx.displayName };
    await writeAuto(next);
    return await autoGet(ctx);
  }
  /** Reprocessamento pedido pelo administrador: zera as tentativas de uma reunião que esgotou. */
  async function autoRetry(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const { id } = parse(IdIn, raw);
    const { error } = await sb.from("crm_ri_meetings").update({ auto_status: "falhou", auto_attempts: 0, auto_next_at: null }).eq("id", id).eq("status", "erro");
    if (error) throw new HttpError("Não foi possível recolocar a reunião na fila.", 500);
    return { ok: true };
  }
  /** Uma rodada da fila: no máximo uma reunião por chamada, dentro do limite diário, com trava e tentativas limitadas. Devolve só contagens. */
  async function autoRun(ctx: Ctx) {
    if (!ctx.service) throw new HttpError("Somente a rotina do sistema executa a fila automática.", 403);
    // Reuniões da homologação, autorizadas uma a uma, vêm antes e não dependem da análise automática (que segue desligada).
    const hom = await H.homologRun(ctx);
    if (hom.ran || hom.reason === "em_andamento") return { ...hom, fila: "homologacao" };
    const now = new Date(), cfg = await readAuto();
    if (!cfg.enabled) return { ran: 0, reason: "desligada" };
    if (autoBudget(cfg, now) <= 0) return { ran: 0, reason: "limite_diario" };
    const { data: gateRows } = await sb.from("crm_ri_meetings").select("engine_version, status, review_status, eligible, team_member_id").limit(5000);
    if (!qualityGate(gateRows ?? []).pode_analisar) return { ran: 0, reason: "aguardando_revisao" };
    const { data } = await sb.from("crm_ri_meetings").select(AUTO_COLS).eq("source", "meet").in("status", ["importada", "erro"]).order("happened_at", { ascending: true, nullsFirst: false }).limit(100);
    const pick = (data ?? []).find((r: any) => autoEligible(r, cfg, now) === "ok");
    if (!pick) return { ran: 0, reason: "fila_vazia" };
    const attempts = (pick.auto_attempts ?? 0) + 1;
    // Trava: só segue quem conseguir marcar esta tentativa (duas rodadas simultâneas não analisam a mesma reunião).
    const { data: claimed } = await sb.from("crm_ri_meetings").update({ auto_status: "processando", auto_attempts: attempts, auto_error: null }).eq("id", pick.id).eq("auto_attempts", pick.auto_attempts ?? 0).in("status", ["importada", "erro"]).select("id");
    if (!claimed?.length) return { ran: 0, reason: "em_andamento" };
    await writeAuto(autoSpend(cfg, now));
    try {
      const out: any = await analyzeCore(ctx, pick.id, false);
      await sb.from("crm_ri_meetings").update(autoAfter(true, attempts, cfg, new Date())).eq("id", pick.id);
      return { ran: 1, ok: 1, elegivel: !!out?.elegivel };
    } catch (e) {
      await sb.from("crm_ri_meetings").update(autoAfter(false, attempts, cfg, new Date(), (e as Error)?.message)).eq("id", pick.id);
      return { ran: 1, ok: 0 };
    }
  }

  // ---------- eficiência do SDR ----------
  async function sdr(ctx: Ctx) {
    admin(ctx);
    const [rows, offers, att] = await Promise.all([
      loadRows(ctx).then(prod),
      sb.from("crm_agent_meeting_offers").select("conversation_id, status, result").limit(5000),
      H.attendance(),
    ]);
    return { sdr: sdrIndicators(rows, { offers: (offers.data ?? []) as any, attendance: att.resumo }, new Date()), comparecimento: att, labels: RI_LABELS };
  }

  // ---------- recomendações (playbook, conteúdos e conhecimento) ----------
  async function syncRecs(kind: (typeof REC_KINDS)[number], items: RecItem[], search: boolean) {
    const { data: cur } = await sb.from("crm_ri_recommendations").select("*").eq("kind", kind).limit(2000);
    const by = new Map<string, RecRow>((cur ?? []).map((r: any) => [r.key as string, r as RecRow]));
    let novas = 0, atualizadas = 0, buscas = 0;
    const now = new Date();
    for (const item of items.slice(0, 200)) {
      const old = by.get(item.key);
      const frozen = !!old && (old.edited || !["rascunho", "em_revisao"].includes(old.status));
      if (search && !frozen && buscas < 12) {
        buscas++;
        // Busca híbrida (título, entidade, texto, significado e Drive) e classificação por regra: nunca "suficiente" sem conferir o conteúdo.
        const found = await H.contentAssess({ origem: String(item.payload.origem ?? ""), texto: String(item.payload.necessidade ?? item.payload.texto ?? item.title), produto: item.product }, now).catch((e) => { console.warn("[revenue-intel] busca de conteúdo", (e as Error)?.message ?? e); return null; });
        if (found) { item.payload.conteudos = found.hits.map(({ trecho: _t, ...h }) => h); item.payload.buscado_em = now.toISOString(); if (kind === "marketing") { item.payload.avaliacao = found.verdict; item.classification = found.verdict.classificacao; } }
      }
      if (old) { const { error } = await sb.from("crm_ri_recommendations").update(mergeRec(old, item)).eq("id", old.id); if (!error) atualizadas++; }
      else { const { error } = await sb.from("crm_ri_recommendations").insert({ kind, key: item.key, product: item.product, profile: item.profile, title: item.title, payload: item.payload, evidence: item.evidence, frequency: item.frequency, classification: item.classification, status: kind === "knowledge" ? "em_revisao" : "rascunho" }); if (!error) novas++; }
    }
    return { novas, atualizadas };
  }
  /** Lê as análises já feitas e atualiza as três listas. Nada é publicado, enviado ao marketing ou aplicado a agentes aqui. */
  async function recRefresh(ctx: Ctx) {
    admin(ctx);
    const rows = prod(await loadRows(ctx));
    const playbook = await syncRecs("playbook", playbookCandidates(rows), false);
    const marketing = await syncRecs("marketing", marketingNeeds(rows), true);
    const knowledge = await syncRecs("knowledge", knowledgeCandidates(rows), true);
    return { playbook, marketing, knowledge };
  }
  const REC_COLS = "id, kind, key, product, profile, title, payload, evidence, frequency, classification, status, version, history, edited, reviewed_by, reviewed_at, published_at, updated_at";
  async function recList(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const { kind } = parse(RecListIn, raw);
    const { data, error } = await sb.from("crm_ri_recommendations").select(REC_COLS).eq("kind", kind).order("frequency", { ascending: false }).limit(300);
    if (error) throw new HttpError("Não foi possível carregar as recomendações.", 500);
    return { itens: (data ?? []).map((r: any) => ({ ...r, history: (r.history ?? []).map((h: any) => ({ version: h.version, status: h.status, by: h.by, at: h.at, title: h.title, rollback: !!h.rollback })) })), classes: kind === "knowledge" ? KNOWLEDGE_TYPES : CONTENT_VERDICTS, tipos_base: Object.keys(RAG_TYPES) };
  }
  async function loadRec(id: string): Promise<RecRow & { kind: string }> {
    const { data } = await sb.from("crm_ri_recommendations").select("*").eq("id", id).maybeSingle();
    if (!data) throw new HttpError("Recomendação não encontrada.", 404);
    return data as any;
  }
  async function recSave(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(RecSaveIn, raw), cur = await loadRec(input.id);
    const allowed = REC_EDITABLE[cur.kind] ?? [];
    const payload = Object.fromEntries(Object.entries(input.payload ?? {}).filter(([k]) => allowed.includes(k)));
    if (input.classification && cur.kind === "marketing" && !(CONTENT_VERDICTS as readonly string[]).includes(input.classification)) throw new HttpError("Classificação inválida.", 400);
    if (input.classification && cur.kind === "knowledge" && !(KNOWLEDGE_TYPES as readonly string[]).includes(input.classification)) throw new HttpError("Classificação inválida.", 400);
    // Item de conhecimento publicado não é editado no lugar: a edição cria nova versão em rascunho e a versão publicada sai da base central.
    if (cur.kind === "knowledge" && cur.status === "publicada") await H.ragRemove(cur.id);
    const patch = editRec(cur, { title: input.title, payload, classification: input.classification }, ctx.displayName, new Date().toISOString());
    const { error } = await sb.from("crm_ri_recommendations").update(patch).eq("id", cur.id).eq("version", cur.version);
    if (error) throw new HttpError("Não foi possível salvar a edição.", 500);
    return { ok: true };
  }
  async function recMove(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(RecMoveIn, raw), cur = await loadRec(input.id);
    if (!canMove(cur.status, input.status)) throw new HttpError("Esta mudança de situação não é permitida a partir da situação atual.", 409);
    const now = new Date().toISOString();
    // Conhecimento: publicar é gravar na base central (com as conferências); arquivar ou despublicar retira de lá.
    let rag: Record<string, unknown> | null = null;
    if (cur.kind === "knowledge" && input.status === "publicada") rag = await H.ragPublish(cur, ctx.displayName);
    if (cur.kind === "knowledge" && cur.status === "publicada" && input.status !== "publicada") { const removed = await H.ragRemove(cur.id); rag = { ...(cur.payload?.rag ?? {}), retirado_em: now, retirado_por: ctx.displayName, fontes_retiradas: removed.length }; }
    const { error } = await sb.from("crm_ri_recommendations").update({ status: input.status, reviewed_by: ctx.displayName, reviewed_at: now, ...(rag ? { payload: { ...cur.payload, rag } } : {}), ...(input.status === "publicada" ? { published_at: now } : {}), history: [...(cur.history ?? []), { version: cur.version, title: cur.title, payload: cur.payload, classification: cur.classification, status: cur.status, by: ctx.displayName, at: now }].slice(-20) }).eq("id", cur.id).eq("status", cur.status);
    if (error) { if (cur.kind === "knowledge" && input.status === "publicada") await H.ragRemove(cur.id); throw new HttpError("Não foi possível mudar a situação.", 500); }
    return { ok: true, rag };
  }
  async function recRollback(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const { id } = parse(IdIn, raw), cur = await loadRec(id);
    const patch = rollbackRec(cur, ctx.displayName, new Date().toISOString());
    if (!patch) throw new HttpError("Não há versão anterior para voltar.", 409);
    // Conhecimento: voltar versão retira a fonte atual da base central; a versão restaurada precisa ser publicada de novo (com as conferências).
    if (cur.kind === "knowledge") { if (cur.status === "publicada") await H.ragRemove(cur.id); if (patch.status === "publicada") patch.status = "aprovada"; }
    const { error } = await sb.from("crm_ri_recommendations").update(patch).eq("id", cur.id).eq("version", cur.version);
    if (error) throw new HttpError("Não foi possível voltar a versão.", 500);
    return { ok: true };
  }

  /** Reuniões antigas e de outras origens: completa a ficha só com vínculos verificáveis. Briefing que nunca existiu continua não existindo. */
  async function backfill(ctx: Ctx) {
    if (!ctx.service) admin(ctx);
    // Negócio: vinculado só quando a referência da transcrição aponta um negócio do mesmo cadastro (vínculo verificável).
    const { data: semNegocio } = await sb.from("crm_ri_meetings").select("id, source_ref, lead_id").eq("source", "meet").is("deal_id", null).not("lead_id", "is", null).like("source_ref", "meetanalysis:%").limit(100);
    let negocios = 0;
    for (const r of semNegocio ?? []) {
      const { data: d } = await sb.from("deals").select("id, lead_id").eq("piperun_deal_id", String(r.source_ref).slice("meetanalysis:".length)).eq("is_deleted", false).limit(2);
      if (d?.length === 1 && d[0].lead_id === r.lead_id) { const { error } = await sb.from("crm_ri_meetings").update({ deal_id: d[0].id }).eq("id", r.id).is("deal_id", null); if (!error) negocios++; }
    }
    const { data: rows } = await sb.from("crm_ri_meetings").select("id, title, source, source_ref, happened_at, lead_id, deal_id, team_member_id, seller_name").eq("source", "meet").is("metadata", null).not("lead_id", "is", null).limit(100);
    let original = 0, reconstruida = 0, sem_registro = 0;
    const now = new Date().toISOString();
    for (const r of rows ?? []) {
      const ref = String(r.source_ref ?? "");
      let q = sb.from("lead_activity_log").select("event_data").eq("event_type", "reuniao_agendada").eq("lead_id", r.lead_id);
      if (ref.startsWith("crm:")) q = q.eq("dedupe_hash", `meet:crm:${ref.slice(4)}`);
      else if (ref.startsWith("meetanalysis:")) q = q.eq("event_data->>deal_id", ref.slice("meetanalysis:".length));
      else { sem_registro++; continue; }
      const { data: st } = await q.order("event_timestamp", { ascending: false }).limit(1).maybeSingle();
      // Ficha original (com o briefing registrado no agendamento) tem prioridade sobre qualquer reconstrução.
      let md: any = st?.event_data?.metadata ?? null;
      if (md) original++;
      else {
        const { data: lead } = await sb.from("lia_attendances").select("id, nome, especialidade, area_atuacao, cidade, uf").eq("id", r.lead_id).is("merged_into", null).maybeSingle();
        md = reconstructMetadata({ riId: r.id, happenedAt: r.happened_at, lead, dealId: r.deal_id, seller: { id: r.team_member_id, nome: r.seller_name }, state: st?.event_data ?? null, title: r.title, now });
        if (!md) { sem_registro++; continue; }
        reconstruida++;
      }
      await sb.from("crm_ri_meetings").update({ metadata: md }).eq("id", r.id).is("metadata", null);
    }
    return { original, reconstruida, sem_registro, negocios_vinculados: negocios, restantes: Math.max(0, (rows ?? []).length - original - reconstruida - sem_registro) };
  }

  H = homologActions({ sb, HttpError, parse, admin, ask, analyzeCore });
  return {
    ri_homolog: (ctx: Ctx) => H.homolog(ctx), ri_homolog_mark: H.homologMark, ri_homolog_flag: H.homologFlag, ri_attendance_set: H.attendanceSet,
    ri_rec_rag_check: H.ragCheck, ri_rec_content_eval: H.contentEval,
    ri_overview: overview, ri_get: get, ri_import: importOne, ri_import_existing: (ctx: Ctx) => importExisting(ctx),
    ri_lead_search: leadSearch, ri_link: link, ri_analyze: analyze, ri_review: review,
    ri_auto_get: (ctx: Ctx) => autoGet(ctx), ri_auto_set: autoSet, ri_auto_retry: autoRetry, ri_auto_run: (ctx: Ctx) => autoRun(ctx),
    ri_sdr: (ctx: Ctx) => sdr(ctx), ri_rec_refresh: (ctx: Ctx) => recRefresh(ctx), ri_rec_list: recList, ri_rec_save: recSave, ri_rec_move: recMove, ri_rec_rollback: recRollback, ri_backfill: (ctx: Ctx) => backfill(ctx),
  } as Record<string, (ctx: any, data: unknown) => Promise<unknown>>;
}
