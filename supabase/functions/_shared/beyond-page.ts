// Endereço público: /kol/<primeiro nome>.<inicial do sobrenome>.
// O identificador antigo com "_" permanece gravado para preservar sessões e links existentes.
const TITLES = new Set(["dr", "dra", "prof", "profa", "sr", "sra"]);

/** "Dra. Érika de Souza Lima" → "erika_l"; nome único → só o primeiro nome. */
export function beyondPageSlugBase(name: string | null | undefined): string {
  const words = String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w && !TITLES.has(w));
  if (!words.length) return "profissional";
  const first = words[0].slice(0, 40);
  return words.length > 1 ? `${first}_${words[words.length - 1][0]}` : first;
}

/** Homônimos recebem um número no fim: danilo_h, danilo_h2, danilo_h3… */
export const beyondPageSlugCandidate = (base: string, attempt: number) => (attempt <= 1 ? base : `${base}${attempt}`);

/** Converte o endereço público novo ou antigo para o identificador estável gravado no cadastro. */
export const beyondPageStoredSlug = (slug: unknown) => String(slug ?? "").trim().toLowerCase().replace(".", "_");

/** O endereço público usa ponto; o cadastro e as sessões continuam usando o identificador original. */
export const beyondPagePublicSlug = (slug: unknown) => String(slug ?? "").trim().toLowerCase().replace("_", ".");

export const beyondPageUrl = (slug: string, origin = "https://www.smartdent.com.br") =>
  `${origin.replace(/\/$/, "")}/kol/${beyondPagePublicSlug(slug)}`;
