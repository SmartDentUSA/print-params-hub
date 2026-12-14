// Foto do vendedor nos cards do funil: vem do cadastro da equipe (team_members.photo_url).
// Mesma ordem da regra de dono do negócio: código do vendedor primeiro; o nome só vale
// quando o negócio não tem código, para nunca mostrar a foto de outra pessoa.
export type SellerPhotoMember = { nome_completo: string | null; piperun_owner_id: string | null; photo_url: string | null; ativo?: boolean | null };

const nameKey = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const safeUrl = (v: unknown) => (typeof v === "string" && /^https:\/\//i.test(v.trim()) ? v.trim() : null);

export function sellerPhotoIndex(members: SellerPhotoMember[]) {
  const byId = new Map<string, string>(); const byName = new Map<string, string>();
  // Ativos por último, para prevalecerem sobre um cadastro antigo com o mesmo código ou nome.
  for (const m of [...members].sort((a, b) => Number(!!a.ativo) - Number(!!b.ativo))) {
    const url = safeUrl(m.photo_url);
    if (!url) continue;
    if (/^\d+$/.test(String(m.piperun_owner_id ?? ""))) byId.set(String(m.piperun_owner_id), url);
    if (nameKey(m.nome_completo)) byName.set(nameKey(m.nome_completo), url);
  }
  return (card: { owner_id?: number | string | null; owner_name?: string | null }): string | null =>
    card.owner_id != null && String(card.owner_id) !== "" ? byId.get(String(card.owner_id)) ?? null : byName.get(nameKey(card.owner_name)) ?? null;
}
