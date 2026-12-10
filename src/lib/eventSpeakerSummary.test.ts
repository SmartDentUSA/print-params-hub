import { test } from "node:test";
import assert from "node:assert/strict";
import { eventSpeakerSummary } from "./eventSpeakerSummary";

test("soma a capacidade e horas de todos os dias, sem somar intervalos", () => {
  const result = eventSpeakerSummary(["2027-01-27", "2027-01-28"], 480, 1200,
    { duration_minutes: 45, gap_minutes: 30 }, []);
  assert.equal(result.totalTalks, 20);
  assert.equal(result.totalMinutes, 900);
  assert.equal(result.availableCount, 20);
});

test("conta cada profissional uma vez e exclui horários ocupados e intervalos", () => {
  const result = eventSpeakerSummary(["2027-01-27", "2027-01-28"], 480, 720,
    { duration_minutes: 45, gap_minutes: 30 }, [
      { professional_id: "a", sessions: [{ date: "2027-01-27", start_time: "08:00", end_time: "08:45" }] },
      { professional_id: "a", sessions: [{ date: "2027-01-28", start_time: "08:00", end_time: "08:45" }] },
      { professional_id: "b", sessions: [{ date: "2027-01-27", start_time: "09:00", end_time: "09:45" }] },
      { professional_id: "c", sessions: [{ date: "2027-02-01", start_time: "08:00" }] },
    ]);
  assert.equal(result.professionals, 2);
  assert.deepEqual(result.available[0].times, ["10:30"]);
  assert.equal(result.availableCount, 3);
});

test("sem dias não inventa capacidade ou profissionais de apoio", () => {
  const result = eventSpeakerSummary([], 480, 1200, { duration_minutes: null, gap_minutes: 60 }, [{ name: "A" }]);
  assert.equal(result.totalTalks, 0);
  assert.equal(result.professionals, 0);
  assert.equal(result.availableCount, 0);
});

const confirmedEvent = () => eventSpeakerSummary(["2027-01-27", "2027-01-28"], 480, 720,
  { duration_minutes: 45, gap_minutes: 30 }, [
    { professional_id: "a", sessions: [
      { date: "2027-01-27", start_time: "08:00", end_time: "08:45" },
      { date: "2027-01-28", start_time: "09:15", end_time: "10:00" },
    ] },
    { professional_id: "b", sessions: [{ date: "2027-01-27", start_time: "09:15", end_time: "10:00" }] },
    { professional_id: "c", sessions: [{ date: "2027-02-01", start_time: "08:00", end_time: "08:45" }] },
  ]);

test("total de cursos soma todos os horários dos dois dias do evento", () => {
  assert.equal(confirmedEvent().totalTalks, 6);
});
test("cursos confirmados conta as três palestras dentro do evento", () => {
  assert.equal(confirmedEvent().confirmedCount, 3);
});
test("cursos disponíveis conta apenas os três horários ainda vagos", () => {
  assert.equal(confirmedEvent().availableCount, 3);
});
test("palestrantes confirmados conta dois profissionais, não três palestras", () => {
  assert.equal(confirmedEvent().professionals, 2);
});
test("horas totais soma seis horários de 45 minutos sem intervalos", () => {
  assert.equal(confirmedEvent().totalMinutes, 270);
});
test("horas confirmadas soma as três palestras de 45 minutos", () => {
  assert.equal(confirmedEvent().confirmedMinutes, 135);
});
test("horas disponíveis soma os três horários vagos de 45 minutos", () => {
  assert.equal(confirmedEvent().availableMinutes, 135);
});
test("horas confirmadas respeita a duração gravada de palestras antigas", () => {
  const result = eventSpeakerSummary(["2027-01-27"], 480, 720,
    { duration_minutes: 45, gap_minutes: 30 }, [
      { name: "A", sessions: [{ date: "2027-01-27", start_time: "08:00", end_time: "09:30" }] },
    ]);
  assert.equal(result.confirmedCount, 1);
  assert.equal(result.confirmedMinutes, 90);
  assert.equal(result.availableMinutes, 45);
});