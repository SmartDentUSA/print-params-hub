// Briefing pré-reunião: para cada reunião agendada (CRM ou PipeRun) reúne tudo o que o
// sistema sabe do cliente (_shared/meeting-context.ts), gera o briefing e grava
// `reuniao_briefing` na timeline do lead, ligado ao negócio. Varredura idempotente.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { streamResponse } from "npm:@lovable.dev/ai-gateway@0.1.22";
import type {} from "../_shared/ai-gateway/models.d.ts";
import { addDealNote } from "../_shared/piperun-field-map.ts";
import { gatherMeetingContext, renderMeetingContext } from "../_shared/meeting-context.ts";
import { BRIEFING_EVENT, MEETING_CHANNELS, briefingDedupe, buildBriefingNote, claimable, eligible, meetingStart, type Briefing } from "./rules.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PIPERUN_API_KEY = Deno.env.get("PIPERUN_API_KEY") ?? "";
const PER_RUN = 2;

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
// deno-lint-ignore no-explicit-any
type Sb = SupabaseClient<any, "public", any>;
// deno-lint-ignore no-explicit-any
type Row = { id: string; lead_id: string; event_data: any; dedupe_hash: string | null; source_channel: string | null; entity_type: string | null; entity_id: string | null };

const S = { type: "string" } as const;
const SA = { type: "array", items: S } as const;
const obj = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const SCHEMA = obj({
  resumo_executivo: S, perfil: S,
  primeira_interacao: obj({ data: S, como: S }),
  origens: SA, indicacao_kol: S,
  estrutura_digital: obj({ scanner: S, impressora: S, outros: S, o_que_imprime: S }),
  interesse_atual: obj({ produto: S, contexto: S, mudanca_de_interesse: S }),
  historico_comercial: SA, compras: SA, conteudos_e_cursos: SA, reunioes_anteriores: SA, vendedores_anteriores: SA, anotacoes_relevantes: SA,
  argumentos: SA,
  objecoes: { type: "array", items: obj({ objecao: S, resposta: S }) },
  perguntas: SA, roteiro: SA, alertas: SA, lacunas: SA,
});

function whenSP(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
}

async function generate(context: string, c: { leadName: string; sellerName: string; when: string; title: string }): Promise<Briefing> {
  const prompt = `Você é gerente comercial sênior da Smart Dent (odontologia digital: scanners, impressoras 3D, resinas, CAD, cursos). Prepare o briefing que ${c.sellerName} vai ler antes da reunião "${c.title}" com ${c.leadName}, em ${c.when}.
Abaixo está TUDO o que o sistema registrou sobre ${c.leadName}: cadastro, respostas de formulários, negócios (o atual e os antigos), propostas, compras na loja, cursos, páginas acessadas, anotações, linha do tempo, reuniões anteriores (resumos e transcrições) e a ficha do produto de interesse.
Regras:
- Use SOMENTE os dados abaixo. Nunca invente fatos, datas, valores, equipamentos, eventos ou nomes. Quando o dado não existir, escreva "não registrado" (texto) ou deixe a lista vazia, e cite a falta em "lacunas".
- Compare as datas: diga o que ${c.leadName} procurou em cada época (ex.: scanner há um ano, impressora agora) em interesse_atual.mudanca_de_interesse; "sem mudança registrada" se não houver.
- primeira_interacao: data e como chegou à Smart Dent pela primeira vez.
- origens: de onde vieram as conversões (formulários, campanhas, congressos/eventos, indicações), com data quando houver.
- indicacao_kol: profissional parceiro que indicou, se os dados mostram; senão "nenhuma indicação registrada".
- estrutura_digital: o que já possui e usa (scanner, impressora, CAD e outros; o que imprime), pelas respostas e equipamentos registrados.
- historico_comercial: negócios anteriores e o atual (época, produto, vendedor, resultado, motivo de perda) e propostas enviadas.
- compras: o que já comprou (negócios ganhos e loja virtual). conteudos_e_cursos: cursos da Astron e conteúdos/páginas que acessou e o que isso indica de interesse.
- reunioes_anteriores: o que foi tratado, objeções e pendências de cada reunião anterior; leve esses resumos em conta em todo o briefing.
- vendedores_anteriores: com quem já conversou, do mais recente ao mais antigo.
- anotacoes_relevantes: anotações e mensagens que importam para esta reunião.
- argumentos: vantagens do produto de interesse para o caso deste cliente, apoiadas na ficha do produto e no histórico. Não cite preço nem especificação que não esteja na ficha.
- objecoes: objeções prováveis (as já ditas em reuniões/mensagens anteriores primeiro) e como responder a cada uma.
- perguntas: perguntas de descoberta para o que ainda não se sabe. roteiro: passos curtos para conduzir a reunião. alertas: riscos e cuidados (ex.: negócio perdido antes, outro vendedor já atendeu, pendência aberta).
- Não escreva links, perfis de rede social nem nomes de outros clientes: depoimentos, profissionais, clientes da região (raio de 30 km da cidade do cliente) e materiais do produto são anexados automaticamente.
- Chame o cliente pelo nome (${c.leadName}) e o vendedor pelo nome (${c.sellerName}). Nunca escreva "lead", "Oraculo SmartDent" nem "conta organizadora".
- Português do Brasil, frases curtas e objetivas; cada item de lista com até 30 palavras.

DADOS DO CLIENTE:
${context}`;
  const stream = await streamResponse({
    model: "openai/gpt-6-astra", reasoning: { effort: "low" },
    input: [{ role: "user", content: [{ type: "input_text", text: prompt }] }],
    text: { format: { type: "json_schema", name: "meeting_briefing", strict: true, schema: SCHEMA } },
  });
  let out = "";
  for await (const event of stream) {
    if (event.type === "response.output_text.delta") out += event.delta;
    else if (event.type === "response.refusal.delta") throw new Error("ai_refusal");
  }
  if (!out.trim()) throw new Error("ai_empty_output");
  return JSON.parse(out) as Briefing;
}

async function processRow(sb: Sb, row: Row): Promise<string> {
  const st = row.event_data ?? {};
  const dedupe = briefingDedupe(row, st);
  const { data: existing } = await sb.from("lead_activity_log").select("id, event_data, updated_at").eq("lead_id", row.lead_id).eq("event_type", BRIEFING_EVENT).eq("dedupe_hash", dedupe).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const ex = existing as any;
  if (!claimable(ex ? { status: ex.event_data?.status, attempts: ex.event_data?.attempts, updated_at: ex.updated_at } : null)) return "skipped";
  const now = new Date().toISOString();
  const startIso = new Date(meetingStart(st)).toISOString();
  const base = {
    title: st.title ?? st.calendar_title ?? "Reunião", scheduled_start: startIso, meet_url: st.meet_url ?? st.meeting_url ?? null,
    deal_id: st.deal_id ?? null, crm_deal_uuid: st.crm_deal_uuid ?? null, crm_activity_id: st.crm_activity_id ?? null,
    seller_name: st.seller_name ?? null, seller_team_member_id: st.seller_team_member_id ?? null, fonte: "crm-meeting-briefing",
  };
  const attempts = Number(ex?.event_data?.attempts ?? 0) + 1;
  let id: string = ex?.id;
  if (id) {
    // Retomada: só segue quem conseguir trocar o carimbo que acabou de ler.
    const { data: upd } = await sb.from("lead_activity_log").update({ event_data: { ...base, status: "generating", attempts }, updated_at: now } as never).eq("id", id).eq("updated_at", ex.updated_at).select("id");
    if (!upd?.length) return "skipped";
  } else {
    const { data: ins, error } = await sb.from("lead_activity_log").insert({
      lead_id: row.lead_id, event_type: BRIEFING_EVENT, event_timestamp: now,
      entity_type: row.entity_type ?? "piperun_deal", entity_id: row.entity_id ?? String(st.deal_id ?? st.crm_deal_uuid ?? ""), entity_name: "Briefing pré-reunião",
      source_channel: row.source_channel ?? "crm_nativo", dedupe_hash: dedupe, event_data: { ...base, status: "generating", attempts },
    } as never).select("id").single();
    if (error) { if (error.code === "23505") return "skipped"; throw new Error(`claim: ${error.message}`); }
    // deno-lint-ignore no-explicit-any
    id = (ins as any).id;
  }
  const save = async (data: Record<string, unknown>) => {
    const { error } = await sb.from("lead_activity_log").update({ event_data: { ...base, attempts, ...data }, updated_at: new Date().toISOString() } as never).eq("id", id);
    if (error) throw new Error(`save: ${error.message}`);
  };
  try {
    const ctx = await gatherMeetingContext(sb as never, { leadId: row.lead_id, crmDealUuid: st.crm_deal_uuid ?? null, piperunDealId: st.deal_id ?? null });
    const sellerName = String(st.seller_name ?? "").trim() || "Vendedor";
    const briefing = await generate(renderMeetingContext(ctx), { leadName: ctx.lead_name, sellerName, when: whenSP(startIso), title: String(base.title) });
    Object.assign(briefing, { regiao: ctx.support.base, depoimentos: ctx.support.depoimentos, profissionais: ctx.support.profissionais, clientes: ctx.support.clientes, materiais: ctx.support.materiais });
    let notePosted = false;
    if (Number(st.deal_id) && PIPERUN_API_KEY) {
      try { notePosted = (await addDealNote(PIPERUN_API_KEY, Number(st.deal_id), buildBriefingNote(briefing, { lead: ctx.lead_name, seller: sellerName }, whenSP(startIso)))).success; }
      catch (e) { console.warn("[meeting-briefing] note", String(e)); }
    }
    await save({ status: "done", generated_at: new Date().toISOString(), lead_name: ctx.lead_name, product: ctx.product || null, briefing, sources: ctx.sources, note_posted: notePosted });
    return "done";
  } catch (e) {
    const msg = String((e as Error).message ?? e).slice(0, 300);
    console.error("[meeting-briefing]", row.id, msg);
    await save({ status: "failed", last_error: msg }).catch(() => {});
    return "failed";
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!Deno.env.get("LOVABLE_API_KEY")) return json({ error: "ai_not_configured" }, 500);
  const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  // Varredura sem parâmetros: pública e idempotente (só reuniões futuras sem briefing; devolve contagens).
  const { data, error } = await sb.from("lead_activity_log").select("id, lead_id, event_data, dedupe_hash, source_channel, entity_type, entity_id")
    .eq("event_type", "reuniao_agendada").in("source_channel", [...MEETING_CHANNELS]).gte("event_timestamp", new Date(Date.now() - 45 * 86_400_000).toISOString())
    .order("event_timestamp", { ascending: false }).limit(80);
  if (error) return json({ error: "query_failed" }, 500);
  const counts: Record<string, number> = { done: 0, failed: 0, skipped: 0 };
  let worked = 0;
  for (const r of ((data ?? []) as unknown as Row[]).filter((r) => eligible(r.event_data ?? {}) || r.event_data?.briefing_requested === true)) {
    if (worked >= PER_RUN) break;
    let res = "failed";
    try { res = await processRow(sb, r); } catch (e) { console.error("[meeting-briefing] row", r.id, String(e)); }
    counts[res] = (counts[res] ?? 0) + 1;
    if (res !== "skipped") worked++;
  }
  return json({ ok: true, ...counts });
});
