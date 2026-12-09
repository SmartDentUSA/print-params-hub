/** Shared public parameter formatting; never truncate stored fractional values. */
export function formatParameterValue(value: number | string | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return '—';
  return number.toLocaleString('pt-BR', {
    useGrouping: false,
    minimumFractionDigits: decimals,
    maximumFractionDigits: 20,
  });
}