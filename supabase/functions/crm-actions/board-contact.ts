/** Presentation-only fields from the canonical contact; no inferred equipment ownership. */
export function boardContact(lead?: Record<string, unknown>) {
  const text = (key: string) => typeof lead?.[key] === "string" ? String(lead[key]).trim() || null : null;
  const equipment = (key: string) => typeof lead?.[key] === "boolean" ? lead[key] : text(key);
  // Latest conversion is distinct from the immutable first-touch origin.
  const conversion = ["origem_campanha", "form_name", "piperun_origin_name"]
    .map(text).find((value) => value && !["unknown", "piperun_webhook", "piperun_webwook"].includes(value.toLowerCase())) ?? null;
  return {
    origem_lead: conversion,
    area_atuacao: text("area_atuacao"), especialidade: text("especialidade"),
    tem_scanner: equipment("tem_scanner"), tem_impressora: equipment("tem_impressora"),
    scanner_marca: text("scanner_marca"), equip_scanner: text("equip_scanner"),
    impressora_modelo: text("impressora_modelo"), equip_impressora: text("equip_impressora"),
    lead_status: text("lead_status"), omie_ultima_compra: text("omie_ultima_compra"),
    ltv_total: typeof lead?.ltv_total === "number" ? lead.ltv_total : null,
  };
}