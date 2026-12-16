// Foto de perfil do WhatsApp do lead para o card do CRM.
// A API oficial não entrega a foto do cliente: a consulta é feita por um WhatsApp da equipe (Evolution), só leitura, sem enviar mensagem.
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3";
import { EVO_BASE } from "../_shared/evolution.ts";
import { MAX_PHOTO_BYTES, orderInstances, PHOTO_BUCKET, photoExt, photoUrlOf, shouldCheck } from "./logic.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
// Duas entradas: a mensagem recebida no número oficial (o lead e o telefone saem da própria mensagem) ou um pedido direto da equipe.
const Body = z.union([
  z.object({ inbox_id: z.string().uuid() }).strict(),
  z.object({ lead_id: z.string().uuid(), phone: z.string().regex(/^\d{10,15}$/), force: z.boolean().optional() }).strict(),
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "service not configured" }, 500);
  const db = createClient(url, serviceKey);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.flatten() }, 400);
  let lead_id: string, phone: string, force = false;
  if ("inbox_id" in parsed.data) {
    // Sem credencial de equipe: só vale para uma mensagem recente recebida no número oficial, já ligada a um lead.
    // Quem chama não escolhe o número consultado e não recebe nenhum dado do lead.
    const { data: msg } = await db.from("whatsapp_inbox").select("lead_id, phone, direction, instance_name, is_group, created_at").eq("id", parsed.data.inbox_id).maybeSingle();
    const digits = String(msg?.phone ?? "").replace(/\D/g, "");
    const recent = !!msg && Date.now() - new Date(msg.created_at).getTime() < 24 * 3_600_000;
    if (!msg || !recent || msg.direction !== "inbound" || msg.is_group || !String(msg.instance_name ?? "").startsWith("zernio:") || !msg.lead_id || !/^\d{10,15}$/.test(digits)) return json({ ok: true, skipped: "not_eligible" });
    lead_id = msg.lead_id; phone = digits;
  } else {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "unauthorized" }, 401);
    if (token !== serviceKey) {
      const { data: { user }, error } = await db.auth.getUser(token);
      if (error || !user) return json({ error: "unauthorized" }, 401);
      const { data: admin, error: roleError } = await db.rpc("has_role", { _user_id: user.id, _role: "admin" });
      if (roleError || !admin) return json({ error: "forbidden" }, 403);
    }
    ({ lead_id, phone } = parsed.data); force = !!parsed.data.force;
  }

  try {
    const { data: lead } = await db.from("lia_attendances").select("id").eq("id", lead_id).is("merged_into", null).maybeSingle();
    if (!lead) return json({ ok: true, skipped: "lead_not_found" });
    const { data: row } = await db.from("lead_wa_photos").select("storage_path, checked_at, failed_at").eq("lead_id", lead_id).maybeSingle();
    const now = new Date();
    if (!shouldCheck(row, now, force)) return json({ ok: true, skipped: "recently_checked" });

    const { data: members } = await db.from("team_members")
      .select("evolution_instance_name, evolution_api_key, evolution_base_url")
      .eq("ativo", true).eq("messaging_provider", "evolution").not("evolution_instance_name", "is", null).not("evolution_api_key", "is", null);
    const instances = orderInstances((members ?? []) as { evolution_instance_name: string; evolution_api_key: string; evolution_base_url: string | null }[]);

    let answered = false, photoUrl: string | null = null, source: string | null = null, shape = "";
    for (const inst of instances) {
      try {
        const base = String(inst.evolution_base_url || EVO_BASE).replace(/\/$/, "");
        const r = await fetch(`${base}/chat/fetchProfilePictureUrl/${encodeURIComponent(inst.evolution_instance_name)}`, {
          method: "POST", headers: { "Content-Type": "application/json", apikey: inst.evolution_api_key },
          body: JSON.stringify({ number: phone }), signal: AbortSignal.timeout(12_000),
        });
        if (!r.ok) { await r.text().catch(() => ""); shape += `${inst.evolution_instance_name}=http${r.status};`; continue; }
        const payload = await r.json().catch(() => null);
        answered = true;
        shape += `${inst.evolution_instance_name}=${photoUrlOf(payload) ? "foto" : "sem"};`;
        // Quem deixa a foto só para "meus contatos" aparece apenas para o WhatsApp que ele salvou: tenta os próximos.
        if (photoUrlOf(payload)) { photoUrl = photoUrlOf(payload); source = inst.evolution_instance_name; break; }
      } catch (e) { console.warn("[wa-lead-photo] instance failed", inst.evolution_instance_name, String(e).slice(0, 120)); }
    }
    const stamp = now.toISOString();
    if (!answered) {
      await db.from("lead_wa_photos").upsert({ lead_id, failed_at: stamp, updated_at: stamp }, { onConflict: "lead_id" });
      return json({ ok: false, reason: "no_instance_answered", tried: instances.length });
    }

    let path: string | null = null, detail = photoUrl ? "download_failed" : "no_visible_photo";
    if (photoUrl) {
      const img = await fetch(photoUrl, { signal: AbortSignal.timeout(15_000) });
      const type = img.headers.get("content-type");
      const bytes = img.ok && /^image\/(jpeg|png|webp)/i.test(type ?? "") ? new Uint8Array(await img.arrayBuffer()) : null;
      if (bytes && bytes.byteLength > 0 && bytes.byteLength <= MAX_PHOTO_BYTES) {
        path = `${lead_id}.${photoExt(type)}`;
        const up = await db.storage.from(PHOTO_BUCKET).upload(path, bytes, { contentType: type!.split(";")[0], upsert: true });
        if (up.error) throw new Error(`upload: ${up.error.message}`);
        detail = "stored";
      } else detail = `download_${img.status}_${(type ?? "sem-tipo").split(";")[0]}`;
    }
    // Contato sem foto visível (ou que removeu a foto): o arquivo antigo sai e o card volta às iniciais.
    if (row?.storage_path && row.storage_path !== path) await db.storage.from(PHOTO_BUCKET).remove([row.storage_path]);
    const { error } = await db.from("lead_wa_photos").upsert({ lead_id, storage_path: path, found: !!path, source_instance: source, checked_at: stamp, failed_at: null, updated_at: stamp }, { onConflict: "lead_id" });
    if (error) throw new Error(error.message);
    console.log(JSON.stringify({ event: "wa_lead_photo", found: !!path, detail, tried: shape }));
    return json({ ok: true, found: !!path, detail });
  } catch (e) {
    console.error("[wa-lead-photo]", e);
    return json({ error: "internal error" }, 500);
  }
});
