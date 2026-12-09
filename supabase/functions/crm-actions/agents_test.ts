import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { agentSystemPrompt, defaultAgent, fillVariables, greeting, segmentReply, toolsPrompt } from "./agents.ts";

Deno.test("saudação segue o horário de São Paulo", () => {
  assertEquals(greeting(new Date("2026-12-09T12:00:00Z")), "Bom dia"); // 09h
  assertEquals(greeting(new Date("2026-12-09T16:00:00Z")), "Boa tarde"); // 13h
  assertEquals(greeting(new Date("2026-12-09T22:30:00Z")), "Boa noite"); // 19h30
});

Deno.test("variáveis das duas telas são trocadas e as desconhecidas ficam", () => {
  const v = { leadName: "Ana", leadCompany: "Clínica A", leadRole: "Dentista", company: "Smart Dent", now: new Date("2026-12-09T12:00:00Z") };
  assertEquals(fillVariables("{{GREETING}}, {{LEAD_NAME}} da {{ LEAD_COMPANY }}!", v), "Bom dia, Ana da Clínica A!");
  assertEquals(fillVariables("{{lead.nome}} ({{lead.cargo}}) - {{empresa}} {{TEMPO}}", v), "Ana (Dentista) - Smart Dent {{TEMPO}}");
});

Deno.test("resposta longa é dividida no limite sem cortar frases", () => {
  const segs = segmentReply("Primeira frase curta. Segunda frase um pouco maior aqui. Terceira frase final.", 50, 5);
  assertEquals(segs, ["Primeira frase curta.", "Segunda frase um pouco maior aqui.", "Terceira frase final."]);
  for (const s of segmentReply("palavra ".repeat(200), 350, 20)) assertEquals(s.length <= 350, true);
  assertEquals(segmentReply("Tudo cabe numa mensagem só.", 350, 20), ["Tudo cabe numa mensagem só."]);
});

Deno.test("pedaço menor que o mínimo junta-se ao anterior", () => {
  assertEquals(segmentReply("Uma frase com tamanho razoável para ocupar o limite. Ok.", 52, 20), ["Uma frase com tamanho razoável para ocupar o limite. Ok."]);
});

Deno.test("só ferramentas ligadas entram no prompt, e o teste não as recebe", () => {
  const a = defaultAgent();
  a.assistant_name = "Lia"; a.instructions = "Atenda {{lead.nome}}.";
  a.tools.add_tag = { enabled: true, triggers: [{ when: "pede demonstração", action: "tag Demo" }], examples: [] };
  a.tools.remove_tag.triggers = [{ when: "x", action: "y" }];
  const tp = toolsPrompt(a.tools);
  assertEquals(tp.includes("pede demonstração → tag Demo"), true);
  assertEquals(tp.includes("Remoção"), false);
  const test = agentSystemPrompt(a, { leadName: "Ana" }, false);
  assertEquals(test.includes("Atenda Ana."), true);
  assertEquals(test.includes("# Ferramentas"), false);
  assertEquals(agentSystemPrompt(a, { leadName: "Ana" }, true).includes("# Ferramentas"), true);
  assertEquals(test.includes("Nunca informe preços"), true);
});
