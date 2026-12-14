import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { couponUsable, parseTeamMarker, playbookProblems, playbooksPrompt, scheduleFromPreset, type AgentPlaybook, type AgentResources } from "./crm-agent-playbooks.ts";

const res: AgentResources = {
  coupons: [{ key: "cupom_loja", code: "SD0015", valid_until: "2026-12-31", label: "Cupom" }],
  store_links: [{ key: "loja_resinas", product_slug: "resinas", url: "https://loja.smartdent.com.br/resinas" }],
  wa_groups: [{ key: "grupo_resinas", product_slug: "resinas", invite_link: "https://chat.whatsapp.com/abc" }],
};
const pb: AgentPlaybook = {
  id: "resinas", name: "Resinas", trigger: { intent: "pergunta sobre resinas", examples: [] }, qualification_fields: ["cidade"],
  steps: [
    { id: "pref", type: "ask", text: "Time ou loja?", expect: "choice", options: [{ value: "time", label: "Time comercial", next: "lead" }, { value: "loja", label: "Loja", next: "link" }] },
    { id: "lead", type: "action", action: "create_lead" }, { id: "vend", type: "action", action: "send_seller_contact" },
    { id: "grupo", type: "action", action: "send_group_link", resource: "grupo_resinas", delay_seconds: 2, next: "fim" },
    { id: "link", type: "action", action: "send_store_link", resource: "loja_resinas" },
    { id: "cupom", type: "action", action: "send_coupon", resource: "cupom_loja", text: "Use {{cupom.codigo}} até {{cupom.validade}}." },
    { id: "fim", type: "end" },
  ],
};

Deno.test("fluxo válido não tem problemas; passo para lugar nenhum e link fora da loja são barrados", () => {
  assertEquals(playbookProblems([pb], res), []);
  const broken = { ...pb, steps: [{ ...pb.steps[0], options: [{ value: "x", label: "X", next: "nao_existe" }] }] };
  assert(playbookProblems([broken], res).some((p) => p.includes("nao_existe")));
  assert(playbookProblems([], { ...res, store_links: [{ key: "x", product_slug: "x", url: "https://outra.com/" }] }).length === 1);
});

Deno.test("time comercial vira um bloco só com a marca; cupom mostra código e validade", () => {
  const p = playbooksPrompt([pb], res, "2026-12-09");
  assert(p.includes("[[TIME_COMERCIAL|grupo_resinas|"));
  assert(!p.includes("Passo vend") && !p.includes("Passo grupo"));
  assert(p.includes("Use SD0015 até 31/12/2026."));
  assert(p.includes("https://loja.smartdent.com.br/resinas"));
});

Deno.test("cupom vencido ou sem código nunca é enviado", () => {
  assertEquals(couponUsable(res.coupons[0], "2027-01-01"), false);
  assertEquals(couponUsable({ code: "", valid_until: null }, "2026-01-01"), false);
  const p = playbooksPrompt([pb], res, "2027-01-01");
  assert(!p.includes("SD0015") && p.includes("cupom indisponível"));
});

Deno.test("marca do time comercial sai do texto e leva grupo e produto", () => {
  const r = parseTeamMarker("Vou registrar seu atendimento. [[TIME_COMERCIAL|grupo_resinas|Resina Vitality]]");
  assertEquals(r.text, "Vou registrar seu atendimento.");
  assertEquals(r.hit, { kind: "team", group: "grupo_resinas", product: "Resina Vitality" });
  assertEquals(parseTeamMarker("Uma pessoa continua por aqui. [[PASSAR_ATENDENTE]]"), { text: "Uma pessoa continua por aqui.", hit: { kind: "human" } });
  assertEquals(parseTeamMarker("Oi").hit, null);
  assertEquals(parseTeamMarker("Vou abrir um chamado com o suporte técnico. [[SUPORTE|Scanner T300]]"), { text: "Vou abrir um chamado com o suporte técnico.", hit: { kind: "support", equipment: "Scanner T300" } });
  assertEquals(parseTeamMarker("Abro o chamado. [[SUPORTE|<equipamento ou produto>]]").hit, { kind: "support", equipment: null });
});

Deno.test("atalhos de horário", () => {
  assertEquals(scheduleFromPreset("comercial_seg_sex", true, "America/Sao_Paulo")!.days.filter((d) => d.enabled).length, 5);
  assertEquals(scheduleFromPreset("custom", true, "America/Sao_Paulo"), null);
});

Deno.test("bloco do time comercial segue os 'next' explícitos e não se repete; status e tag ficam fora do roteiro", () => {
  const chained: AgentPlaybook = { ...pb, steps: [
    { id: "lead", type: "action", action: "create_lead", next: "tag" }, { id: "tag", type: "action", action: "add_tag", next: "vend" },
    { id: "vend", type: "action", action: "send_seller_contact", next: "grupo" },
    { id: "grupo", type: "action", action: "send_group_link", resource: "grupo_resinas", next: "fim" }, { id: "fim", type: "end" },
  ] };
  const p = playbooksPrompt([chained], res, "2026-12-09");
  assertEquals(p.match(/TIME_COMERCIAL/g)?.length, 1);
  assert(p.includes("[[TIME_COMERCIAL|grupo_resinas|") && p.includes("Depois vá para o passo fim.") && !p.includes("Passo tag"));
});
