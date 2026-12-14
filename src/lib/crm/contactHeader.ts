/** Only declared equipment labels; never turn a yes/no answer into a brand. */
export function declaredEquipment(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const label = value.trim();
    if (!label || /^(sim|não|nao|true|false|yes|no|não informado|nao informado|nenhum|nenhuma|n\/a|-)$/i.test(label)) continue;
    return label;
  }
  return "Marca não informada";
}

/** Saved answers sometimes arrive as a JSON list ('["IMPLANTODONTISTA"]'); show them as plain text. */
export function plainValue(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!/^\[.*\]$/s.test(text)) return text;
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list.map((v) => String(v ?? "").trim()).filter(Boolean).join(", ") : text;
  } catch { return text; }
}
