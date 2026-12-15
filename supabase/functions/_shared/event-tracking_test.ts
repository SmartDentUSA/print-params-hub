import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { cleanUtm, normalizeTrackedCode, touchpointKey, trackedLinkPath, trackingFromPayload } from "./event-tracking.ts";

const link = { code: "ab2cd3ef", target: "form", form_slug: "ciosp-leads", utm_source: "grupos", utm_medium: "qr", utm_campaign: "ciosp-2027", utm_content: "grupo-vip-qr-ab2cd3ef", utm_term: null };

Deno.test("link rastreável abre o formulário com os UTMs e o código do link", () => {
  assertEquals(trackedLinkPath(link),
    "/f/ciosp-leads?utm_source=grupos&utm_medium=qr&utm_campaign=ciosp-2027&utm_content=grupo-vip-qr-ab2cd3ef&tl=ab2cd3ef");
});

Deno.test("destino página do formulário e utm_term são preservados", () => {
  assertEquals(trackedLinkPath({ ...link, target: "landing_page", utm_term: "led" }),
    "/lp/ciosp-leads?utm_source=grupos&utm_medium=qr&utm_campaign=ciosp-2027&utm_content=grupo-vip-qr-ab2cd3ef&utm_term=led&tl=ab2cd3ef");
});

Deno.test("código de link rastreável tem 8 caracteres; o resto é recusado", () => {
  assertEquals(normalizeTrackedCode(" AB2CD3EF "), "ab2cd3ef");
  assertEquals(normalizeTrackedCode("abc234"), null);
  assertEquals(normalizeTrackedCode("ab2cd3e!"), null);
  assertEquals(normalizeTrackedCode(null), null);
});

Deno.test("cadastro guarda os cinco UTMs, inclusive UTM Content", () => {
  assertEquals(trackingFromPayload({ utm_source: "instagram", utm_medium: "link", utm_campaign: "ciosp-2027", utm_content: " stories-01 ", utm_term: "kol", tl: "AB2CD3EF" }),
    { utm_source: "instagram", utm_medium: "link", utm_campaign: "ciosp-2027", utm_content: "stories-01", utm_term: "kol", link_code: "ab2cd3ef" });
});

Deno.test("UTM com marcação ou vazio não é gravado", () => {
  assertEquals(cleanUtm("<script>x</script>"), "scriptx/script");
  assertEquals(cleanUtm("   "), null);
  assertEquals(cleanUtm({}), null);
  assertEquals(cleanUtm("a".repeat(500))?.length, 200);
});

Deno.test("o mesmo envio gera a mesma chave e não é contado duas vezes", () => {
  const a = touchpointKey({ submissionId: "s-1", leadId: "l1", formName: "F" });
  assertEquals(a, touchpointKey({ submissionId: "s-1", leadId: "l1", formName: "F" }));
  assertEquals(a, "sub:s-1");
  assertEquals(touchpointKey({ conversionKey: "form:F:x", leadId: "l1" }), "conv:form:F:x");
  const t = 1_800_000_000_000;
  assertEquals(touchpointKey({ leadId: "l1", formName: " F ", nowMs: t }), touchpointKey({ leadId: "l1", formName: "f", nowMs: t + 1000 }));
});
