import test from "node:test";
import assert from "node:assert/strict";
import { addBlockedDate, agentProblems, aiResolvedShare, copyMonday, formatDuration, toDraft, type AgentDraft } from "./agents.ts";

const day = (enabled: boolean, from = "09:00", to = "18:00") => ({ enabled, from, to });
const schedule = () => ({ enabled: true, timezone: "America/Sao_Paulo", days: [day(true), day(true), day(true), day(true), day(true), day(true), day(false)] });
const tool = () => ({ enabled: false, triggers: [], examples: [] });
const defaults = (): AgentDraft => ({
  name: "", assistant_name: "", personality: "", welcome_message: "", company_name: "Smart Dent", company_description: "", instructions: "",
  is_active: false, is_default: false, instance_ids: [], conversion_origin: "",
  settings: { temperature: 0.7, debounce_seconds: 20, wait_cadence: true, segment_limit: 350, segment_min: 20, history_max: 30, hours: schedule() },
  tools: { update_status: tool(), add_tag: tool(), remove_tag: tool(), update_contact: tool(), stop_ai: tool() },
  followup: { enabled: false, statuses: ["Sem resultado"], mark_no_result: true, schedule: schedule(), steps: [] },
});

test("copiar de segunda muda só os dias abertos", () => {
  const s = schedule(); s.days[0] = day(true, "08:00", "17:00");
  const out = copyMonday(s);
  assert.deepEqual(out.days[3], day(true, "08:00", "17:00"));
  assert.deepEqual(out.days[6], day(false));
});

test("agente sem nome, com horário invertido ou etapa vazia não salva", () => {
  const a = defaults();
  assert.equal(agentProblems(a).length, 2);
  a.name = "Agente"; a.assistant_name = "Lia";
  assert.deepEqual(agentProblems(a), []);
  a.settings.hours.days[0] = day(true, "18:00", "09:00");
  a.followup.steps = [{ wait_value: 30, wait_unit: "minutes", prompt: " " }];
  assert.equal(agentProblems(a).length, 2);
});

test("agente antigo abre com os padrões que faltam", () => {
  const d = toDraft({ id: "x", name: "A", assistant_name: "B", personality: null as unknown as string, settings: { temperature: 0.2 } as AgentDraft["settings"], tools: {} as AgentDraft["tools"] }, defaults());
  assert.equal(d.personality, "");
  assert.equal(d.settings.temperature, 0.2);
  assert.equal(d.settings.segment_limit, 350);
  assert.equal(d.tools.stop_ai.enabled, false);
});

test("instâncias do agente: marca sem repetir e desmarca", async () => {
  const { toggleInstance } = await import("./agents.ts");
  assert.deepEqual(toggleInstance(["a"], "b", true), ["a", "b"]);
  assert.deepEqual(toggleInstance(["a", "b"], "b", true), ["a", "b"]);
  assert.deepEqual(toggleInstance(["a", "b"], "a", false), ["b"]);
});

test("Dashboard Agentes: duração média e parte resolvida pela IA", () => {
  assert.equal(formatDuration(null), "Sem dados");
  assert.equal(formatDuration(45), "45 s");
  assert.equal(formatDuration(600), "10 min");
  assert.equal(formatDuration(5400), "1 h 30 min");
  assert.equal(aiResolvedShare({}), null);
  assert.equal(aiResolvedShare({ resolved_ai: 3, resolved_human: 1 }), 75);
});

test("Origem CRM do agente salvo abre no rascunho", () => {
  assert.equal(toDraft({ conversion_origin: "Agente SDR" }, defaults()).conversion_origin, "Agente SDR");
  assert.equal(toDraft({}, defaults()).conversion_origin, "");
});

test("mudanças do Construtor: configurações preservam fluxos; fluxos entram dentro das configurações", async () => {
  const { applyChanges } = await import("./agents.ts");
  const base = {
    name: "", assistant_name: "", personality: "", welcome_message: "", company_name: "", company_description: "", instructions: "", is_active: false, is_default: false, instance_ids: [], conversion_origin: "",
    settings: { temperature: 0.7, debounce_seconds: 20, wait_cadence: true, segment_limit: 350, segment_min: 20, history_max: 30, hours: { enabled: false, timezone: "America/Sao_Paulo", days: [] } },
    tools: {}, followup: { enabled: false, statuses: [], mark_no_result: true, schedule: { enabled: true, timezone: "America/Sao_Paulo", days: [] }, steps: [] },
  } as unknown as AgentDraft;
  const flow = { id: "resinas", name: "Resinas", trigger: { intent: "x", examples: [] }, qualification_fields: [], steps: [{ id: "fim", type: "end" as const }] };
  const withFlow = applyChanges(base, { playbooks: [flow], name: "SDR" });
  assert.deepEqual(withFlow.settings.playbooks, [flow]);
  assert.equal(withFlow.name, "SDR");
  const tuned = applyChanges(withFlow, { settings: { temperature: 0.4 } });
  assert.equal(tuned.settings.temperature, 0.4);
  assert.deepEqual(tuned.settings.playbooks, [flow]);
  assert.equal(tuned.settings.segment_limit, 350);
});

test("dias sem atendimento do agendamento: só datas válidas, sem repetir e em ordem", () => {
  assert.deepEqual(addBlockedDate(["2026-12-31"], "2026-12-24"), ["2026-12-24", "2026-12-31"]);
  assert.deepEqual(addBlockedDate(["2026-12-24"], "2026-12-24"), ["2026-12-24"]);
  assert.deepEqual(addBlockedDate([], "24/12/2026"), []);
});
