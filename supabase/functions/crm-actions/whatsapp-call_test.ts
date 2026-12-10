import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { responsibleForCall, accountForCall, callAllowed } from "./whatsapp-call.ts";
const paulo = { id: "paulo", nome_completo: "Paulo Sérgio", piperun_owner_id: "95097", whatsapp_number: "5516999999999", evolution_phone: null, notification_phone: null };
const admin = { ...paulo, id: "admin", nome_completo: "Administrador", piperun_owner_id: "1", whatsapp_number: "551634194735" };
Deno.test("ligação usa o responsável selecionado, não o administrador", () => {
  assertEquals(responsibleForCall([admin, paulo], 95097, "Paulo Sérgio")?.id, "paulo");
});
Deno.test("código de outro responsável não permite fallback pelo nome", () => {
  assertEquals(responsibleForCall([paulo], 123, "Paulo Sérgio"), null);
});
Deno.test("sem código resolve nome único e rejeita responsável ambíguo", () => {
  assertEquals(responsibleForCall([paulo], null, "Paulo Sergio")?.id, "paulo");
  assertEquals(responsibleForCall([paulo, { ...paulo, id: "duplicado" }], null, "Paulo Sérgio"), null);
});
Deno.test("conta oficial de outro número nunca substitui o WhatsApp do responsável", () => {
  const other = { zernio_account_id: "oficial", handle: "+55 16 3419-4735", display_name: "Smart Dent", active: true };
  assertEquals(accountForCall(paulo, [other]), null);
  assertEquals(accountForCall(admin, [other])?.zernio_account_id, "oficial");
  assertEquals(accountForCall(admin, [{ ...other, active: false }]), null);
});
Deno.test("ligação só é permitida com autorização explícita retornada pela Zernio", () => {
  assertEquals(callAllowed({ actions: [{ action_name: "start_call", can_perform_action: false }] }, "start_call"), false);
  assertEquals(callAllowed({ actions: [{ action_name: "start_call", can_perform_action: true }] }, "start_call"), true);
  assertEquals(callAllowed({}, "start_call"), false);
});