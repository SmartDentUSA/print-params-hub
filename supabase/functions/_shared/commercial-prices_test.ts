import { assert, assertEquals } from "jsr:@std/assert@1";
import { sdrBottleYields, sdrPriceLines } from "./commercial-prices.ts";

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
