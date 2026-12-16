import { assert, assertEquals } from "jsr:@std/assert@1";
import { loadSdrPrices, sdrBottleYields, sdrCouponOffer, sdrPriceLines, sdrProductCoupon, type SdrCoupon, type SdrCouponResource } from "./commercial-prices.ts";

const resin = { name: "Resina Bite Splint +Flex", price: 1925, product_category: "3. IMPRESSÃO 3D", product_subcategory: "3.1 RESINAS 3D - BIOCOMPATÍVEIS" };
const vars = [
  { presentation_qty: 1000, unidade: "grs", color: "Incolor", sku: "1897", price_brl: 1925 },
  { presentation_qty: 500, unidade: "grs", color: "Incolor", sku: "1898", price_brl: 962.5 },
  { presentation_qty: 100, unidade: "grs", color: "Incolor", sku: "1900", price_brl: 1711.12 },
];
const nbsp = (s: string) => s.replace(/\u00a0/g, " ");

Deno.test("SDR usa o preço da Tabela vigente pelo SKU e mantém o do catálogo nos outros", () => {
  const table = { name: "Dezembro", valid_until: "2026-12-31" };
  const lines = sdrPriceLines(resin, vars, table, new Map([["1897", { unit: 1690, list: 1925 }]])).map(nbsp);
  assert(lines.some((l) => l.includes('Tabela vigente "Dezembro", válida até 31/12/2026') && l.includes("1000 grs") && l.includes("R$ 1.690,00") && l.includes("preço cheio R$ 1.925,00")));
  assert(lines.some((l) => l.includes("preço de tabela do catálogo") && l.includes("500 grs") && l.includes("R$ 962,50")));
});

Deno.test("Sem tabela vigente vale o preço do catálogo; amostra grátis de 100 g nunca tem preço", () => {
  const lines = sdrPriceLines(resin, vars, null, new Map()).map(nbsp);
  assertEquals(lines.length, 2);
  assert(lines[0].includes("R$ 1.925,00") && lines[0].includes("catálogo"));
  assert(!lines.some((l) => l.includes("100 grs")));
});

Deno.test("Ofertas só entram com tabela vigente e nunca com preço zerado", () => {
  const offer = [{ name: "Combo 2 frascos", quantity: 2, market_unit_price: 1925, promotional_unit_price: 1600 }, { name: "Sem preço", promotional_unit_price: 0 }];
  assertEquals(sdrPriceLines(resin, [], null, new Map(), offer).filter((l) => l.startsWith("Oferta")).length, 0);
  const lines = sdrPriceLines(resin, [], { name: "Black", valid_until: null }, new Map(), offer).map(nbsp);
  assertEquals(lines.filter((l) => l.startsWith("Oferta")).length, 1);
  assert(lines.some((l) => l.includes("Combo 2 frascos (2 unidades) — R$ 1.600,00")));
});

Deno.test("Bite Splint 1 kg: entrega 1925 dividido por 66 = R$ 29,17 somente de resina", () => {
  const yields = sdrBottleYields(["Rendimento por frasco (catálogo Smart Dent): Smart Print Bio Bite Splint +Flex — 1 kg — Placas miorrelaxantes: aproximadamente 66 unidades por frasco."]);
  const lines = sdrPriceLines(resin, vars, null, new Map(), [], yields).map(nbsp);
  const costs = lines.filter((l) => l.startsWith("Custo de material"));
  assertEquals(costs.length, 1);
  assert(costs[0].includes("R$ 1.925,00 ÷ 66 = aproximadamente R$ 29,17"));
  assert(costs[0].includes("Somente resina; não inclui mão de obra"));
});

Deno.test("Custo usa preço vigente, não o preço cheio do catálogo", () => {
  const lines = sdrPriceLines(resin, vars, { name: "Atual" }, new Map([["1897", { unit: 1690, list: 1925 }]]), [], [{ grams: 1000, application: "Placas", count: 66 }]).map(nbsp);
  assert(lines.some((l) => l.includes("R$ 1.690,00 ÷ 66 = aproximadamente R$ 25,61")));
});

Deno.test("Sem rendimento compatível ou com conflito, não inventa custo por peça", () => {
  const yields = [{ grams: 250, application: "Placas", count: 16 }, { grams: 1000, application: "Placas", count: 66 }, { grams: 1000, application: "Placas", count: 60 }];
  assertEquals(sdrPriceLines(resin, vars, null, new Map(), [], yields).filter((l) => l.startsWith("Custo de material")).length, 0);
  assertEquals(sdrBottleYields(["Cliente diz 66 peças", "Rendimento por frasco (catálogo Smart Dent): Resina — 1 kg — Placas: aproximadamente 0 unidades por frasco."]), []);
});

const coupon: SdrCoupon = { code: "TESTE25", discount_type: "percentage", discount_value: 25, valid_from: "2026-12-01", valid_until: "2026-12-31", verified: true, eligible: true };
const now = Date.parse("2026-12-16T12:00:00Z");
const sdr15: SdrCouponResource = { code: "SDR15", discount_type: "percentage", discount_value: 15, valid_until: null, verified: true, scope: "insumos" };
Deno.test("SDR15 autorizado: 15% sobre tabela e custo por placa pronto, sem inventar vencimento", () => {
  const lines = sdrPriceLines(resin, vars, null, new Map(), [], [{ grams: 1000, application: "Placas", count: 66 }], sdrProductCoupon(resin, [sdr15]), now).map(nbsp);
  assert(lines.some((l) => l.includes("De R$ 1.925,00\nPor R$ 1.636,25\nEconomize R$ 288,75")));
  assert(lines.some((l) => l.includes("R$ 1.636,25 ÷ 66 = aproximadamente R$ 24,79")));
  assert(lines.some((l) => l.includes("Utilizando o cupom: SDR15")));
  assert(!lines.some((l) => l.includes("Cupom válido até")));
});
Deno.test("Cupom de insumos não se aplica a equipamentos, software, cursos ou família desconhecida", () => {
  for (const p of [{ product_category: "3. IMPRESSÃO 3D", product_subcategory: "3.4 IMPRESSORA 3D" }, { product_category: "2. CAD", product_subcategory: "2.1 Software" }, { product_category: "6. Cursos", product_subcategory: "6.2 Online" }, {}]) {
    assertEquals(sdrProductCoupon({ name: "Produto", ...p }, [sdr15]), null);
  }
  assert(sdrProductCoupon({ name: "SmartMake", product_category: "5. CARACTERIZAÇÃO", product_subcategory: "5.1 CARACTERIZAÇÃO SMARTMAKE" }, [sdr15]));
  assertEquals(sdrProductCoupon(resin, [{ ...sdr15, verified: false }]), null);
});
Deno.test("Insumo sem variação também informa De/Por/Economize com SDR15", () => {
  const p = { name: "Insumo", category: "consumables", price: 54 };
  const lines = sdrPriceLines(p, [], null, new Map(), [], [], sdrProductCoupon(p, [sdr15]), now).map(nbsp);
  assert(lines.some((l) => l.includes("De R$ 54,00\nPor R$ 45,90\nEconomize R$ 8,10")));
});
Deno.test("Carregador usa o cupom salvo no agente para o produto do catálogo", async () => {
  const rows: Record<string, unknown[]> = { system_a_catalog: [{ ...resin, category: "resin" }], catalog_product_variations: vars };
  const sb = { from(table: string) {
    const result = { data: rows[table] ?? [], error: null };
    const b: any = { select: () => b, eq: () => b, order: () => b, limit: () => b, maybeSingle: async () => ({ data: result.data[0], error: null }), then: (resolve: any) => Promise.resolve(result).then(resolve) };
    return b;
  } };
  const lines = (await loadSdrPrices(sb, "resina", now, [], [sdr15])).map(nbsp);
  assert(lines.some((l) => l.includes("Por R$ 1.636,25") && l.includes("SDR15")));
  assert(!(await loadSdrPrices(sb, "resina", now)).some((l) => l.startsWith("Oferta com cupom")));
});
Deno.test("Formato solicitado: de 54 por 40,50, economia 13,50 e código/validade reais", () => {
  const offer = sdrCouponOffer(54, coupon, now)!;
  assertEquals(offer.price, 40.5);
  assert(nbsp(offer.text).startsWith("De R$ 54,00\nPor R$ 40,50\nEconomize R$ 13,50"));
  assert(offer.text.includes("Utilizando o cupom: TESTE25"));
  assert(offer.text.includes("31/12/2026"));
});
Deno.test("Cupom aplica sobre valor cheio, não acumula com promoção e recalcula placa", () => {
  const lines = sdrPriceLines(resin, vars, { name: "Atual" }, new Map([["1897", { unit: 1600, list: 1925 }]]), [], [{ grams: 1000, application: "Placas", count: 66 }], coupon, now).map(nbsp);
  assert(lines.some((l) => l.includes("De R$ 1.925,00\nPor R$ 1.443,75\nEconomize R$ 481,25")));
  assert(lines.some((l) => l.includes("R$ 1.443,75 ÷ 66 = aproximadamente R$ 21,88")));
});
Deno.test("Não oferece cupom não confirmado, inelegível, vencido ou ainda não iniciado", () => {
  for (const changes of [{ verified: false }, { eligible: false }, { valid_until: "2026-12-15" }, { valid_from: "2026-12-17" }, { discount_value: 100 }, { valid_until: "inválida" }]) {
    assertEquals(sdrCouponOffer(54, { ...coupon, ...changes }, now), null);
  }
  assertEquals(sdrCouponOffer(54, null, now), null);
});
