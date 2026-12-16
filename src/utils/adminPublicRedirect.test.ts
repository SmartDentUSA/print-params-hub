import { test } from "node:test";
import assert from "node:assert/strict";
import { publicRedirectTarget } from "./adminPublicRedirect.ts";

test("moves public knowledge pages from admin to www", () => {
  assert.equal(publicRedirectTarget("admin.smartdent.com.br", "/base-conhecimento/a/x", "?q=1", ""),
    "https://www.smartdent.com.br/base-conhecimento/a/x?q=1");
});
test("keeps internal tools on admin", () => {
  assert.equal(publicRedirectTarget("admin.smartdent.com.br", "/smartops", "", ""), null);
  assert.equal(publicRedirectTarget("admin.smartdent.com.br", "/portal-cursos/abc", "?origem=whatsapp", "#dados"),
    "https://www.smartdent.com.br/portal-cursos/abc?origem=whatsapp#dados");
});
test("moves professional pages to the new /kol/nome.inicial address on www", () => {
  assert.equal(publicRedirectTarget("admin.smartdent.com.br", "/beyond/danilo_h", "?origem=whatsapp", "#dados"),
    "https://www.smartdent.com.br/kol/danilo.h?origem=whatsapp#dados");
  assert.equal(publicRedirectTarget("admin.smartdent.com.br", "/kol/danilo.h", "", ""),
    "https://www.smartdent.com.br/kol/danilo.h");
});
test("does nothing on www", () => {
  assert.equal(publicRedirectTarget("www.smartdent.com.br", "/base-conhecimento", "", ""), null);
  assert.equal(publicRedirectTarget("www.smartdent.com.br", "/beyond/danilo_h", "", ""), null);
});
