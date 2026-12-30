import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { canSeeLeadLicenses, redactLicenses } from "./lead-licenses.ts";

const admin = { isAdmin: true, ownerId: null, name: "Admin" };
const seller = { isAdmin: false, ownerId: 101, name: "Vendedora Um" };
const other = { isAdmin: false, ownerId: 202, name: "Vendedor Dois" };

Deno.test("administrador vê as licenças de qualquer lead, mesmo sem negócio", () => {
  assertEquals(canSeeLeadLicenses(admin, []), true);
});

Deno.test("vendedor só vê o lead que tem negócio na carteira dele", () => {
  const deals = [{ owner_id: 101, owner_name: "Vendedora Um" }];
  assertEquals(canSeeLeadLicenses(seller, deals), true);
  assertEquals(canSeeLeadLicenses(other, deals), false);
  assertEquals(canSeeLeadLicenses(seller, []), false);
});

Deno.test("negócio excluído não dá acesso; nome só vale quando o negócio não tem código", () => {
  assertEquals(canSeeLeadLicenses(seller, [{ owner_id: 101, owner_name: "Vendedora Um", is_deleted: true }]), false);
  assertEquals(canSeeLeadLicenses(other, [{ owner_id: 101, owner_name: "Vendedor Dois" }]), false);
  assertEquals(canSeeLeadLicenses(other, [{ owner_id: null, owner_name: "Vendedor Dois" }]), true);
});

Deno.test("identificadores internos da Stripe ficam só para administrador", () => {
  const out = {
    units: [{ unit_id: "u1", customer_id: "cus_x", checkout_id: "cs_x", invoice_id: "in_x", assinatura_id: "sub_x", numero_rms: "RMS1", pago_unidade: 10 }],
    payments: [{ invoice_id: "in_x", subscription_id: "sub_x", amount_paid: 10 }],
  };
  assertEquals(redactLicenses(out, true), out);
  assertEquals(redactLicenses(out, false), { units: [{ unit_id: "u1", numero_rms: "RMS1", pago_unidade: 10 }], payments: [{ amount_paid: 10 }] });
});
