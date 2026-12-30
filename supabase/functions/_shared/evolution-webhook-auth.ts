// Prova de origem dos avisos da Evolution: a própria chave de serviço (encaminhamento interno)
// ou a chave da instância que a Evolution envia no corpo do aviso (campo `apikey`).
// Nunca registra o valor da chave.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const same = (a: string, b: string) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

let cache: { at: number; keys: string[] } = { at: 0, keys: [] };
async function knownKeys(): Promise<string[]> {
  if (Date.now() - cache.at < 60_000 && cache.keys.length) return cache.keys;
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data } = await sb.from("team_members").select("evolution_api_key").not("evolution_api_key", "is", null);
  const keys = new Set<string>((data ?? []).map((r: { evolution_api_key: string | null }) => String(r.evolution_api_key ?? "").trim()).filter((k) => k.length >= 8));
  const global = (Deno.env.get("EVOLUTION_API_KEY") ?? "").trim();
  if (global.length >= 8) keys.add(global);
  cache = { at: Date.now(), keys: [...keys] };
  return cache.keys;
}

export type EvolutionProof = "service" | "instance_key" | "instance_verified" | "none";

// A chave que a Evolution manda no aviso é a da própria instância; confirmamos perguntando ao servidor
// da Evolution se ele aceita essa chave para essa instância. Resultado guardado por um tempo.
const verified = new Map<string, { ok: boolean; until: number }>();
async function verifyAtEvolution(instance: string, key: string): Promise<boolean> {
  if (!instance || instance.length > 120) return false;
  const id = `${instance}|${key}`;
  const hit = verified.get(id);
  if (hit && hit.until > Date.now()) return hit.ok;
  const base = (Deno.env.get("EVOLUTION_API_URL") ?? "http://82.25.75.61:8080").replace(/\/+$/, "");
  try {
    const r = await fetch(`${base}/instance/connectionState/${encodeURIComponent(instance)}`, {
      headers: { apikey: key }, signal: AbortSignal.timeout(6000),
    });
    await r.body?.cancel();
    if (r.ok) { verified.set(id, { ok: true, until: Date.now() + 6 * 3600_000 }); return true; }
    if ([400, 401, 403, 404].includes(r.status)) verified.set(id, { ok: false, until: Date.now() + 60_000 });
    return false;
  } catch {
    return false;
  }
}

// deno-lint-ignore no-explicit-any
export async function evolutionProof(req: Request, body: any): Promise<EvolutionProof> {
  const bearer = (req.headers.get("authorization") ?? "").replace(/^bearer\s+/i, "").trim();
  if (same(bearer, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "")) return "service";
  const sent = [body?.apikey, body?.apiKey, body?.token, req.headers.get("apikey"), req.headers.get("x-api-key")]
    .map((v) => String(v ?? "").trim()).filter((v) => v.length >= 8);
  if (!sent.length) return "none";
  const keys = await knownKeys();
  if (sent.some((s) => keys.some((k) => same(s, k)))) return "instance_key";
  const instance = String(
    (typeof body?.instance === "string" ? body.instance : body?.instance?.instanceName) ?? body?.instanceName ?? body?.instance_name ?? "",
  );
  for (const key of sent.slice(0, 2)) if (await verifyAtEvolution(instance, key)) return "instance_verified";
  return "none";
}
