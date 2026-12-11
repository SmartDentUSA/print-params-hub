import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { agentInstances, type InstanceRow } from "../_shared/crm-agents.ts";
import { refreshInstanceStatus } from "./instance-status.ts";

const base: InstanceRow = { id: "a", nome_completo: "Ana", ativo: true, messaging_provider: "evolution", evolution_instance_name: "ana", evolution_phone: null, evolution_enabled: true, evolution_status: "disconnected", evo_go_status: "disconnected" };
Deno.test("consulta atual recupera instâncias conectadas cujo cadastro estava antigo", async () => {
  const rows = await refreshInstanceStatus([base, { ...base, id: "b", messaging_provider: "evolution_go" }], async () => "open");
  assertEquals(agentInstances(rows, []).map((r) => r.id), ["a", "b"]);
});
Deno.test("falha de consulta não transforma conexão conhecida em desconexão", async () => {
  const row = { ...base, evolution_status: "connected" };
  assertEquals(await refreshInstanceStatus([row], async () => { throw new Error("timeout"); }), [row]);
  assertEquals(await refreshInstanceStatus([row], async () => "unknown"), [row]);
});
Deno.test("consulta não ativa instâncias desabilitadas nem altera a API oficial", async () => {
  const rows = [{ ...base, evolution_enabled: false }, { ...base, messaging_provider: "zernio_cloud_api" }];
  let calls = 0;
  assertEquals(await refreshInstanceStatus(rows, async () => { calls++; return "open"; }), rows);
  assertEquals(calls, 0);
});
Deno.test("resposta conclusiva de desconexão substitui o estado antigo", async () => {
  const rows = await refreshInstanceStatus([{ ...base, evolution_status: "connected" }], async () => "close");
  assertEquals(agentInstances(rows, []), []);
});