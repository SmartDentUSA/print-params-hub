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