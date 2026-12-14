// ads-control — pausar, ativar e mudar orçamento de campanhas e anúncios pela Zernio.
// Só administradores: a alteração mexe em dinheiro investido.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { isAdminUser } from "../_shared/admin-role.ts";
import { AD_PLATFORMS, budgetProblem, buildZernioWrite, refusalMessage, safeId, type AdControlInput } from "./rules.ts";

const ZERNIO_BASE = "https://zernio.com/api/v1";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

const id = z.string().refine(safeId, "Identificador inválido.");
const platform = z.enum(AD_PLATFORMS);
const status = z.enum(["active", "paused"]);
const amount = z.number().superRefine((v, ctx) => {
  const problem = budgetProblem(v);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});
const budgetType = z.enum(["daily", "lifetime"]);

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("campaign_status"), campaignId: id, platform, status }),
  z.object({ action: z.literal("ad_status"), adId: id, status }),
  z.object({ action: z.literal("campaign_budget"), campaignId: id, platform, amount, budgetType }),
  z.object({ action: z.literal("adset_budget"), adSetId: id, platform, amount, budgetType }),
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Faça login para controlar os anúncios." }, 401);
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? "", {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) return json({ error: "Faça login para controlar os anúncios." }, 401);

    const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
    let admin = false;
    try {
      admin = await isAdminUser(service, user.id);
    } catch (e) {
      console.error("[ads-control] permissão", e);
      return json({ error: "Não foi possível confirmar sua permissão agora. Tente de novo." }, 503);
    }
    if (!admin) return json({ error: "Só administradores pausam, ativam ou mudam o orçamento dos anúncios." }, 403);

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      const first = parsed.error.issues[0]?.message ?? "Pedido inválido.";
      return json({ error: first, fields: parsed.error.flatten().fieldErrors }, 400);
    }
    const input = parsed.data as AdControlInput;

    const key = Deno.env.get("ZERNIO_API_KEY");
    if (!key) return json({ error: "A ligação com a Zernio não está configurada." }, 500);

    const write = buildZernioWrite(input);
    console.log(`[ads-control] ${user.email ?? user.id} ${JSON.stringify(input)}`);
    const res = await fetch(`${ZERNIO_BASE}${write.path}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(write.body),
    });
    const text = await res.text();
    let payload: unknown = null;
    try { payload = JSON.parse(text); } catch { payload = { raw: text.slice(0, 500) }; }

    if (!res.ok) {
      console.error(`[ads-control] zernio ${write.path} -> ${res.status}: ${text.slice(0, 1000)}`);
      const httpStatus = res.status >= 500 ? 502 : res.status === 401 ? 502 : res.status;
      return json({ error: refusalMessage(input.action, res.status, payload) }, httpStatus);
    }
    return json({ ok: true, result: payload });
  } catch (e) {
    console.error("[ads-control] falha", e);
    return json({ error: "Não foi possível concluir a alteração. Confira o anúncio antes de tentar de novo." }, 500);
  }
});
