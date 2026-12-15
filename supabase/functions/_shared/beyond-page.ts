// Endereço da página de cada profissional da Comunidade BEYOND DIGITAL:
// /beyond/<primeiro nome>_<inicial do sobrenome>. O endereço é gravado uma vez e não muda mais.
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

export const beyondPageUrl = (slug: string, origin = "https://www.smartdent.com.br") => `${origin}/beyond/${slug}`;
