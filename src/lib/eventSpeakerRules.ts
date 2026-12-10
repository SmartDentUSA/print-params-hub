/**
 * Regras do autoagendamento de palestrantes de um evento e os campos internos
 * de cada palestra. Os valores gravados são as chaves; os rótulos são só tela.
 * O servidor aplica a mesma leitura em event-speaker-booking/rules.ts.
 */
export type SpeakerRules = { gap_minutes: number; duration_minutes: number | null };

export const DEFAULT_GAP_MINUTES = 60;
export const GAP_OPTIONS = [0, 15, 30, 45, 60, 90, 120];
export const FIXED_DURATION_OPTIONS = [15, 20, 30, 45, 60, 90, 120, 150, 180, 240];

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

export const PRESENTATION_TYPES = [
  { value: "hands_on", label: "Hands On" },
  { value: "demonstracao_ao_vivo", label: "Demonstração ao vivo" },
  { value: "apresentacao_de_casos", label: "Apresentação de casos" },
  { value: "lancamento_de_produto", label: "Lançamento de produto" },
  { value: "apresentacao_de_equipamentos", label: "Apresentação de equipamentos" },
  { value: "entrevista_ao_vivo", label: "Entrevista ao vivo" },
] as const;

export const SEATING_OPTIONS = [
  { value: "aberto", label: "Local aberto" },
  { value: "reservado", label: "Lugares reservados" },
  { value: "ambos", label: "Ambos" },
] as const;

export const LANGUAGE_OPTIONS = [
  { value: "pt", label: "Português" },
  { value: "en", label: "Inglês" },
  { value: "es", label: "Espanhol" },
  { value: "fr", label: "Francês" },
  { value: "it", label: "Italiano" },
  { value: "de", label: "Alemão" },
] as const;

/** Lugares reservados só existem quando a palestra não é apenas em local aberto. */
export const seatingHasReservedSeats = (seating?: string | null) => seating === "reservado" || seating === "ambos";
