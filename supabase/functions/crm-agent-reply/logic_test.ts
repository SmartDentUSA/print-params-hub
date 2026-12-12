import { assertEquals } from "jsr:@std/assert@1";
import { authorizedSdrTest, classifyLinks, humanPauseActive, inboundContent, opensNewAttendance, pauseAfterMeeting, stopKeywordHit, withinSchedule , automatedOutbound, officialAccountId, realPhone } from "./logic.ts";

Deno.test("reunião confirmada mantém o SDR respondendo", () => {
  assertEquals(pauseAfterMeeting(true), false);
});

Deno.test("reunião sem evento mantém o encaminhamento para confirmação humana", () => {
  assertEquals(pauseAfterMeeting(false), true);
});

const day = (enabled: boolean, from = "09:00", to = "18:00") => ({ enabled, from, to });
const week = { enabled: true, timezone: "America/Sao_Paulo", days: [day(true), day(true), day(true), day(true), day(true), day(false), day(false)] };

Deno.test("horário de atendimento segue o fuso e os dias configurados", () => {
  assertEquals(withinSchedule(week, new Date("2026-12-09T15:00:00Z")), true); // quarta 12:00 em SP
  assertEquals(withinSchedule(week, new Date("2026-12-09T23:30:00Z")), false); // quarta 20:30
  assertEquals(withinSchedule(week, new Date("2026-12-12T15:00:00Z")), false); // sábado desligado
  assertEquals(withinSchedule({ ...week, enabled: false }, new Date("2026-12-12T03:00:00Z")), true);
});

Deno.test("palavra de parada vale só como palavra inteira, sem acento", () => {
  assertEquals(stopKeywordHit("Quero falar com um ATENDENTE, por favor", ["atendente"]), "atendente");
  assertEquals(stopKeywordHit("preciso de atenção", ["atendente"]), null);
  assertEquals(stopKeywordHit("quero falar com humano", ["falar com humano"]), "falar com humano");
  assertEquals(stopKeywordHit("oi", []), null);
});

Deno.test("resposta humana cala a IA por 12 horas", () => {
  const now = new Date("2026-12-09T15:00:00Z");
  assertEquals(humanPauseActive("2026-12-09T10:00:00Z", now), true);
  assertEquals(humanPauseActive("2026-12-09T02:59:00Z", now), false);
  assertEquals(humanPauseActive(null, now), false);
});

Deno.test("novo atendimento abre na primeira mensagem ou após 24 horas de silêncio", () => {
  const now = new Date("2026-12-09T15:00:00Z");
  assertEquals(opensNewAttendance(null, now), true);
  assertEquals(opensNewAttendance("2026-12-09T14:00:00Z", now), false);
  assertEquals(opensNewAttendance("2026-12-08T14:00:00Z", now), true);
});

Deno.test("links enviados: loja é compra, base de conhecimento é conteúdo, o resto não conta", () => {
  const r = classifyLinks("Compre em https://loja.smartdent.com.br/resina-x. Leia https://www.smartdent.com.br/base-conhecimento/a/guia, e veja https://exemplo.com/x");
  assertEquals(r.ecommerce, ["https://loja.smartdent.com.br/resina-x"]);
  assertEquals(r.knowledge, ["https://www.smartdent.com.br/base-conhecimento/a/guia"]);
});

Deno.test("áudio e imagem entram na conversa como texto lido", () => {
  assertEquals(inboundContent("audio", null, "quero um orçamento"), "[Áudio transcrito] quero um orçamento");
  assertEquals(inboundContent("image", "olha isso", "foto de um scanner"), "[Imagem enviada] foto de um scanner\nolha isso");
  assertEquals(inboundContent("text", " oi ", null), "oi");
});

Deno.test("número oficial é reconhecido pelo nome da instância e Evolution não", () => {
  assertEquals(officialAccountId("zernio:6ad02193"), "6ad02193");
  assertEquals(officialAccountId("vendedor-joao"), null);
  assertEquals(officialAccountId(null), null);
});
Deno.test("disparo de campanha e automação não contam como pessoa assumindo a conversa", () => {
  assertEquals(automatedOutbound({ message: { broadcastId: "b1" } }, "broadcast"), true);
  assertEquals(automatedOutbound({ message: { automationId: "a1", broadcastId: null } }, "broadcast"), false);
  assertEquals(automatedOutbound({ message: { automationId: "a1" } }, "any"), true);
  assertEquals(automatedOutbound({ message: { broadcastId: null, automationId: null, text: "oi" } }, "any"), false);
});

Deno.test("realPhone aceita só número real e nunca o identificador oculto", () => {
  assertEquals(realPhone("5516997501531", "270900884713608@lid"), "5516997501531");
  assertEquals(realPhone("270900884713608", "270900884713608@lid"), null);
  assertEquals(realPhone(null, "270900884713608@lid"), null);
  assertEquals(realPhone("1234567890123", "1234567890123@lid"), null);
});

Deno.test("teste autorizado só libera o SDR Para reuniões no celular 5519992612348", () => {
  const agent = "8ce3dc7d-dbef-4657-ae90-bc903a6e7c80";
  assertEquals(authorizedSdrTest(agent, "+55 19 99261-2348"), true);
  assertEquals(authorizedSdrTest(agent, "5516992724222"), false);
  assertEquals(authorizedSdrTest("outro-agente", "5519992612348"), false);
  assertEquals(authorizedSdrTest(agent, null), false);
});
