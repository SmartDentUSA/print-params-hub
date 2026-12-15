import { assert, assertEquals } from "jsr:@std/assert@1";
import { parseSlotClick, slotButtons, slotButtonTitle, sellerButton, alreadyForwarded, impliedAction, isSupply, mentionsProduct, buildOptions, confirmationMessage, nationalHolidays, offerMessage, parseChoice, parseSchedMarker, schedulingBlock, slotLabel, type Busy } from "./smart-scheduling.ts";

// 2026-12-10 é quinta-feira; 11 sexta; 12-13 fim de semana; 14 segunda.
const at = (day: string, hm: string) => new Date(`${day}T${hm}:00-03:00`);
const hm = (iso: string) => { const l = slotLabel(iso); return `${l.day} ${l.time}`; };
const run = (day: string, time: string, busy: Busy[] = [], extra = {}) => buildOptions({ now: at(day, time), busy, seed: "t", ...extra }).options.map((o) => hm(o.start));
const block = (day: string, from: string, to: string): Busy => ({ start: at(day, from).toISOString(), end: at(day, to).toISOString() });

Deno.test("09h00: primeira às 13h00 e segunda às 17h00", () => {
  const o = run("2026-12-10", "09:00");
  assertEquals(o[0], "quinta-feira, 10/12 13h00");
  assertEquals(o[1], "quinta-feira, 10/12 17h00");
  assert(o[2].startsWith("sexta-feira, 11/12"));
});
Deno.test("antes das 08h e até 11h00 priorizam 13h00; entre 11h e 13h, 13h30", () => {
  assertEquals(run("2026-12-10", "07:10")[0], "quinta-feira, 10/12 13h00");
  assertEquals(run("2026-12-10", "11:00")[0], "quinta-feira, 10/12 13h00");
  assertEquals(run("2026-12-10", "11:01")[0], "quinta-feira, 10/12 13h30");
  assertEquals(run("2026-12-10", "12:59")[0], "quinta-feira, 10/12 13h30");
});
Deno.test("14h00: primeira às 14h30 e segunda no próximo dia útil pela manhã", () => {
  const o = run("2026-12-10", "14:00");
  assertEquals(o[0], "quinta-feira, 10/12 14h30");
  assertEquals(o[1], "sexta-feira, 11/12 08h30");
  assert(o[2].startsWith("sexta-feira, 11/12") && o[2] !== o[1]);
  // opção 2 já está na sexta de manhã: a terceira vai para a tarde
  assert(Number(o[2].slice(-5, -3)) >= 12);
});
Deno.test("16h30: primeira às 17h00; depois das 16h30: próximo dia útil 08h30", () => {
  assertEquals(run("2026-12-10", "16:30")[0], "quinta-feira, 10/12 17h00");
  assertEquals(run("2026-12-10", "16:31")[0], "sexta-feira, 11/12 08h30");
  assertEquals(run("2026-12-10", "13:10")[0], "quinta-feira, 10/12 14h00");
});
Deno.test("sexta após o expediente, sábado e domingo vão para segunda 08h30", () => {
  for (const [d, t] of [["2026-12-11", "18:40"], ["2026-12-12", "10:00"], ["2026-12-13", "15:00"]]) {
    const o = run(d, t);
    assertEquals(o[0], "segunda-feira, 14/12 08h30");
    assertEquals(o[1], "segunda-feira, 14/12 12h30");
    assert(o[2].startsWith("terça-feira, 15/12"));
  }
});
Deno.test("feriados nacionais e recessos informados são pulados", () => {
  assert(nationalHolidays(2026).includes("2026-12-25") && nationalHolidays(2026).includes("2026-04-03")); // Natal e Sexta-feira Santa
  assertEquals(run("2026-12-24", "17:00")[0], "segunda-feira, 28/12 08h30"); // 25 feriado, 26-27 fim de semana
  assertEquals(run("2026-12-24", "17:00", [], { blockedDates: ["2026-12-28", "2026-12-29"] })[0], "quarta-feira, 30/12 08h30");
  assertEquals(run("2026-12-25", "09:00")[0], "segunda-feira, 28/12 08h30");
});
Deno.test("agenda parcialmente ocupada: próxima disponibilidade, nunca horário ocupado", () => {
  const busy = [block("2026-12-10", "13:00", "14:00"), block("2026-12-10", "16:45", "17:30")];
  const o = run("2026-12-10", "09:00", busy);
  assertEquals(o[0], "quinta-feira, 10/12 14h00");
  assertEquals(o[1], "sexta-feira, 11/12 08h30"); // 18h00 passa das 17h00
  assertEquals(new Set(o).size, 3);
});
Deno.test("agenda sem disponibilidade devolve só o que existe", () => {
  const all = buildOptions({ now: at("2026-12-10", "09:00"), busy: [{ start: at("2026-12-01", "00:00").toISOString(), end: at("2027-03-01", "00:00").toISOString() }] });
  assertEquals(all.options.length, 0);
  // um único horário livre em todo o período
  const one = buildOptions({ now: at("2026-12-10", "09:00"), busy: [{ start: at("2026-12-01", "00:00").toISOString(), end: at("2026-12-11", "10:00").toISOString() }, { start: at("2026-12-11", "10:30").toISOString(), end: at("2027-03-01", "00:00").toISOString() }] });
  assertEquals(one.options.map((o) => hm(o.start)), ["sexta-feira, 11/12 10h00"]);
  assert(offerMessage("Lucas Silva", one.options).includes("um horário disponível"));
});
Deno.test("oferta estável com a mesma semente; horários já recusados não voltam; preferência só mexe na opção 3", () => {
  assertEquals(run("2026-12-10", "09:00"), run("2026-12-10", "09:00"));
  const firstOffer = buildOptions({ now: at("2026-12-10", "09:00"), busy: [], seed: "t" }).options;
  const again = buildOptions({ now: at("2026-12-10", "09:05"), busy: [], seed: "t", exclude: firstOffer.map((o) => o.start) }).options;
  for (const o of again) assert(!firstOffer.some((f) => f.start === o.start));
  const pref = run("2026-12-10", "09:00", [], { preference: "manha" });
  assertEquals(pref[0], "quinta-feira, 10/12 13h00");
  assert(Number(pref[2].slice(-5, -3)) < 12);
});
Deno.test("escolha por número e por linguagem natural", () => {
  const o = buildOptions({ now: at("2026-12-10", "09:00"), busy: [], seed: "t" }).options;
  assertEquals(parseChoice("Opção 2", o), 2);
  assertEquals(parseChoice("2", o), 2);
  assertEquals(parseChoice("pode ser a segunda", o), 2);
  assertEquals(parseChoice("prefiro a primeira", o), 1);
  assertEquals(parseChoice("às 17h fica bom", o), 2);
  assertEquals(parseChoice("segunda-feira não posso", o), null);
  assertEquals(parseChoice("nenhum serve", o), null);
});
Deno.test("marcas do agente e textos do roteiro", () => {
  assertEquals(parseSchedMarker("Vou consultar a agenda. [[AGENDAR|Scanner BLZ INO200|tarde]]"), { text: "Vou consultar a agenda.", hit: { kind: "offer", product: "Scanner BLZ INO200", preference: "tarde" } });
  assertEquals(parseSchedMarker("Perfeito! [[HORARIO|2]]").hit, { kind: "pick", n: 2 });
  assertEquals(parseSchedMarker("Sem problema. [[SEM_HORARIO|prefere falar depois]]").hit, { kind: "decline", reason: "prefere falar depois" });
  assertEquals(parseSchedMarker("[[AGENDAR|<produto de interesse>]]").hit, { kind: "offer", product: null, preference: null });
  assertEquals(parseSchedMarker("Olá").hit, null);
  const o = buildOptions({ now: at("2026-12-10", "09:00"), busy: [], seed: "t" }).options;
  const msg = offerMessage("Lucas Silva", o);
  assert(msg.startsWith("Encontrei três horários disponíveis na agenda de Lucas:") && msg.includes("Opção 1 — quinta-feira, 10/12, às 13h00.") && msg.endsWith("Qual desses horários funciona melhor para você?"));
  const conf = confirmationMessage({ leadName: "Ana Souza", sellerName: "Lucas Silva", start: o[1].start, meetUrl: "https://meet.google.com/abc" });
  assert(conf.includes("Pronto, Ana!") && conf.includes("Horário: 17h00.") && conf.includes("Link da apresentação: https://meet.google.com/abc"));
  assert(schedulingBlock({ seller_name: "Lucas Silva", options: o, expires_at: "" }).includes("Opção 2: quinta-feira, 10/12, às 17h00"));
});

Deno.test("promessa sem marca vira ação do sistema; pergunta não", () => {
  assertEquals(impliedAction("Vou encaminhar você a um especialista comercial para confirmar o valor e as condições de pagamento do Chairside Smart A. I. Pro.", true), "offer");
  assertEquals(impliedAction("Vou consultar a agenda para sua demonstração.", true), "offer");
  assertEquals(impliedAction("Vou encaminhar você a um especialista comercial para confirmar o valor.", false), "team");
  assertEquals(impliedAction("Vou registrar que você precisa instalar o software do T300, e um especialista dará sequência ao atendimento.", true), "support");
  // Frases comuns não são promessa; insumo com preço vai ao vendedor, não à demonstração; suporte vai a uma pessoa.
  assertEquals(impliedAction("Vou te passar o link da loja com o valor da resina.", true), null);
  assertEquals(impliedAction("Vou consultar qual resina é compatível com a sua impressora.", true), null);
  assertEquals(impliedAction("Vamos consultar o manual juntos?", true), null);
  assertEquals(impliedAction("Vou encaminhar você ao especialista para confirmar o valor da resina.", true, true), "team");
  // Brecha da resina: "agenda" numa compra de insumo não vira demonstração.
  assertEquals(impliedAction("Vou consultar a agenda do especialista para te ajudar com a compra.", true, true), "team");
  assertEquals(impliedAction("Vou consultar a agenda do especialista para falar da resina Bio Temp.", true), "team");
  assertEquals(impliedAction("Vou encaminhar seu pedido de demonstração da SmartGum ao especialista.", true), "team");
  assertEquals(impliedAction("Vou solicitar ajuda de um especialista para você receber o instalador correto.", true), "support");
  assertEquals(isSupply("Resina 3D Smart Print Bio Vitality HT"), true);
  assertEquals(isSupply("Misturador de Resinas Smart Dent"), false);
  assertEquals(isSupply("Scanner Intraoral MEDIT i700"), false);
  assertEquals(impliedAction("Quer que eu encaminhe você ao comercial para confirmar o valor e as condições de pagamento?", true), null);
  assertEquals(impliedAction("Você já teve contato com impressão 3D?", true), null);
  assertEquals(alreadyForwarded(["Oi", "Seu atendimento foi registrado ✅ Quem vai te atender é Evandro."]), true);
  assertEquals(alreadyForwarded(["Vou encaminhar você."]), false);
  assertEquals(mentionsProduct("condições do Chairside Smart A. I. Pro.", "CHAIRSIDE SMART A.I. PRO"), true);
  assertEquals(mentionsProduct("instalação do T300", "DentalCAD - Software CAD da exocad"), false);
});

Deno.test("botão do vendedor leva o link sem mostrar o endereço e respeita 20 caracteres", () => {
  const b = sellerButton("Evandro Silva", "Quem vai te atender é Evandro.", "https://wa.me/5516993895371?text=oi");
  assertEquals(b.action.parameters.display_text, "Falar com Evandro");
  assertEquals(b.action.parameters.url, "https://wa.me/5516993895371?text=oi");
  assertEquals(b.body.text.includes("http"), false);
  assert(sellerButton("Maximiliano Souza", "x", "https://wa.me/1").action.parameters.display_text.length <= 20);
});

Deno.test("horários viram botões e o toque escolhe a opção só da oferta ativa", () => {
  const options = buildOptions({ now: at("2026-12-10", "09:00"), busy: [], seed: "t" }).options;
  const id = "46cc9410-9313-4b81-b3a5-ba2e171786f7";
  const b = slotButtons(id, "Daniele Oliveira", options);
  assertEquals(b.buttons.length, 3);
  assert(b.buttons.every((x) => x.title.length <= 20));
  assertEquals(b.buttons[0].title, "Qui 10/12 às 13h00");
  assertEquals(b.buttons[1].payload, `sdr-slot:${id}:2`);
  // o texto dos botões traz só a ação; a explicação vai na mensagem anterior
  assertEquals(b.message, "Toque no horário que funciona melhor para você:");
  assert(b.lead.includes("agenda de Daniele"));
  const offer = { id, seller_name: "Daniele Oliveira", options, expires_at: "" };
  assertEquals(parseSlotClick(`sdr-slot:${id}:2`, "", offer), 2);
  // botão de uma oferta antiga não agenda nada
  assertEquals(parseSlotClick("sdr-slot:11111111-1111-1111-1111-111111111111:2", slotButtonTitle(options[1].start), offer), null);
  // sem código, vale o texto exato do botão
  assertEquals(parseSlotClick(null, slotButtonTitle(options[2].start), offer), 3);
  assertEquals(parseSlotClick(null, "pode ser amanhã", offer), null);
  assertEquals(parseSlotClick(`sdr-slot:${id}:1`, "", null), null);
});
