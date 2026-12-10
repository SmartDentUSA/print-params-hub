import { assertEquals } from "jsr:@std/assert@1";
import { carryInternalFields, minutesLabel, normalizeSpeakerRules, publicSession, talkStartTimes, windowsConflict } from "./rules.ts";

Deno.test("evento sem regra mantém 1 hora de intervalo e duração livre", () => {
  assertEquals(normalizeSpeakerRules({}), { gap_minutes: 60, duration_minutes: null });
  assertEquals(normalizeSpeakerRules(null), { gap_minutes: 60, duration_minutes: null });
});

Deno.test("regra do evento define intervalo (inclusive zero) e tempo fixo", () => {
  assertEquals(normalizeSpeakerRules({ gap_minutes: 0, duration_minutes: 45 }), { gap_minutes: 0, duration_minutes: 45 });
  assertEquals(normalizeSpeakerRules({ gap_minutes: 30, duration_minutes: null }), { gap_minutes: 30, duration_minutes: null });
  assertEquals(normalizeSpeakerRules({ gap_minutes: -5, duration_minutes: 2 }), { gap_minutes: 60, duration_minutes: null });
});

Deno.test("intervalo entre apresentações bloqueia horários próximos", () => {
  const a = { date: "2027-01-10", start: 600, end: 660 }; // 10h–11h
  const b = { date: "2027-01-10", start: 660, end: 720 }; // 11h–12h
  assertEquals(windowsConflict(a, b, 0), false);
  assertEquals(windowsConflict(a, b, 30), true);
  assertEquals(windowsConflict(a, { ...b, start: 690, end: 750 }, 30), false);
  assertEquals(windowsConflict(a, { ...b, date: "2027-01-11" }, 60), false);
});

Deno.test("reagendar mantém produto, tipo, lugares e idioma do mesmo horário", () => {
  const prev: Record<string, unknown>[] = [{ date: "2027-01-10", start_time: "10:00", theme: "A", product_id: "p1", product_name: "Vitality", presentation_type: "hands_on", seating: "reservado", reserved_seats: 20, language: "pt" }];
  const next = carryInternalFields(
    [{ date: "2027-01-10", start_time: "10:00", theme: "Novo tema" }, { date: "2027-01-10", start_time: "14:00", theme: "B" }] as Record<string, unknown>[],
    prev,
  );
  assertEquals(next[0], { date: "2027-01-10", start_time: "10:00", theme: "Novo tema", product_id: "p1", product_name: "Vitality", presentation_type: "hands_on", seating: "reservado", reserved_seats: 20, language: "pt" });
  assertEquals(next[1], { date: "2027-01-10", start_time: "14:00", theme: "B" });
});

Deno.test("agenda do palestrante não recebe os campos internos", () => {
  assertEquals(
    publicSession({ date: "2027-01-10", start_time: "10:00", end_time: "11:00", theme: "A", presentation_type: "hands_on", product_name: "X" }),
    { date: "2027-01-10", start_time: "10:00", end_time: "11:00", theme: "A" },
  );
});

Deno.test("rótulo de minutos", () => {
  assertEquals([minutesLabel(45), minutesLabel(60), minutesLabel(90), minutesLabel(120)], ["45 min", "1 hora", "1h30", "2 horas"]);
});

Deno.test("grade segue tempo + intervalo quando o tempo é fixo", () => {
  // 45 min de apresentação + 30 min de intervalo, evento das 08:00 às 19:00
  const t = talkStartTimes(8 * 60, 19 * 60, { gap_minutes: 30, duration_minutes: 45 });
  assertEquals(t.slice(0, 4), ["08:00", "09:15", "10:30", "11:45"]);
  assertEquals(t[t.length - 1], "18:00"); // 18:00–18:45 cabe; 19:15 não
});

Deno.test("sem tempo fixo a grade continua de 1 em 1 hora", () => {
  assertEquals(talkStartTimes(8 * 60, 11 * 60, { gap_minutes: 30, duration_minutes: null }), ["08:00", "09:00", "10:00"]);
});
