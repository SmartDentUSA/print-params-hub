import { PRESENTATION_TYPES } from "./eventSpeakerRules";

type Speaker = { sessions?: { date?: string; start_time?: string; presentation_type?: string; product_id?: string; product_name?: string }[] };

const uniqueLabels = (values: string[]) => [...new Map(values.map((value) => [value.trim().toLocaleLowerCase("pt-BR"), value.trim()])).values()].filter(Boolean);

/** Uses only existing event audience selections and scheduled presentation bindings. */
export function eventInternalIndicators(speakers: Speaker[], areas: string[], specialties: string[]) {
  const sessions = speakers.flatMap((speaker) => speaker.sessions ?? []).filter((session) => session.date && session.start_time);
  const types = new Set(sessions.map((session) => session.presentation_type));
  const products = new Map<string, string>();
  for (const session of sessions) {
    const key = session.product_id || session.product_name?.trim().toLocaleLowerCase("pt-BR");
    if (key) products.set(key, session.product_name?.trim() || "Produto vinculado");
  }
  return [
    { label: "Tipos de palestras", items: PRESENTATION_TYPES.filter((type) => types.has(type.value)).map((type) => type.label) },
    { label: "Área de atuação", items: uniqueLabels(areas) },
    { label: "Especialidades impactadas", items: uniqueLabels(specialties) },
    { label: "Produtos apresentados do portfólio", items: [...products.values()] },
  ];
}