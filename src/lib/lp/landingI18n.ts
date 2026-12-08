/**
 * Tradução de apresentação das landing pages: sobrepõe os textos traduzidos ao conteúdo em português.
 * Cada texto só é aplicado enquanto o original (src) for igual ao texto atual; o que mudou volta ao português.
 */
export type LandingLang = "pt" | "en" | "es";
export type LandingI18nEntry = { src: string; text: string };
export type LandingI18n = Partial<Record<"en" | "es", { strings?: Record<string, LandingI18nEntry>; updated_at?: string }>>;

function getAt(obj: unknown, path: string): unknown {
  let cur: any = obj;
  for (const key of path.split(".")) {
    if (cur == null) return undefined;
    cur = cur[key];
  }
  return cur;
}

function setAt(obj: any, path: string, value: string) {
  const keys = path.split(".");
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    if (cur == null) return;
    cur = cur[keys[i]];
  }
  if (cur != null) cur[keys[keys.length - 1]] = value;
}

export function hasLandingTranslation(i18n: unknown, lang: LandingLang): boolean {
  if (lang === "pt") return false;
  const strings = (i18n as LandingI18n | null)?.[lang]?.strings;
  return !!strings && Object.keys(strings).length > 0;
}

const FIXED: Record<"en" | "es", { specialist: string; faq: string; inlineForm: string; regional: string; implementation: string; listen: string }> = {
  en: {
    specialist: "Talk to a Specialist",
    faq: "Frequently asked questions",
    inlineForm: "Fill in the form and talk to a specialist",
    regional: "Safe and compliant use of the license",
    implementation: "Implementation, activation, training and support",
    listen: "Listen to the explanation",
  },
  es: {
    specialist: "Hablar con un Especialista",
    faq: "Preguntas frecuentes",
    inlineForm: "Complete el formulario y hable con un especialista",
    regional: "Uso seguro y regular de la licencia",
    implementation: "Implementación, activación, capacitación y soporte",
    listen: "Escuchar la explicación",
  },
};

/** Conteúdo no idioma do visitante; sem tradução pronta devolve o próprio conteúdo em português. */
export function localizeLandingContent<T>(content: T, i18n: unknown, lang: LandingLang): T {
  if (!content || lang === "pt" || !hasLandingTranslation(i18n, lang)) return content;
  const strings = (i18n as LandingI18n | null)?.[lang]?.strings;
  if (!strings) return content;
  const out: any = JSON.parse(JSON.stringify(content));
  for (const [path, entry] of Object.entries(strings)) {
    if (!entry || typeof entry.text !== "string" || !entry.text.trim()) continue;
    if (getAt(content, path) === entry.src) setAt(out, path, entry.text);
  }
  // Títulos que o modelo preenche sozinho quando o editor os deixa em branco.
  const f = FIXED[lang];
  if (out.hero && !String(out.hero.secondaryCta ?? "").trim()) out.hero.secondaryCta = f.specialist;
  if (out.hero?.audio && !out.hero.audio.label) out.hero.audio.label = f.listen;
  if (out.faq && out.faq.title == null) out.faq.title = f.faq;
  if (out.regionalRules && out.regionalRules.title == null) out.regionalRules.title = f.regional;
  if (out.implementation && out.implementation.title == null) out.implementation.title = f.implementation;
  if (out.inlineForm?.title == null) out.inlineForm = { ...(out.inlineForm ?? {}), title: f.inlineForm };
  return out as T;
}
