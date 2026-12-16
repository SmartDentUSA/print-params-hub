/** Calendar dates are compared in Brazil, without expiring a course during its last day. */
export function courseToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function isCurrentPublicCourse(
  course: { start_date?: string | null; end_date?: string | null },
  today = courseToday(),
): boolean {
  const lastDate = course.end_date || course.start_date;
  return !lastDate || lastDate.slice(0, 10) >= today;
}