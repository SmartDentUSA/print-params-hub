import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { sniffLogo } from "./logo.ts";

Deno.test("logo público: só PNG, JPG e WebP reais são aceitos", () => {
  assertEquals(sniffLogo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))?.type, "image/png");
  assertEquals(sniffLogo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))?.ext, "jpg");
  assertEquals(sniffLogo(new TextEncoder().encode("RIFF0000WEBPVP8 "))?.type, "image/webp");
  assertEquals(sniffLogo(new TextEncoder().encode("<svg onload=alert(1)>")), null);
  assertEquals(sniffLogo(new TextEncoder().encode("<html><script>x</script>")), null);
  assertEquals(sniffLogo(new Uint8Array([])), null);
});
