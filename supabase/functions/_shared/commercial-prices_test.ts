import { assert, assertEquals } from "jsr:@std/assert@1";
import { sdrPriceLines } from "./commercial-prices.ts";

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
