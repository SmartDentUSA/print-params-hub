// Comprovante curto de que quem chama acabou de enviar um cadastro deste lead.
// A entrada pública devolve o comprovante; funções que agem sobre o lead só aceitam
// visitantes que o apresentem (equipe e servidor seguem pela regra normal).
const enc = new TextEncoder();

async function mac(text: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signLeadTicket(leadId: string, ttlSeconds = 1800, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + ttlSeconds;
  return `${exp}.${await mac(`lead-ticket:${leadId}:${exp}`)}`;
}

export async function verifyLeadTicket(leadId: unknown, ticket: unknown, now = Date.now()): Promise<boolean> {
  if (typeof leadId !== "string" || typeof ticket !== "string" || !leadId) return false;
  const [expRaw, sig] = ticket.split(".");
  const exp = Number(expRaw);
  if (!Number.isInteger(exp) || !sig || exp < Math.floor(now / 1000)) return false;
  const want = await mac(`lead-ticket:${leadId}:${exp}`);
  if (want.length !== sig.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= want.charCodeAt(i) ^ sig.charCodeAt(i);
  return d === 0;
}
