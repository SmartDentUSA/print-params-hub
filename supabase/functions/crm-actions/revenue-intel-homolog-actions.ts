// Revenue Intelligence — homologação, base central de conhecimento e busca híbrida (banco, Drive e IA).
// Regras em `revenue-intel-homolog.ts` e `revenue-intel-knowledge.ts`; aqui ficam só as leituras e gravações.
// Nada aqui liga agente, publica conteúdo sozinho ou roda análise paga sem autorização registrada.
// deno-lint-ignore-file no-explicit-any
import { z } from "npm:zod@3.23.8";
import { RI_ENGINE_VERSION, matchEntities, normName } from "./revenue-intel.ts";
import { keywords } from "./revenue-intel-learning.ts";
import { ATTENDANCE_STATES, HOMOLOG_FEATURES, HOMOLOG_STATUS, RI_HOMOLOG_KEY, attendanceState, attendanceSummary, auditMeeting, homologMatrix, homologNext, homologQueue, isHomologRecord, selectHomolog, type AttendanceInput, type HomologMark, type LiveEvidence } from "./revenue-intel-homolog.ts";
import { RI_RAG_SOURCE_TYPE, RI_RAG_SYSTEM, contentVerdict, evalVerdict, mergeHits, ragPlan, retrievalQuery, subjectWords, type Hit, type RagExisting } from "./revenue-intel-knowledge.ts";
import { generateEmbedding } from "../_shared/generate-embedding.ts";
import { MEET_NOTES_FOLDER_ID } from "../_shared/meeting-metadata.ts";

type Ctx = { userId: string; tm: { id: string; nome_completo: string } | null; actor: { isAdmin: boolean }; displayName: string; service?: boolean };
type Deps = {
  sb: any; HttpError: new (msg: string, status?: number) => Error; parse: <T>(schema: z.ZodType<T>, data: unknown) => T; admin: (ctx: Ctx) => void;
  ask: (instructions: string, input: string, name: string, schema: unknown) => Promise<any>; analyzeCore: (ctx: Ctx, id: string, batch: boolean, opts?: { homolog?: boolean }) => Promise<unknown>;
};
const uuid = z.string().uuid();
const IdIn = z.object({ id: uuid });
const MarkIn = z.object({ key: z.string().max(60), status: z.enum([...HOMOLOG_STATUS, "pendente"]), evidencia: z.string().trim().min(10, "Descreva a evidência (o que foi feito e o que se viu).").max(1000) });
const FlagIn = z.object({ id: uuid, ativo: z.boolean(), motivo: z.string().trim().max(300).optional() });
const AttendIn = z.object({ id: uuid, state: z.enum(["compareceu", "nao_compareceu", "limpar"]), nota: z.string().trim().max(300).optional() });
const EMBED_MODEL = Deno.env.get("EMBEDDING_MODEL") || "gemini-embedding-001";
const GW = "https://connector-gateway.lovable.dev/google_drive";
const EVAL_SCHEMA = { type: "object", additionalProperties: false, required: ["classificacao", "justificativa", "por_conteudo"], properties: {
  classificacao: { type: "string", enum: ["suficiente", "parcialmente_suficiente", "necessita_atualizacao", "nao_relacionado"] }, justificativa: { type: "string" },
  por_conteudo: { type: "array", items: { type: "object", additionalProperties: false, required: ["titulo", "responde", "motivo"], properties: { titulo: { type: "string" }, responde: { type: "string", enum: ["sim", "parcial", "nao"] }, motivo: { type: "string" } } } },
} };
const EVAL_PROMPT = `Você avalia se materiais já existentes da Smart Dent respondem a uma dúvida ou objeção recorrente de clientes.
Use só os trechos enviados. Um material não é adequado apenas por citar o produto: ele precisa tratar do assunto da dúvida.
- "suficiente": pelo menos um material responde por inteiro, com informação concreta.
- "parcialmente_suficiente": trata do assunto, mas falta parte da resposta.
- "necessita_atualizacao": responderia, mas está desatualizado ou contradiz outro material enviado.
- "nao_relacionado": nenhum trata do assunto.
Escreva a justificativa em português, em até três frases, sem inventar conteúdo que não está nos trechos.`;

export function homologActions({ sb, HttpError, parse, admin, ask, analyzeCore }: Deps) {
  const safe = async <T>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => { try { return await fn(); } catch (e) { console.warn(`[revenue-intel] ${label}`, (e as Error)?.message ?? e); return fallback; } };
  const readState = async () => (((await sb.from("cron_state").select("meta").eq("key", RI_HOMOLOG_KEY).maybeSingle()).data?.meta) ?? {}) as Record<string, any>;
  const writeState = async (meta: Record<string, any>) => { const { error } = await sb.from("cron_state").upsert({ key: RI_HOMOLOG_KEY, value: "homologacao", meta, updated_at: new Date().toISOString() }, { onConflict: "key" }); if (error) throw new HttpError("Não foi possível salvar a homologação.", 500); };

  // ---------- busca híbrida de conteúdos ----------
  /** Busca no Drive pelo conteúdo dos arquivos (só leitura). Planilhas e a pasta das transcrições ficam fora: são dados internos, não material. */
  async function driveSearch(words: string[]): Promise<Hit[]> {
    const lovable = Deno.env.get("LOVABLE_API_KEY"), keys = [Deno.env.get("GOOGLE_DRIVE_API_KEY_1"), Deno.env.get("GOOGLE_DRIVE_API_KEY")].filter((k): k is string => !!k);
    if (!lovable || !keys.length || words.length < 1) return [];
    const esc = (s: string) => s.replace(/['\\]/g, " ");
    const q = `${words.slice(0, 3).map((w) => `fullText contains '${esc(w)}'`).join(" and ")} and trashed=false and mimeType!='application/vnd.google-apps.spreadsheet' and mimeType!='application/vnd.google-apps.folder' and mimeType!='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' and not '${MEET_NOTES_FOLDER_ID}' in parents and not name contains 'metadata_'`;
    const out: Hit[] = [];
    for (const key of keys) {
      const r = await fetch(`${GW}/drive/v3/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent("files(id,name,mimeType,modifiedTime,webViewLink)")}&pageSize=8&supportsAllDrives=true&includeItemsFromAllDrives=true`, { headers: { Authorization: `Bearer ${lovable}`, "X-Connection-Api-Key": key }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) { console.warn("[revenue-intel] drive", r.status, (await r.text()).slice(0, 160)); continue; }
      for (const f of (await r.json()).files ?? []) out.push({ tipo: "drive", titulo: String(f.name), ref: f.webViewLink ?? null, atualizado_em: f.modifiedTime ?? null, oficial: false, vias: ["drive"] });
    }
    return out;
  }
  /**
   * Procura o que já existe antes de sugerir material novo, por cinco caminhos: título exato, entidade/apelido do produto,
   * texto da base técnica, significado (vetores) e conteúdo dos arquivos do Drive. Cada resultado guarda por onde foi achado.
   */
  async function contentSearch(need: { texto: string; produto: string | null }): Promise<Hit[]> {
    const subject = subjectWords(need.texto, need.produto), kws = (subject.length ? subject : keywords(need.texto, 4)).slice(0, 4);
    if (!kws.length) return [];
    const or = (col: string) => kws.map((k) => `${col}.ilike.%${k.replace(/[aeiouc]/g, "_")}%`).join(",");
    const inTitle = (t: unknown) => { const n = normName(t); return kws.some((k) => n.includes(k)); };
    const query = `${need.produto ?? ""} ${need.texto}`.trim().slice(0, 400);
    const [kc, kv, cd, exact, sem, ent, drive] = await Promise.all([
      safe("artigos", async () => (await sb.from("knowledge_contents").select("title, slug, updated_at, client_name, excerpt").eq("active", true).or(or("title")).limit(30)).data ?? [], [] as any[]),
      safe("vídeos", async () => (await sb.from("knowledge_videos").select("title, url, updated_at").or(or("title")).limit(30)).data ?? [], [] as any[]),
      safe("documentos", async () => (await sb.from("catalog_documents").select("document_name, file_url, updated_at").eq("active", true).or(or("document_name")).limit(30)).data ?? [], [] as any[]),
      safe("base técnica (texto)", async () => (await sb.rpc("rag_v3_exact_search", { query_text: kws.join(" or "), match_count: 8, filter_language: "pt", min_authority: 30 })).data ?? [], [] as any[]),
      safe("base técnica (significado)", async () => {
        const emb = await generateEmbedding({ text: query, taskType: "RETRIEVAL_QUERY" });
        if (!emb) return [];
        return (await sb.rpc("rag_v3_hybrid_search", { query_text: kws.join(" or "), query_embedding: JSON.stringify(emb), query_embedding_model: EMBED_MODEL, match_count: 8, filter_language: "pt", min_authority: 30, filter_source_types: null })).data ?? [];
      }, [] as any[]),
      safe("entidades", async () => {
        if (!need.produto) return [];
        const [{ data: ents }, { data: aliases }] = await Promise.all([sb.from("rag_v3_entities").select("id, entity_type, canonical_name").eq("active", true).limit(3000), sb.from("rag_v3_entity_aliases").select("entity_id, alias").limit(5000)]);
        const ids = matchEntities([need.produto], ents ?? [], aliases ?? []).slice(0, 4).map((e) => e.id);
        if (!ids.length) return [];
        const { data: links } = await sb.from("rag_v3_source_entities").select("source_id").in("entity_id", ids).limit(200);
        const sids = [...new Set((links ?? []).map((l: any) => l.source_id))].slice(0, 150);
        if (!sids.length) return [];
        return (await sb.from("rag_v3_sources").select("id, title, source_type, authority_level, updated_at, url").in("id", sids).eq("active", true).eq("do_not_recommend", false).limit(150)).data ?? [];
      }, [] as any[]),
      safe("drive", () => driveSearch(kws), [] as Hit[]),
    ]);
    const rag = (r: any, via: string): Hit => ({ tipo: `base_tecnica:${r.source_type ?? "documento"}`, titulo: String(r.title ?? ""), ref: null, atualizado_em: null, oficial: (r.authority_level ?? 0) >= 60, vias: [via], trecho: String(r.chunk_text ?? "").slice(0, 700) || null, semelhanca: typeof r.similarity === "number" ? r.similarity : null });
    return mergeHits([
      kc.filter((r: any) => inTitle(r.title)).map((r: any): Hit => ({ tipo: r.client_name ? "depoimento_ou_case" : "artigo", titulo: r.title, ref: r.slug ?? null, atualizado_em: r.updated_at ?? null, oficial: true, vias: ["titulo"], trecho: r.excerpt ?? null })),
      kv.filter((r: any) => inTitle(r.title)).map((r: any): Hit => ({ tipo: "video", titulo: r.title, ref: r.url ?? null, atualizado_em: r.updated_at ?? null, oficial: false, vias: ["titulo"] })),
      cd.filter((r: any) => inTitle(r.document_name)).map((r: any): Hit => ({ tipo: "material_tecnico", titulo: r.document_name, ref: r.file_url ?? null, atualizado_em: r.updated_at ?? null, oficial: true, vias: ["titulo"] })),
      exact.filter((r: any) => r?.title).map((r: any) => rag(r, "texto")),
      sem.filter((r: any) => r?.title && (r.semantic_rank != null || r.lexical_rank != null)).map((r: any) => rag(r, r.semantic_rank != null ? "significado" : "texto")),
      // Achado só pela entidade: cita o produto, mas ainda não se sabe se trata do assunto.
      ent.filter((r: any) => r?.title && inTitle(r.title)).map((r: any): Hit => ({ tipo: `base_tecnica:${r.source_type}`, titulo: String(r.title), ref: r.url ?? null, atualizado_em: r.updated_at ?? null, oficial: (r.authority_level ?? 0) >= 60, vias: ["entidade"] })),
      drive,
    ]);
  }
  /** Busca + classificação por regra (nunca "suficiente" sem conferir o conteúdo). */
  async function contentAssess(need: { origem: string; texto: string; produto: string | null }, now: Date) {
    const hits = await contentSearch(need);
    return { hits, verdict: contentVerdict(need, hits, now) };
  }
  /** Avaliação do conteúdo pela IA, pedida pelo administrador para um item (uma chamada paga por clique). */
  async function contentEval(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const { id } = parse(IdIn, raw);
    const { data: rec } = await sb.from("crm_ri_recommendations").select("*").eq("id", id).maybeSingle();
    if (!rec || rec.kind !== "marketing") throw new HttpError("Recomendação de conteúdo não encontrada.", 404);
    const need = { origem: String(rec.payload?.origem ?? ""), texto: `${rec.payload?.necessidade ?? rec.title} ${(rec.payload?.exemplos ?? []).slice(0, 2).join(" ")}`, produto: rec.product };
    const hits = await contentSearch(need);
    let verdict = contentVerdict(need, hits, new Date());
    const withText = hits.filter((h) => h.trecho).slice(0, 6);
    if (withText.length && verdict.classificacao !== "validacao_tecnica") {
      const input = `DÚVIDA OU OBJEÇÃO RECORRENTE\n${need.texto}\nProduto: ${need.produto ?? "não identificado"}\n\nMATERIAIS ENCONTRADOS\n${withText.map((h) => `### ${h.titulo} (${h.tipo}${h.atualizado_em ? `, atualizado em ${String(h.atualizado_em).slice(0, 10)}` : ""})\n${h.trecho}`).join("\n\n")}`;
      verdict = evalVerdict(await ask(EVAL_PROMPT, input, "ri_content_eval", EVAL_SCHEMA), withText);
    }
    const payload = { ...rec.payload, conteudos: hits.map(({ trecho: _t, ...h }) => h), buscado_em: new Date().toISOString(), avaliacao: verdict };
    const { error } = await sb.from("crm_ri_recommendations").update({ payload, classification: verdict.classificacao }).eq("id", id);
    if (error) throw new HttpError("Não foi possível salvar a avaliação.", 500);
    return { ok: true, avaliacao: verdict, avaliou_conteudo: withText.length > 0 };
  }

  // ---------- conhecimento aprovado → base central ----------
  async function ragInputs(rec: any) {
    const p = rec.payload ?? {}, texto = String(p.texto_validado ?? p.texto ?? "");
    const [{ data: ents }, { data: aliases }] = await Promise.all([sb.from("rag_v3_entities").select("id, entity_type, canonical_name").eq("active", true).limit(3000), sb.from("rag_v3_entity_aliases").select("entity_id, alias").limit(5000)]);
    const entities = matchEntities([rec.product, rec.title].filter(Boolean) as string[], ents ?? [], aliases ?? []).slice(0, 6);
    const ids = entities.map((e) => e.id), words = keywords(texto, 6);
    const [exact, conflicts, rules, meetings] = await Promise.all([
      words.length ? safe("duplicidade", async () => (await sb.rpc("rag_v3_exact_search", { query_text: words.join(" or "), match_count: 25, filter_language: "pt", min_authority: 0 })).data ?? [], [] as any[]) : Promise.resolve([] as any[]),
      ids.length ? sb.from("rag_v3_conflicts").select("id", { count: "exact", head: true }).in("entity_id", ids).eq("status", "open") : Promise.resolve({ count: 0 }),
      ids.length ? sb.from("rag_v3_rules").select("rule_text").in("entity_id", ids).eq("active", true).in("rule_type", ["block", "abstain"]).limit(10) : Promise.resolve({ data: [] }),
      sb.from("crm_ri_meetings").select("client_name, lead_id").in("id", (rec.evidence ?? []).map((e: any) => e?.id).filter(Boolean).slice(0, 12)),
    ]);
    const leadIds = [...new Set(((meetings as any).data ?? []).map((m: any) => m.lead_id).filter(Boolean))];
    const leads = leadIds.length ? ((await sb.from("lia_attendances").select("nome").in("id", leadIds).is("merged_into", null)).data ?? []) : [];
    const existing: RagExisting[] = exact.filter((r: any) => r?.metadata?.source_metadata?.recomendacao_id !== rec.id).map((r: any) => ({ source_id: r.source_id, title: String(r.title ?? ""), text: String(r.chunk_text ?? ""), authority: r.authority_level ?? 0, validation: r.validation_status ?? "", source_type: r.source_type ?? "" }));
    return { existing, entities, openConflicts: (conflicts as any).count ?? 0, blockingRules: ((rules as any).data ?? []).map((r: any) => String(r.rule_text)), clientNames: [...((meetings as any).data ?? []).map((m: any) => m.client_name), ...leads.map((l: any) => l.nome)].filter(Boolean).map(String) };
  }
  const loadRec = async (id: string) => { const { data } = await sb.from("crm_ri_recommendations").select("*").eq("id", id).maybeSingle(); if (!data) throw new HttpError("Recomendação não encontrada.", 404); return data as any; };
  /** Conferência antes de publicar (só leitura): já existe? duplica? quais entidades? há conflito? o que falta? */
  async function ragCheck(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const rec = await loadRec(parse(IdIn, raw).id);
    const plan = ragPlan({ rec, ...(await ragInputs(rec)), reviewer: ctx.displayName, now: new Date().toISOString() });
    return { conferencia: { pode: plan.pode, bloqueios: plan.bloqueios, duplicado: plan.duplicado, relacionados: plan.relacionados, entidades: plan.entidades, em_conflito: plan.em_conflito, tipo: plan.tipo_label, autoridade: plan.source.authority_level, situacao_na_base: rec.payload?.rag ?? null } };
  }
  /** Retira da base central a fonte de um item (arquivar ou voltar versão). A linha fica guardada, inativa: nada é apagado. */
  async function ragRemove(recId: string) {
    const { data } = await sb.from("rag_v3_sources").select("id").eq("source_system", RI_RAG_SYSTEM).eq("metadata->>recomendacao_id", recId).eq("active", true);
    const ids = (data ?? []).map((s: any) => s.id);
    if (!ids.length) return [] as string[];
    const now = new Date().toISOString();
    await sb.from("rag_v3_chunks").update({ active: false, updated_at: now }).in("source_id", ids);
    await sb.from("rag_v3_sources").update({ active: false, updated_at: now }).in("id", ids);
    return ids as string[];
  }
  /**
   * Publica um conhecimento aprovado na base central: fonte + trecho + entidades (+ registro do conflito resolvido), substituindo a versão anterior.
   * Lança erro com os bloqueios quando não pode. Devolve o que gravar em `payload.rag`.
   */
  async function ragPublish(rec: any, reviewer: string) {
    const now = new Date().toISOString(), plan = ragPlan({ rec: { ...rec, status: "aprovada" }, ...(await ragInputs(rec)), reviewer, now });
    if (plan.duplicado) throw new HttpError(`Esta informação já existe na base central ("${plan.duplicado.titulo}", ${plan.duplicado.semelhanca}% de semelhança). Nada foi gravado para não duplicar.`, 409);
    if (!plan.pode) throw new HttpError(`Não foi possível publicar na base central: ${plan.bloqueios.join(" ")}`, 409);
    const previous = await ragRemove(rec.id);
    const { data: src, error } = await sb.from("rag_v3_sources").insert({ ...plan.source, supersedes_source_id: previous[0] ?? null }).select("id").single();
    if (error || !src) throw new HttpError("Não foi possível gravar a fonte na base central.", 500);
    try {
      const emb = await safe("vetor do conhecimento", () => generateEmbedding({ text: plan.chunk.chunk_text, taskType: "RETRIEVAL_DOCUMENT" }), null);
      const { error: e2 } = await sb.from("rag_v3_chunks").insert({ ...plan.chunk, source_id: src.id, entity_ids: plan.entidades.map((e) => e.id), ...(emb ? { embedding: JSON.stringify(emb), embedding_model: EMBED_MODEL } : {}) });
      if (e2) throw new Error(e2.message);
      if (plan.entidades.length) await sb.from("rag_v3_source_entities").insert(plan.entidades.map((e) => ({ source_id: src.id, entity_id: e.id, relation_scope: "primary" })));
      if (plan.em_conflito) await sb.from("rag_v3_conflicts").insert({ conflict_key: `RI_${rec.id}_V${rec.version}`.toUpperCase(), entity_id: plan.entidades[0]?.id ?? null, source_a_id: plan.relacionados[0]?.source_id ?? null, source_b_id: src.id, status: "resolved", severity: "medium", resolution_note: plan.source.metadata.conflito_resolvido, resolved_by: reviewer, resolved_at: now });
    } catch (e) {
      await sb.from("rag_v3_sources").update({ active: false }).eq("id", src.id);
      console.error("[revenue-intel] base central", (e as Error)?.message ?? e);
      throw new HttpError("Não foi possível gravar o trecho na base central. Nada ficou publicado.", 500);
    }
    // Conferência: a busca usada pelos agentes devolve o item?
    const found = await safe("recuperação", async () => ((await sb.rpc("rag_v3_exact_search", { query_text: retrievalQuery(plan.source.raw_text), match_count: 20, filter_language: "pt", min_authority: 30 })).data ?? []).some((r: any) => r.source_id === src.id), false);
    return { source_id: src.id, versao: rec.version, publicado_em: now, publicado_por: reviewer, recuperavel: found, entidades: plan.entidades.map((e) => e.nome), substituiu: previous[0] ?? null, autoridade: plan.source.authority_level };
  }

  // ---------- painel de homologação ----------
  async function meetingStates() {
    const { data } = await sb.from("lead_activity_log").select("id, lead_id, event_timestamp, event_data").eq("event_type", "reuniao_agendada").order("event_timestamp", { ascending: false }).limit(3000);
    const rows = (data ?? []) as any[];
    const actIds = [...new Set(rows.map((r) => r.event_data?.crm_activity_id).filter(Boolean))];
    const acts = actIds.length ? ((await sb.from("crm_activities").select("id, done_at").in("id", actIds.slice(0, 500))).data ?? []) : [];
    const done = new Set(acts.filter((a: any) => a.done_at).map((a: any) => a.id));
    return rows.map((r) => ({ id: r.id as string, lead_id: r.lead_id as string | null, titulo: String(r.event_data?.title ?? r.event_data?.calendar_title ?? r.event_data?.lead_name ?? "Reunião"), vendedor: (r.event_data?.seller_name ?? null) as string | null, inicio: (r.event_data?.scheduled_start ?? r.event_timestamp) as string | null, homologacao: r.event_data?.homologacao === true,
      input: { status: r.event_data?.status ?? null, scheduled_end: r.event_data?.scheduled_end ?? null, analysis_status: r.event_data?.analysis?.status ?? null, attendance: r.event_data?.attendance ?? null, activity_done: done.has(r.event_data?.crm_activity_id) } as AttendanceInput }));
  }
  /** Comparecimento com os estados distintos e a cobertura das evidências (registros de homologação ficam fora). */
  async function attendance(now = new Date()) {
    const all = (await meetingStates()).filter((m) => !m.homologacao);
    const resumo = attendanceSummary(all.map((m) => m.input), now);
    const pendentes = all.map((m) => ({ ...m, estado: attendanceState(m.input, now) })).filter((m) => m.estado === "nao_verificada" || m.estado === "nao_compareceu" || (m.estado === "realizada_com_evidencia" && m.input.attendance)).slice(0, 60)
      .map((m) => ({ id: m.id, titulo: m.titulo, vendedor: m.vendedor, inicio: m.inicio, estado: m.estado, confirmado_por: (m.input.attendance as any)?.by ?? null }));
    return { resumo, pendentes, estados: ATTENDANCE_STATES };
  }
  /** Confirmação de comparecimento por alguém da equipe (administrador). Só reuniões sem transcrição precisam disso. */
  async function attendanceSet(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(AttendIn, raw);
    const { data: row } = await sb.from("lead_activity_log").select("id, event_data").eq("id", input.id).eq("event_type", "reuniao_agendada").maybeSingle();
    if (!row) throw new HttpError("Reunião não encontrada.", 404);
    const st = { ...(row.event_data ?? {}) };
    if (input.state === "limpar") delete st.attendance; else st.attendance = { state: input.state, by: ctx.displayName, at: new Date().toISOString(), nota: input.nota ?? null };
    const { error } = await sb.from("lead_activity_log").update({ event_data: st }).eq("id", row.id);
    if (error) throw new HttpError("Não foi possível registrar o comparecimento.", 500);
    return { ok: true };
  }
  async function audit() {
    const { data } = await sb.from("crm_ri_meetings").select("id, title, happened_at, chars, transcript, status, engine_version, seller_name, team_member_id, lead_id, deal_id, source_ref, review_status, metadata").eq("source", "meet").order("happened_at").limit(100);
    const rows = (data ?? []) as any[];
    const leadIds = [...new Set(rows.map((r) => r.lead_id).filter(Boolean))], refs = [...new Set(rows.map((r) => String(r.source_ref ?? "")).filter((s) => s.startsWith("meetanalysis:")).map((s) => s.slice(13)))];
    const [leads, deals] = await Promise.all([
      leadIds.length ? sb.from("lia_attendances").select("id, nome, produto_interesse, produto_interesse_auto").in("id", leadIds).is("merged_into", null) : Promise.resolve({ data: [] }),
      refs.length ? sb.from("deals").select("id, lead_id, piperun_deal_id, owner_name, status, pipeline_name").in("piperun_deal_id", refs) : Promise.resolve({ data: [] }),
    ]);
    const lead = new Map(((leads as any).data ?? []).map((l: any) => [l.id, l])), deal = new Map(((deals as any).data ?? []).map((d: any) => [String(d.piperun_deal_id), d]));
    const audits = rows.map((r) => {
      const l: any = lead.get(r.lead_id), d: any = deal.get(String(r.source_ref ?? "").slice(13));
      return { ...auditMeeting({ id: r.id, title: r.title, happened_at: r.happened_at, chars: r.chars ?? 0, transcript: r.transcript ?? "", status: r.status, engine_version: r.engine_version, seller_name: r.seller_name, team_member_id: r.team_member_id, lead_id: r.lead_id, lead_name: l?.nome ?? null, deal_id: r.deal_id, product: l?.produto_interesse ?? l?.produto_interesse_auto ?? null, ref_deal: d ? { id: d.id, lead_id: d.lead_id, owner_name: d.owner_name, status: d.status, pipeline: d.pipeline_name } : null }), revisao: r.review_status, ficha: r.metadata ? (r.metadata?.qualificacao?.origem === "contexto_historico_reconstruido" ? "reconstruida" : "original") : "sem_ficha", homologacao: isHomologRecord(r) };
    });
    return { reunioes: audits, selecao: selectHomolog(audits) };
  }
  const n = async (q: any) => ((await q).count ?? 0) as number;
  /** Evidências ao vivo para a matriz: contagens e última execução lidas do banco agora (nunca dados simulados). */
  async function liveEvidence(aud: Awaited<ReturnType<typeof audit>>, att: Awaited<ReturnType<typeof attendance>>): Promise<Record<string, LiveEvidence>> {
    const head = { count: "exact", head: true } as const;
    const [v2, v2ok, last, fichas, meet, recs, pub, ragSrc, offers, booked, agentEv, prePos] = await Promise.all([
      n(sb.from("crm_ri_meetings").select("id", head).eq("status", "analisada").gte("engine_version", RI_ENGINE_VERSION)),
      n(sb.from("crm_ri_meetings").select("id", head).eq("status", "analisada").gte("engine_version", RI_ENGINE_VERSION).eq("review_status", "aprovada")),
      sb.from("crm_ri_meetings").select("analyzed_at, error").gte("engine_version", RI_ENGINE_VERSION).not("analyzed_at", "is", null).order("analyzed_at", { ascending: false }).limit(1).maybeSingle(),
      n(sb.from("crm_ri_meetings").select("id", head).eq("source", "meet").not("metadata", "is", null)),
      n(sb.from("crm_ri_meetings").select("id", head).eq("source", "meet")),
      sb.from("crm_ri_recommendations").select("kind, status").limit(2000),
      n(sb.from("crm_ri_recommendations").select("id", head).eq("status", "publicada")),
      n(sb.from("rag_v3_sources").select("id", head).eq("source_system", RI_RAG_SYSTEM).eq("active", true)),
      n(sb.from("crm_agent_meeting_offers").select("id", head)),
      n(sb.from("crm_agent_meeting_offers").select("id", head).eq("status", "booked")),
      sb.from("crm_agent_events").select("kind, created_at").order("created_at", { ascending: false }).limit(500),
      n(sb.from("crm_ri_meetings").select("id", head).not("analysis->pre_pos", "is", null)),
    ]);
    const lastAt = (last as any).data?.analyzed_at ?? null, recRows = ((recs as any).data ?? []) as any[], ev = ((agentEv as any).data ?? []) as any[];
    const kind = (k: string) => recRows.filter((r) => r.kind === k).length, evn = (k: string) => ev.filter((e) => e.kind === k);
    const L = (nn: number | null, texto: string, ultima: string | null = null, erro: string | null = null): LiveEvidence => ({ n: nn, texto, ultima, erro });
    const completas = aud.reunioes.filter((a) => a.integridade === "completa").length;
    return {
      analise: L(v2, `${v2} análises pelo motor atual (${v2ok} aprovadas por um administrador).`, lastAt),
      dashboards: L(v2ok, `${v2ok} reuniões aprovadas alimentando os painéis.`, lastAt),
      mapa_objecoes: L(v2ok, `${v2ok} reuniões aprovadas disponíveis para o mapa.`, lastAt),
      antes_depois: L(prePos, `${prePos} análises com comparação antes × depois.`),
      fichas_historicas: L(fichas, `${fichas} de ${meet} transcrições do Meet com ficha.`),
      transcricao: L(completas, `${completas} de ${aud.reunioes.length} transcrições inteiras; ${aud.reunioes.filter((a) => a.truncada).length} cortadas, ${aud.reunioes.filter((a) => a.integridade === "fragmento").length} trechos.`),
      importacao: L(meet, `${meet} transcrições do Meet importadas.`),
      comparecimento: L(att.resumo.confirmadas, `${att.resumo.confirmadas} de ${att.resumo.vencidas} reuniões vencidas com situação confirmada; ${att.resumo.por.nao_verificada} não verificadas.`),
      playbook: L(kind("playbook"), `${kind("playbook")} sugestões de playbook; ${pub} itens publicados no total.`),
      marketing: L(kind("marketing"), `${kind("marketing")} necessidades de conteúdo registradas.`),
      knowledge_rag: L(ragSrc, `${ragSrc} informações aprovadas na base central; ${kind("knowledge")} em revisão ou tratadas.`),
      tres_horarios: L(offers, `${offers} ofertas de horário registradas.`),
      escolha_horario: L(booked, `${booked} reservas confirmadas pelo agente.`),
      primeiro_contato: L(evn("opened").length, `${evn("opened").length} atendimentos abertos por agentes (últimos 500 eventos).`, evn("opened")[0]?.created_at ?? null),
      cadastro_crm: L(evn("lead_created").length, `${evn("lead_created").length} cadastros feitos por agentes.`, evn("lead_created")[0]?.created_at ?? null),
      encaminhamento_optout: L(evn("handoff").length, `${evn("handoff").length} encaminhamentos para a equipe.`, evn("handoff")[0]?.created_at ?? null),
    };
  }
  /** Painel de homologação: matriz por funcionalidade, auditoria das transcrições, seleção com custo e comparecimento. */
  async function homolog(ctx: Ctx) {
    admin(ctx);
    const [state, aud, att] = await Promise.all([readState(), audit(), attendance()]);
    const q = homologQueue(state);
    return { matriz: homologMatrix((state.marks ?? {}) as Record<string, HomologMark>, await liveEvidence(aud, att)), auditoria: aud, comparecimento: att, fila: { ...q, proxima: homologNext(q) }, estados: HOMOLOG_STATUS };
  }
  /** Registro manual de homologação operacional, sempre com a evidência do que foi feito. */
  async function homologMark(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(MarkIn, raw);
    if (!HOMOLOG_FEATURES.some((f) => f.key === input.key)) throw new HttpError("Funcionalidade desconhecida.", 400);
    const state = await readState(), marks = { ...(state.marks ?? {}) };
    if (input.status === "pendente") delete marks[input.key]; else marks[input.key] = { status: input.status, evidencia: input.evidencia, por: ctx.displayName, em: new Date().toISOString() };
    await writeState({ ...state, marks });
    return { ok: true };
  }
  /** Marca (ou desmarca) uma reunião como registro de homologação: ela sai dos indicadores comerciais. */
  async function homologFlag(ctx: Ctx, raw: unknown) {
    admin(ctx);
    const input = parse(FlagIn, raw);
    const { data: row } = await sb.from("crm_ri_meetings").select("id, metadata").eq("id", input.id).maybeSingle();
    if (!row) throw new HttpError("Reunião não encontrada.", 404);
    const metadata = { ...(row.metadata ?? {}), homologacao: { ativo: input.ativo, motivo: input.motivo ?? null, por: ctx.displayName, em: new Date().toISOString() } };
    const { error } = await sb.from("crm_ri_meetings").update({ metadata }).eq("id", input.id);
    if (error) throw new HttpError("Não foi possível marcar a reunião.", 500);
    return { ok: true };
  }
  /**
   * Fila de homologação: analisa, uma por rodada, só as reuniões cuja lista foi autorizada e registrada (quem e quando).
   * Independe da análise automática (que segue desligada) e não passa pela trava de revisão, porque estas são as reuniões da própria validação.
   */
  async function homologRun(ctx: Ctx): Promise<{ ran: number; reason?: string; ok?: number }> {
    if (!ctx.service) throw new HttpError("Somente a rotina do sistema executa a fila de homologação.", 403);
    const state = await readState(), q = homologQueue(state), id = homologNext(q);
    if (!id) return { ran: 0, reason: q.authorized_by ? "fila_concluida" : "sem_autorizacao" };
    try {
      await analyzeCore(ctx, id, false, { homolog: true });
      await writeState({ ...state, queue: { ...q, done: [...q.done, id] } });
      return { ran: 1, ok: 1 };
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      // "Já está sendo analisada" não é falha: a próxima rodada tenta de novo.
      if (/sendo analisada/.test(msg)) return { ran: 0, reason: "em_andamento" };
      await writeState({ ...state, queue: { ...q, failed: { ...q.failed, [id]: msg } } });
      return { ran: 1, ok: 0 };
    }
  }

  return { contentAssess, contentEval, ragCheck, ragPublish, ragRemove, attendance, attendanceSet, homolog, homologMark, homologFlag, homologRun };
}
