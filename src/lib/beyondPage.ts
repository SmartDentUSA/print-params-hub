export { beyondPageSlugBase, beyondPageSlugCandidate, beyondPageStoredSlug, beyondPagePublicSlug, beyondPageUrl } from "../../supabase/functions/_shared/beyond-page";

/** Abas do Portal Profissional Parceiro que não aparecem na página da Comunidade BEYOND DIGITAL. */
export const BEYOND_HIDDEN_SECTIONS = ["contrato", "comissao", "visao", "precos", "cursos"] as const;
