import { classifyLinks } from "./logic.ts";

/** Only the catalog's exact identified resin may supply a public image; never model-provided media. */
export async function loadLinkedResinPhoto(sb: any, productId: string | null, reply: string): Promise<{ url: string; name: string } | null> {
  if (!productId || !classifyLinks(reply).ecommerce.length) return null;
  const { data: p, error } = await sb.from("system_a_catalog")
    .select("id, name, category, product_category, product_subcategory, image_url")
    .eq("id", productId).eq("active", true).eq("approved", true).maybeSingle();
  if (error) throw new Error(error.message);
  if (!p || !(["resin", "resinas"].includes(String(p.category).toLowerCase())
    || (/^\s*3\./.test(String(p.product_category)) && /^\s*3\.[12]\b/.test(String(p.product_subcategory))))) return null;
  let url = String(p.image_url ?? "").trim();
  if (!url) {
    const { data: rows, error: resinError } = await sb.from("resins").select("image_url").eq("system_a_product_id", productId).eq("active", true).limit(2);
    if (resinError) throw new Error(resinError.message);
    if (rows?.length === 1) url = String(rows[0].image_url ?? "").trim();
  }
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || !(u.hostname.endsWith(".supabase.co") && u.pathname.startsWith("/storage/v1/object/public/")
      || ["admin.smartdent.com.br", "www.smartdent.com.br"].includes(u.hostname))) return null;
    return { url: u.href, name: p.name };
  } catch { return null; }
}

/** Image failures must never suppress the price, coupon or store link. */
export async function sendResinPhoto(photo: { url: string; name: string } | null, send: (url: string, caption: string) => Promise<{ ok: boolean }>, record: (content: string) => Promise<void>): Promise<boolean> {
  if (!photo) return false;
  const result = await send(photo.url, `🧴 ${photo.name}`).catch(() => ({ ok: false }));
  if (!result.ok) return false;
  await record(photoRecord(photo.name));
  return true;
}
const CAPTION = /^🧴\s*/u;
export const photoRecord = (name: string) => `[Foto do catálogo: ${name}]`;
export const isPhotoCaption = (text: string) => CAPTION.test(text.trim());
/** Textos guardados que correspondem a uma mensagem enviada pelo número: a legenda da foto do catálogo é guardada como registro da foto. */
export function echoContents(sent: string): string[] {
  const t = sent.trim();
  return isPhotoCaption(t) ? [t, photoRecord(t.replace(CAPTION, "").trim())] : [t];
}
