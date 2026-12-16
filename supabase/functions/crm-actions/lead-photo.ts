// Foto de perfil do WhatsApp do lead (guardada por wa-lead-photo). Só apresentação: qualquer falha devolve o card com as iniciais.
// deno-lint-ignore no-explicit-any
type Sb = any;
const BUCKET = "lead-photos";
const TTL_SECONDS = 6 * 3600;

export async function leadPhotoUrls(sb: Sb, leadIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const paths = new Map<string, string>();
    for (let offset = 0; offset < leadIds.length; offset += 200) {
      const { data } = await sb.from("lead_wa_photos").select("lead_id, storage_path").eq("found", true).in("lead_id", leadIds.slice(offset, offset + 200));
      for (const row of data ?? []) if (row.storage_path) paths.set(row.storage_path, row.lead_id);
    }
    if (!paths.size) return out;
    const { data: signed } = await sb.storage.from(BUCKET).createSignedUrls([...paths.keys()], TTL_SECONDS);
    for (const s of signed ?? []) { const leadId = s.path ? paths.get(s.path) : null; if (leadId && s.signedUrl) out.set(leadId, s.signedUrl); }
  } catch (e) { console.warn("[crm-actions] lead photos", String(e).slice(0, 160)); }
  return out;
}
