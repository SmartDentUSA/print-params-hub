import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { sellerPhotoIndex } from "./seller-photo.ts";

const photo = sellerPhotoIndex([
  { nome_completo: "Evandro Silva", piperun_owner_id: "101", photo_url: "https://cdn.example/evandro.jpg", ativo: true },
  { nome_completo: "Patrícia Gastaldi", piperun_owner_id: null, photo_url: "https://cdn.example/patricia.jpg", ativo: true },
  { nome_completo: "Daniel Ferreira", piperun_owner_id: "202", photo_url: null, ativo: true },
  { nome_completo: "Antigo", piperun_owner_id: "101", photo_url: "https://cdn.example/antigo.jpg", ativo: false },
  { nome_completo: "Link Inseguro", piperun_owner_id: "303", photo_url: "javascript:alert(1)", ativo: true },
]);

Deno.test("foto do vendedor: código primeiro, nome só sem código, nunca a de outra pessoa", () => {
  assertEquals(photo({ owner_id: 101, owner_name: "Outro nome" }), "https://cdn.example/evandro.jpg");
  assertEquals(photo({ owner_id: null, owner_name: "patricia gastaldi" }), "https://cdn.example/patricia.jpg");
  assertEquals(photo({ owner_id: 999, owner_name: "Evandro Silva" }), null);
  assertEquals(photo({ owner_id: 202, owner_name: "Daniel Ferreira" }), null);
  assertEquals(photo({ owner_id: 303 }), null);
  assertEquals(photo({ owner_id: null, owner_name: null }), null);
});
