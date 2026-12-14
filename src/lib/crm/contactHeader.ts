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

export type CsSignals = { treinamento: { status: string; date: string | null } | null; nps: { score: number | null; date: string | null } | null };
const TRAINING_STATUS: Record<string, string> = { agendado: "Treinamento agendado", finalizado: "Treinamento finalizado" };

/** A calendar day ("2027-01-25") is shown as written; parsing it as a timestamp would shift it to the day before in Brazil. */
const dayOr = (v: string, date: (v: string) => string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); return m ? `${m[3]}/${m[2]}/${m[1]}` : date(v); };
/** CS card lines: what happened and when; never a guess when there is no record. */
export function csTrainingLabel(t: CsSignals["treinamento"], date: (v: string) => string): string {
  if (!t) return "Sem treinamento";
  return [TRAINING_STATUS[t.status] ?? `Treinamento ${t.status}`, t.date ? dayOr(t.date, date) : ""].filter(Boolean).join(" · ");
}
export function csNpsLabel(n: CsSignals["nps"], date: (v: string) => string): string {
  if (!n) return "Não respondido";
  return [n.score == null ? "NPS respondido" : `NPS ${n.score}`, n.date ? dayOr(n.date, date) : ""].filter(Boolean).join(" · ");
}
