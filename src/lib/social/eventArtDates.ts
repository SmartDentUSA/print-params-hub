/** Event dates are calendar days in Brasília, not UTC instants. */
export function eventArtToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

/** Use the end date first; an undated event cannot be considered upcoming. */
export function eventArtDateFilter(today: string): string {
  return `end_date.gte.${today},and(end_date.is.null,start_date.gte.${today})`;
}