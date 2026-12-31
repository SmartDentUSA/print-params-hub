/**
 * "Tem scanner" / "Tem impressora" vindos do PipeRun chegam como texto cru ("SIM — Medit",
 * "NÃO — Não digitaliza ainda", "sem scanner ou não definido"). A ficha guarda só SIM ou NÃO.
 */
const COLUMNS = { tem_scanner: "scanner_marca", tem_impressora: "impressora_modelo" } as const;
const NOT_A_BRAND = /^(ainda )?n[ãa]o(?![a-zà-ú])/i;

export function equipmentAnswerFields(
  column: keyof typeof COLUMNS,
  raw: unknown,
  lead?: Record<string, unknown> | null,
): Record<string, string> {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text || /não definido/i.test(text)) return {};
  const filled = (key: string) => String(lead?.[key] ?? "").trim();
  const match = text.match(/^(sim|n[ãa]o)(?:\s*[—–-]\s*(.*))?$/i);
  // Outro formato ("SIM, COM SCANNER ALUGADO") só preenche campo vazio.
  if (!match) return filled(column) ? {} : { [column]: text };

  const yes = match[1].toLowerCase() === "sim";
  const detail = (match[2] ?? "").trim();
  // "SIM — Não digitaliza ainda" se contradiz; não altera a ficha.
  if (yes && NOT_A_BRAND.test(detail)) return {};
  // Um "não" antigo do PipeRun não apaga um "sim" que a ficha já tem.
  if (!yes && /^sim\b/i.test(filled(column))) return {};
  const fields: Record<string, string> = { [column]: yes ? "SIM" : "NÃO" };
  if (yes && detail && !filled(COLUMNS[column])) fields[COLUMNS[column]] = detail;
  return fields;
}
