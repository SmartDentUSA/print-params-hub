/** Presentation-only fields from the canonical contact; no inferred equipment ownership. */
export function boardContact(lead?: Record<string, unknown>) {
  const text = (key: string) => typeof lead?.[key] === "string" ? String(lead[key]).trim() || null : null;
  const equipment = (key: string) => typeof lead?.[key] === "boolean" ? lead[key] : text(key);
  return {
    origem_lead: text("origem_primeiro_contato") ?? text("origem_campanha") ?? text("form_name") ?? text("source"),
    area_atuacao: text("area_atuacao"), especialidade: text("especialidade"),
    tem_scanner: equipment("tem_scanner"), tem_impressora: equipment("tem_impressora"),
  };
}