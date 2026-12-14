// crm-proposal-public — página do cliente para a proposta do CRM.
// Público, sem login: o acesso é o token aleatório do link. Só devolve a proposta daquele token
// (com os dados de contrato autorizados no cabeçalho) e registra abertura, aceite, pedido de alteração ou recusa.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { addDealNote } from "../_shared/piperun-field-map.ts";
import { acceptanceText, DECISION_STATUS, isAwaitingAnswer, OPEN_STATUSES, publicProposalView, responseBlock, sha256Hex, proposalContentVersion, proposalLink } from "../_shared/crm-proposal-link.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const PIPERUN_KEY = Deno.env.get("PIPERUN_API_KEY") ?? "";
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const brl = (n: unknown) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(n) || 0);

const token = z.string().regex(/^[a-f0-9]{64}$/);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("view"), token, preview: z.boolean().optional(), refresh: z.boolean().optional() }),
  z.object({ action: z.literal("respond"), token, decision: z.enum(["aceitar", "alterar", "recusar"]), version: token, name: z.string().trim().max(160).optional(), note: z.string().trim().max(2000).optional() }),
]);

// deno-lint-ignore no-explicit-any
const view = async (p: any, now: Date) => ({ ...publicProposalView(p, now), version: await proposalContentVersion(p) });

// deno-lint-ignore no-explicit-any
async function timeline(p: any, type: string, key: string, data: Record<string, unknown>) {
  if (!p.lead_id) return;
  const [{ data: lead }, { data: deal }] = await Promise.all([
    sb.from("lia_attendances").select("id, merged_into").eq("id", p.lead_id).maybeSingle(),
    sb.from("deals").select("id, piperun_deal_id, deal_title").eq("id", p.deal_id).maybeSingle(),
  ]);
  const leadId = lead?.merged_into ?? lead?.id;
  if (!leadId) return;
  const { error } = await sb.from("lead_activity_log").insert({
    lead_id: leadId, event_type: type, event_timestamp: new Date().toISOString(),
    event_data: { number: p.number, total: p.totals?.total ?? null, ...data, deal_id: deal?.piperun_deal_id ?? null, crm_deal_uuid: p.deal_id, by: p.created_by_name ?? null },
    entity_type: "deal", entity_id: String(deal?.piperun_deal_id ?? p.deal_id), entity_name: deal?.deal_title ?? null,
    source_channel: "crm_nativo", dedupe_hash: `crm:${type}:${key}`,
  });
  if (error) console.warn("[crm-proposal-public] timeline", type, error.message);
  return deal;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido." }, 405);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: "Link de proposta inválido." }, 400);
  const input = parsed.data;
  try {
    let { data: p } = await sb.from("crm_proposals").select("*").eq("public_token", input.token).maybeSingle();
    // Previously rotated links are aliases only when an immutable native snapshot proves the exact token.
    if (!p) {
      const { data: snapshot } = await sb.from("lead_activity_log").select("entity_id")
        .eq("event_type", "crm_proposal").eq("source_channel", "crm_nativo")
        .eq("event_data->>link", proposalLink(input.token)).limit(1).maybeSingle();
      if (snapshot?.entity_id) p = (await sb.from("crm_proposals").select("*").eq("id", snapshot.entity_id).maybeSingle()).data;
    }
    if (!p) return json({ ok: false, error: "Proposta não encontrada. Peça um novo link ao seu consultor." }, 404);
    const now = new Date();

    if (input.action === "view") {
      if (input.preview || input.refresh || p.status === "cancelada") return json({ ok: true, proposal: await view(p, now) });
      const first = !p.first_opened_at;
      const patch: Record<string, unknown> = { open_count: (p.open_count ?? 0) + 1, last_opened_at: now.toISOString() };
      if (first) patch.first_opened_at = now.toISOString();
      if (p.status === "emitida" || p.status === "enviada") patch.status = "visualizada";
      // A primeira abertura é reivindicada de forma atômica para gerar um único registro na timeline.
      let q = sb.from("crm_proposals").update(patch).eq("id", p.id).eq("public_token", p.public_token);
      q = q.eq("status", p.status);
      if (first) q = q.is("first_opened_at", null);
      const { data: upd } = await q.select("*").maybeSingle();
      if (first && upd) await timeline(upd, "crm_proposal_opened", `${p.id}:${await proposalContentVersion(p)}`, {});
      else if (first && !upd) await sb.from("crm_proposals").update({ open_count: (p.open_count ?? 0) + 1, last_opened_at: now.toISOString() }).eq("id", p.id).eq("public_token", p.public_token);
      return json({ ok: true, proposal: await view(upd ?? p, now) });
    }

    if (input.version !== await proposalContentVersion(p)) return json({ ok: false, error: "A proposta foi atualizada. Confira os novos itens e valores antes de responder.", proposal: await view(p, now) }, 409);
    const block = responseBlock(p, input.decision, { name: input.name, note: input.note }, now);
    if (block) return json({ ok: false, error: block, proposal: await view(p, now) }, 409);
    const status = DECISION_STATUS[input.decision];
    const ip = (req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;
    const ua = (req.headers.get("user-agent") || "").slice(0, 400) || null;
    const patch: Record<string, unknown> = {
      status, responded_at: now.toISOString(), response_note: input.note || null, accepted_ip: ip, accepted_user_agent: ua,
      file_id: null, // o PDF é gerado de novo com o registro da resposta
    };
    if (!p.first_opened_at) Object.assign(patch, { first_opened_at: now.toISOString(), last_opened_at: now.toISOString(), open_count: Math.max(1, p.open_count ?? 0) });
    if (input.decision === "aceitar") Object.assign(patch, { accepted_name: input.name, accepted_text_hash: await sha256Hex(acceptanceText(p)) });
    // Só responde quem chegar primeiro: a troca de situação é condicional.
    const { data: done } = await sb.from("crm_proposals").update(patch).eq("id", p.id).eq("public_token", p.public_token).eq("updated_at", p.updated_at).in("status", [...OPEN_STATUSES]).select("*").maybeSingle();
    if (!done) {
      const { data: cur } = await sb.from("crm_proposals").select("*").eq("id", p.id).eq("public_token", p.public_token).maybeSingle();
      if (!cur) return json({ ok: false, error: "Esta versão foi substituída. Peça o novo link ao seu consultor." }, 409);
      return json({ ok: false, error: isAwaitingAnswer(cur?.status) ? "Não foi possível registrar a resposta. Tente de novo." : "Esta proposta já foi respondida.", proposal: await view(cur ?? p, now) }, 409);
    }
    const type = input.decision === "aceitar" ? "crm_proposal_accepted" : input.decision === "alterar" ? "crm_proposal_change_requested" : "crm_proposal_refused";
    const deal = await timeline(done, type, `${p.id}:${input.version}`, {
      note: input.note || null, accepted_name: done.accepted_name ?? null, ip, text_hash: done.accepted_text_hash ?? null, responded_at: done.responded_at,
    });
    const pid = Number(deal?.piperun_deal_id);
    if (PIPERUN_KEY && Number.isFinite(pid) && pid > 0) {
      const title = input.decision === "aceitar" ? `aceita pelo cliente (${esc(done.accepted_name)})` : input.decision === "alterar" ? "com alteração solicitada pelo cliente" : "recusada pelo cliente";
      await addDealNote(PIPERUN_KEY, pid,
        `<b>Proposta ${esc(done.number)}</b> ${title} pelo link (CRM Smart Dent)<br>Total: ${esc(brl(done.totals?.total))}` +
        (input.note ? `<br>Mensagem do cliente: ${esc(input.note)}` : "") +
        (input.decision === "aceitar" ? `<br>Registro do aceite: IP ${esc(ip ?? "não informado")} · código ${esc(done.accepted_text_hash)}` : ""),
      ).catch((e) => console.warn("[crm-proposal-public] nota PipeRun", e));
    }
    return json({ ok: true, proposal: await view(done, now) });
  } catch (e) {
    console.error("[crm-proposal-public]", e);
    return json({ ok: false, error: "Não foi possível abrir a proposta agora. Tente de novo em instantes." }, 500);
  }
});
