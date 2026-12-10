import { talkStartTimes, type SpeakerRules } from "./eventSpeakerRules";

type Talk = { date?: string; start_time?: string; end_time?: string };
type Speaker = { professional_id?: string; speaker_slug?: string; instagram?: string; name?: string; sessions?: Talk[] };

const minutes = (time?: string) => {
  if (!time || !/^\d{2}:\d{2}/.test(time)) return null;
  const [h, m] = time.slice(0, 5).split(":").map(Number);
  return h < 24 && m < 60 ? h * 60 + m : null;
};

/** Event-wide capacity and free starts, independently of the selected speaker/day. */
export function eventSpeakerSummary(days: string[], start: number, end: number, rules: SpeakerRules, speakers: Speaker[]) {
  const dates = [...new Set(days)];
  const duration = rules.duration_minutes ?? 60;
  const slots = talkStartTimes(start, end, rules);
  const booked = speakers.flatMap((speaker) => (speaker.sessions ?? []).flatMap((talk) => {
    const from = minutes(talk.start_time);
    if (!talk.date || !dates.includes(talk.date) || from === null) return [];
    const to = minutes(talk.end_time);
    return [{ date: talk.date, from, to: to !== null && to > from ? to : from + 60 }];
  }));
  const professionals = new Set(speakers.filter((speaker) => (speaker.sessions ?? []).some((talk) =>
    talk.date && dates.includes(talk.date) && minutes(talk.start_time) !== null,
  )).map((speaker) => speaker.professional_id || speaker.speaker_slug ||
    (speaker.instagram || speaker.name || "").trim().toLowerCase()).filter(Boolean)).size;
  const available = dates.map((date) => ({
    date,
    times: slots.filter((time) => {
      const from = minutes(time);
      if (from === null) return false;
      return !booked.some((talk) => talk.date === date &&
        from < talk.to + rules.gap_minutes && from + duration + rules.gap_minutes > talk.from);
    }),
  }));
  return {
    totalTalks: dates.length * slots.length,
    totalMinutes: dates.length * slots.length * duration,
    confirmedCount: booked.length,
    confirmedMinutes: booked.reduce((sum, talk) => sum + talk.to - talk.from, 0),
    availableMinutes: available.reduce((sum, day) => sum + day.times.length * duration, 0),
    professionals,
    availableCount: available.reduce((sum, day) => sum + day.times.length, 0),
    available,
  };
}