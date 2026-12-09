import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { citiesWithin, findCity, kmWithin, RADIUS_KM } from "./geo-br.ts";

Deno.test("cidade é reconhecida com grafias diferentes", () => {
  assertEquals(findCity("LIMEIRA (SP)", "SP")?.nome, "Limeira");
  assertEquals(findCity("sao bernardo do campo", "sp")?.nome, "São Bernardo do Campo");
  assertEquals(findCity("Cidade Que Não Existe", "SP"), null);
});

Deno.test("sem UF só resolve nome que existe em um único estado", () => {
  assertEquals(findCity("Limeira")?.uf, "SP");
  assertEquals(findCity("Bom Jesus"), null);
});

Deno.test("raio máximo de 30 km: vizinhas entram, cidades distantes e de outra região ficam fora", () => {
  const limeira = findCity("Limeira", "SP")!;
  assertEquals(RADIUS_KM, 30);
  assertEquals(kmWithin(limeira, "Limeira", "SP"), 0);
  assert(kmWithin(limeira, "Americana", "SP")! <= 30);
  assertEquals(kmWithin(limeira, "Campinas", "SP"), null);
  assertEquals(kmWithin(limeira, "Curitiba", "PR"), null);
  const near = citiesWithin(limeira).map((c) => c.nome);
  assertEquals(near[0], "Limeira");
  assert(near.includes("Cordeirópolis") && !near.includes("São Paulo"));
});
