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