import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { agentInstances, officialInstanceRows, instanceConflicts, agentSystemPrompt, defaultAgent, fillVariables, greeting, segmentReply, toolsPrompt } from "../_shared/crm-agents.ts";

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
  // Links e números com ponto não são cortados nem ganham espaço.
  assertEquals(segmentReply("Compre aqui: https://loja.smartdent.com.br/resina-vitality. Camada de 0.05 mm, R$ 1.290,00.", 450, 20),
    ["Compre aqui: https://loja.smartdent.com.br/resina-vitality. Camada de 0.05 mm, R$ 1.290,00."]);
});

Deno.test("pedaço menor que o mínimo junta-se ao anterior", () => {
  assertEquals(segmentReply("Uma frase com tamanho razoável para ocupar o limite. Ok.", 52, 20), ["Uma frase com tamanho razoável para ocupar o limite. Ok."]);
});

Deno.test("Envio mantém linhas e blocos do WhatsApp em vez de juntar preço, cálculo e cupom", () => {
  const text = "🧴 Bite Splint +Flex — 1 kg\n\nDe R$ 1.925,00\nPor R$ 1.636,25\n💚 Economize R$ 288,75\n\n🦷 Aproximadamente 66 placas\nR$ 1.636,25 ÷ 66 = R$ 24,79 por placa\n\n🎟️ SDR15\n🌐 https://loja.smartdent.com.br/";
  assertEquals(segmentReply(text, 450, 20), [text]);
  assertEquals(segmentReply("Uma frase com tamanho razoável para ocupar o limite.\n\n💚 Ok!", 52, 20), ["Uma frase com tamanho razoável para ocupar o limite.\n\n💚 Ok!"]);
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
  assertEquals(test.includes("perfil do WhatsApp): Ana."), true);
  assertEquals(agentSystemPrompt(a, {}, false).includes("# Contato"), false);
});

Deno.test("instâncias: só ativas e conectadas entram; uma instância pertence a um agente", async () => {
  const { agentInstances, instanceConflicts, instanceConnected } = await import("../_shared/crm-agents.ts");
  const base = { nome_completo: "Ana", ativo: true, messaging_provider: "evolution", evolution_instance_name: "ana", evolution_phone: "5516", evolution_enabled: true, evolution_status: "connected", evo_go_status: "unknown" };
  const rows = [
    { ...base, id: "a" },
    { ...base, id: "b", nome_completo: "Bia", evolution_status: "disconnected" },
    { ...base, id: "c", nome_completo: "Caio", messaging_provider: "evolution_go", evolution_status: "disconnected", evo_go_status: "connected" },
    { ...base, id: "d", nome_completo: "Davi", ativo: false },
    { ...base, id: "e", nome_completo: "Eva", evolution_enabled: false },
    { ...base, id: "f", nome_completo: "Fábio", messaging_provider: "waleads" },
  ];
  const eq = (x: unknown, y: unknown) => { if (JSON.stringify(x) !== JSON.stringify(y)) throw new Error(`${JSON.stringify(x)} != ${JSON.stringify(y)}`); };
  eq(rows.map(instanceConnected), [true, false, true, false, false, false]);
  eq(agentInstances(rows, []).map((i) => i.id), ["a", "c"]);
  // Bia desconectou, mas já estava escolhida: continua na lista, marcada.
  const list = agentInstances(rows, [{ id: "ag1", name: "Comercial", instance_ids: ["b"] }]);
  eq(list.map((i) => [i.id, i.connected, i.used_by?.name ?? null]), [["a", true, null], ["b", false, "Comercial"], ["c", true, null]]);
  const agents = [{ id: "ag1", name: "Comercial", instance_ids: ["a"] }, { id: "ag2", name: "CS", instance_ids: ["c"] }];
  eq(instanceConflicts(["a", "c"], agents, "ag1"), [{ id: "c", agent: "CS" }]);
  eq(instanceConflicts(["a"], agents, "ag1"), []);
  eq(instanceConflicts(["a"], agents, null), [{ id: "a", agent: "Comercial" }]);
});

Deno.test("API oficial ativa aparece com telefone e identidade próprios no seletor", () => {
  const rows = officialInstanceRows([{ id: "oficial", zernio_account_id: "conta", platform: "whatsapp", handle: "+55 16 3419-4735", display_name: "Smart Dent", active: true, raw: { isActive: true } }]);
  assertEquals(agentInstances(rows, []), [{ id: "oficial", owner: "Smart Dent", instance: "API oficial", phone: "551634194735", connected: true, used_by: null }]);
});

Deno.test("API oficial inativa ou desconectada não é oferecida como ativa", () => {
  const base = { id: "oficial", zernio_account_id: "conta", platform: "whatsapp", handle: "+55 16 3419-4735", display_name: "Smart Dent", active: true };
  const rows = officialInstanceRows([{ ...base, active: false }, { ...base, id: "desconectada", raw: { isActive: false } }]);
  assertEquals(agentInstances(rows, []), []);
  assertEquals(agentInstances(rows, [{ id: "ag1", name: "Comercial", instance_ids: ["desconectada"] }])[0]?.connected, false);
});

Deno.test("API oficial não pode pertencer a dois agentes", () => {
  assertEquals(instanceConflicts(["oficial"], [{ id: "ag1", name: "Comercial", instance_ids: ["oficial"] }], "ag2"), [{ id: "oficial", agent: "Comercial" }]);
});
