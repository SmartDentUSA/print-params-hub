import type { ClickOrigin } from "../_shared/click-origin.ts";

// Existing official SDR; resolve its linked account instead of freezing a phone in shared links.
const SDR_AGENT_ID = "8ce3dc7d-dbef-4657-ae90-bc903a6e7c80";
const COMMERCIAL_TYPES = ["product", "resin", "Resinas", "consumables", "Serviços"];

export function officialSdrUrl(phone: string, formName: string, productName?: string | null, origin?: ClickOrigin | null): string | null {
  const number = String(phone).replace(/\D/g, "");
  if (!/^[1-9]\d{9,14}$/.test(number)) return null;
  const subject = productName?.trim() || "os produtos da Smart Dent";
  const text = `Olá! Quero saber mais sobre ${subject}. Vim de: ${formName.trim()}.${origin ? ` Canal: ${origin}.` : ""}`;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

export async function resolveOfficialSdr(sb: any, slug: string, origin: ClickOrigin | null, sim?: string | null): Promise<string | null> {
  const { data: form, error: formError } = await sb.from("smartops_forms")
    .select("id, name, product_catalog_id, form_purpose, active").eq("slug", slug).maybeSingle();
  if (formError) throw formError;
  if (!form?.active || !["sdr_captacao", "captacao"].includes(form.form_purpose)) return null;
  const { data: agent, error: agentError } = await sb.from("crm_agents")
    .select("instance_ids").eq("id", SDR_AGENT_ID).eq("is_active", true).maybeSingle();
  if (agentError) throw agentError;
  if (!agent?.instance_ids?.length) return null;
  const { data: accounts, error: accountError } = await sb.from("social_zernio_accounts")
    .select("handle").in("id", agent.instance_ids).eq("platform", "whatsapp").eq("active", true);
  if (accountError) throw accountError;
  // Ambiguous configuration must not silently send customers to another number.
  if (accounts?.length !== 1) return null;
  let productId = form.product_catalog_id;
  const productSim = String(sim || "").match(/^p-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  if (productSim) productId = productSim[1];
  let productName: string | null = null;
  if (productId) {
    const { data: product, error } = await sb.from("system_a_catalog").select("name")
      .eq("id", productId).eq("active", true).eq("approved", true).in("category", COMMERCIAL_TYPES).maybeSingle();
    if (error) throw error;
    productName = product?.name || null;
  }
  return officialSdrUrl(accounts[0].handle || "", form.name, productName, origin);
}