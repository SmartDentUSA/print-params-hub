import { assertEquals, assertRejects, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { collectChat, migratedChatSchema, migratedGatewayFetch } from "./migrated-gateway.ts";
import type { EventFor } from "npm:@lovable.dev/ai-gateway@0.4.1";
type Chunk = EventFor<"chat-completions", "google/gemini-3.8-flash">;
const base = { id: "synthetic", model: "google/gemini-3.8-flash", created: 0, object: "chat.completion.chunk" as const };
async function* events(list: Chunk[]) { for (const e of list) yield e; }
Deno.test("migrated chat preserves configured cap, sampling, tool and forced choice", () => {
  const p = migratedChatSchema.parse({ model: "google/gemini-3.8-flash", messages: [{ role: "user", content: "JSON" }], max_tokens: 60, temperature: 0.2, tools: [{ type: "function", function: { name: "keywords", parameters: { type: "object" } } }], tool_choice: { type: "function", function: { name: "keywords" } } });
  assertEquals(p.max_tokens, 60); assertEquals(p.temperature, 0.2); assertEquals(p.tool_choice, { type: "function", function: { name: "keywords" } });
});
Deno.test("unknown options are rejected rather than dropped", () => {
  assertThrows(() => migratedChatSchema.parse({ model: "google/gemini-3.8-flash", messages: [{ role: "user", content: "x" }], unknown_option: true }));
});
Deno.test("buffered stream joins text and preserves usage", async () => {
  const result = await collectChat(events([
    { ...base, choices: [{ index: 0, delta: { content: "Olá " }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: { content: "mundo" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
  ]));
  assertEquals(result.choices[0].message.content, "Olá mundo"); assertEquals(result.usage, { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 });
});
Deno.test("split function arguments become one original tool call", async () => {
  const result = await collectChat(events([
    { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_test", type: "function", function: { name: "keywords", arguments: '{"x":' } }] }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '1}' } }] }, finish_reason: "tool_calls" }] },
  ]));
  assertEquals(result.choices[0].message.tool_calls, [{ id: "call_test", type: "function", function: { name: "keywords", arguments: '{"x":1}' } }]);
});
Deno.test("filter discards partial output", async () => {
  await assertRejects(() => collectChat(events([{ ...base, choices: [{ index: 0, delta: { content: "partial" }, finish_reason: "content_filter" }] }])));
});
Deno.test("incomplete stream cannot be reported as successful JSON", async () => {
  await assertRejects(() => collectChat(events([{ ...base, choices: [{ index: 0, delta: { content: "partial" }, finish_reason: null }] }])));
});
Deno.test("terminal failure discards partial output", async () => {
  await assertRejects(() => collectChat(events([{ ...base, choices: [{ index: 0, delta: { content: "partial" }, finish_reason: "error" }] }])));
});
Deno.test("empty audio is rejected before inference", async () => {
  const body = new FormData(); body.set("model", "openai/gpt-transcribe"); body.set("file", new Blob(["x"]), "empty.wav");
  const response = await migratedGatewayFetch("https://ai.gateway.lovable.dev/v1/audio/transcriptions", { method: "POST", body });
  assertEquals(response.status, 400);
});

Deno.test("raw PDF max_completion_tokens cap is accepted without dropping it", () => {
  const p = migratedChatSchema.parse({ model: "google/gemini-3.8-flash", messages: [{ role: "user", content: [{ type: "text", text: "Extract PDF" }, { type: "image_url", image_url: { url: "data:application/pdf;base64,c3ludGhldGlj" } }] }], max_completion_tokens: 8000, temperature: 0.1 });
  assertEquals(p.max_completion_tokens, 8000); assertEquals(p.temperature, 0.1);
});

Deno.test("conflicting output caps fail before inference", async () => {
  const response = await migratedGatewayFetch("https://ai.gateway.lovable.dev/v1/chat/completions", { method: "POST", body: JSON.stringify({ model: "google/gemini-3.8-flash", messages: [{ role: "user", content: "test" }], max_tokens: 60, max_completion_tokens: 100 }) });
  assertEquals(response.status, 400);
});
