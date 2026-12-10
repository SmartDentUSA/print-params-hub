// Regras do autoagendamento de palestrantes (smartops_events.speaker_rules).
// Evento sem regra salva mantém o comportamento anterior: 1 hora de intervalo
// e duração escolhida pelo palestrante.

export type SpeakerRules = { gap_minutes: number; duration_minutes: number | null };

export const DEFAULT_GAP_MINUTES = 60;

export function normalizeSpeakerRules(raw: unknown): SpeakerRules {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const gap = Number(r.gap_minutes);
  const dur = Number(r.duration_minutes);
  return {
    gap_minutes:
      r.gap_minutes !== null && r.gap_minutes !== undefined && r.gap_minutes !== "" &&
        Number.isFinite(gap) && gap >= 0 && gap <= 240
        ? Math.round(gap)
        : DEFAULT_GAP_MINUTES,
    duration_minutes: Number.isFinite(dur) && dur >= 10 && dur <= 480 ? Math.round(dur) : null,
  };
}

/** "45 min", "1 hora", "1h30". */
export function minutesLabel(m: number): string {
  if (m < 60) return `${m} min`;
  if (m === 60) return "1 hora";
  return m % 60 === 0 ? `${m / 60} horas` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

/**
 * Grade de inícios das apresentações. Com tempo fixo, cada início fica a
 * (tempo + intervalo) do anterior, para a grade refletir as regras do evento;
 * sem tempo fixo, continua de 1 em 1 hora.
 */
export function talkStartTimes(startMin: number, endMin: number, rules: SpeakerRules): string[] {
  const fmt = (t: number) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
  const dur = rules.duration_minutes;
  const step = dur ? Math.max(10, dur + rules.gap_minutes) : 60;
  const out: string[] = [];
  for (let t = startMin; t + (dur ?? 60) <= endMin && out.length < 200; t += step) out.push(fmt(t));
  return out;
}

type Window = { date: string; start: number; end: number };

/** Duas apresentações no mesmo dia colidem quando não sobra o intervalo entre elas. */
export function windowsConflict(a: Window, b: Window, gap: number): boolean {
  return a.date === b.date && a.start < b.end + gap && a.end + gap > b.start;
}

/** Campos definidos pela equipe no editor do evento; o palestrante não os vê nem altera. */
export const INTERNAL_SESSION_FIELDS = [
  "presentation_type",
  "seating",
  "reserved_seats",
  "language",
  "product_id",
  "product_name",
] as const;

type AnySession = Record<string, unknown> & { date?: string; start_time?: string };

const keyOf = (s: AnySession) => `${String(s.date ?? "").slice(0, 10)}|${String(s.start_time ?? "").slice(0, 5)}`;

/** Ao reagendar, mantém no mesmo dia/horário o que a equipe já definiu. */
export function carryInternalFields<T extends AnySession>(next: T[], previous: AnySession[]): T[] {
  const prev = new Map(previous.map((s) => [keyOf(s), s]));
  return next.map((s) => {
    const old = prev.get(keyOf(s));
    if (!old) return s;
    const kept: Record<string, unknown> = {};
    for (const f of INTERNAL_SESSION_FIELDS) {
      if (old[f] !== undefined && old[f] !== null && old[f] !== "") kept[f] = old[f];
    }
    return { ...s, ...kept };
  });
}

/** O que a agenda do palestrante recebe de cada horário. */
export function publicSession(s: AnySession) {
  return { date: s.date, start_time: s.start_time, end_time: s.end_time, theme: s.theme };
}
