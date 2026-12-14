import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isStatementTimeout, readWithTimeoutRetry } from "./read-retry.ts";

Deno.test("leitura do funil: repete uma única vez após statement timeout", async () => {
  const delays: number[] = [];
  let calls = 0;
  const result = await readWithTimeoutRetry(async () => {
    calls += 1;
    return calls === 1
      ? { data: null, error: { message: "canceling statement due to statement timeout" } }
      : { data: { total_count: 214 }, error: null };
  }, async (ms) => { delays.push(ms); });
  assertEquals(calls, 2);
  assertEquals(delays, [400]);
  assertEquals(result.data, { total_count: 214 });
});

Deno.test("leitura do funil: não repete erro de permissão nem leitura concluída", async () => {
  let permissionCalls = 0;
  const permission = await readWithTimeoutRetry(async () => {
    permissionCalls += 1;
    return { data: null, error: { message: "permission denied", code: "42501" } };
  }, async () => { throw new Error("não deveria aguardar"); });
  assertEquals(permissionCalls, 1);
  assertEquals(permission.error?.code, "42501");

  let successCalls = 0;
  await readWithTimeoutRetry(async () => {
    successCalls += 1;
    return { data: { ok: true }, error: null };
  }, async () => { throw new Error("não deveria aguardar"); });
  assertEquals(successCalls, 1);
  assertEquals(isStatementTimeout({ code: "57014" }), true);
  assertEquals(isStatementTimeout({ message: "outro erro" }), false);
});
