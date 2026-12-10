import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { z } from "npm:zod@3.23.8";
import { normalizeEmptyQualifications } from "./contact-qualifications.ts";

const schema = z.preprocess(normalizeEmptyQualifications, z.record(z.array(z.record(z.unknown())).max(40)).nullable().optional());
Deno.test("legacy empty qualifications array saves as an empty object", () => {
  assertEquals(schema.parse([]), {});
});
Deno.test("grouped professional qualifications remain unchanged", () => {
  const qualifications = { especializacao: [{ title: "Implantodontia", institution: "Universidade" }] };
  assertEquals(schema.parse(qualifications), qualifications);
});
Deno.test("nonempty arrays and invalid qualification groups are rejected without data loss", () => {
  assertEquals(schema.safeParse([{ title: "Implantodontia" }]).success, false);
  assertEquals(schema.safeParse({ especializacao: "Implantodontia" }).success, false);
  assertEquals(schema.parse(null), null);
});