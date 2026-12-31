// Private adapter for existing app features whose retired model aliases were migrated.
// Keeps their JSON/SSE response contract; other providers and active models are untouched.
import type {} from "./ai-gateway/models.d.ts";
import { generateImage, streamChatCompletion, transcribeAudio, GatewayError, type EventFor, type GatewayStream } from "npm:@lovable.dev/ai-gateway@0.4.1";
import { z } from "npm:zod@3";

const part = z.union([
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("image_url"), image_url: z.object({ url: z.string(), detail: z.enum(["auto", "low", "high"]).optional() }) }),
]);
const textPart = z.object({ type: z.literal("text"), text: z.string() });
const message = z.discriminatedUnion("role", [
  z.object({ role: z.literal("system"), content: z.union([z.string(), z.array(textPart)]) }),
  z.object({ role: z.literal("user"), content: z.union([z.string(), z.array(part)]) }),
  z.object({ role: z.literal("assistant"), content: z.union([z.string(), z.array(textPart)]) }),
]);
const tool = z.object({ type: z.literal("function"), function: z.object({ name: z.string(), description: z.string().optional(), parameters: z.record(z.unknown()).optional() }) });
const toolChoice = z.union([z.enum(["auto", "none", "required"]), z.object({ type: z.literal("function"), function: z.object({ name: z.string() }) })]);
export const migratedChatSchema = z.object({
  model: z.enum(["google/gemini-3.8-flash", "google/gemini-3.1-flash-lite", "openai/gpt-6-luna"]),
  messages: z.array(message).min(1),
  max_tokens: z.number().int().positive().optional(),
  max_completion_tokens: z.number().int().positive().optional(),
  temperature: z.number().optional(), top_p: z.number().optional(),
  response_format: z.discriminatedUnion("type", [z.object({ type: z.literal("json_object") }), z.object({ type: z.literal("text") })]).optional(),
  tools: z.array(tool).optional(), tool_choice: toolChoice.optional(),
  stream: z.boolean().optional(),
}).strict();
const openaiMessages = z.array(z.discriminatedUnion("role", [
  z.object({ role: z.literal("system"), content: z.string() }),
  z.object({ role: z.literal("user"), content: z.string() }),
  z.object({ role: z.literal("assistant"), content: z.string() }),
]));

type Chunk = EventFor<"chat-completions", "google/gemini-3.8-flash">;
type CollectedChoice = { index: number; finish_reason: string | null; message: { role: "assistant"; content: string; refusal?: string; tool_calls?: Array<{ id: string; type: "function"; function: { name: string; arguments: string } }> } };
/** Assemble the original JSON shape only after the complete SDK stream finishes. */
export async function collectChat(stream: AsyncIterable<Chunk>) {
  const choices = new Map<number, CollectedChoice>();
  const tools = new Map<string, { id: string; type: "function"; function: { name: string; arguments: string } }>();
  let usage: unknown; let id = ""; let model = "";
  for await (const event of stream) {
    if (!("choices" in event)) throw new Error("Gateway stream returned an error frame");
    id = event.id; model = event.model;
    if (event.usage) usage = event.usage;
    for (const c of event.choices) {
      if (c.finish_reason === "content_filter" || c.finish_reason === "error") throw new Error("AI output filtered or failed");
      const choice = choices.get(c.index) ?? { index: c.index, finish_reason: null, message: { role: "assistant", content: "" } };
      choice.message.content += c.delta.content ?? "";
      if (c.delta.refusal) choice.message.refusal = (choice.message.refusal ?? "") + c.delta.refusal;
      for (const t of c.delta.tool_calls ?? []) {
        const key = `${c.index}:${t.index}`;
        const tc = tools.get(key) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
        if (t.id) tc.id = t.id;
        if (t.function?.name) tc.function.name += t.function.name;
        tc.function.arguments += t.function?.arguments ?? "";
        tools.set(key, tc);
      }
      if (c.finish_reason) choice.finish_reason = c.finish_reason;
      choices.set(c.index, choice);
    }
  }
  if (!choices.size || [...choices.values()].some(c => !c.finish_reason)) throw new Error("Incomplete AI stream");
  for (const c of choices.values()) {
    const ts = [...tools].filter(([key]) => key.startsWith(`${c.index}:`)).map(([, t]) => t);
    if (ts.length) c.message.tool_calls = ts;
  }
  return { id, model, choices: [...choices.values()], ...(usage ? { usage } : {}) };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const nativeFetch = globalThis.fetch.bind(globalThis);
export async function migratedGatewayFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.hostname !== "ai.gateway.lovable.dev") return nativeFetch(input, init);
  const body = init?.body;
  try {
    if (url.pathname === "/v1/audio/transcriptions" && body instanceof FormData && body.get("model") === "openai/gpt-transcribe") {
      const file = body.get("file");
      if (!(file instanceof Blob) || file.size < 1024) return json({ error: "Áudio vazio ou inválido." }, 400);
      const language = body.get("language");
      const result = await transcribeAudio({ model: "openai/gpt-transcribe", file, ...(typeof language === "string" ? { language } : {}) });
      return json(typeof result === "string" ? { text: result } : result);
    }
    if (typeof body !== "string") return nativeFetch(input, init);
    const raw: unknown = JSON.parse(body);
    const selected = z.object({ model: z.string() }).safeParse(raw);
    if (!selected.success) return nativeFetch(input, init);
    if (url.pathname === "/v1/images/generations" && selected.data.model === "google/gemini-3-pro-image") {
      const p = z.object({ model: z.literal("google/gemini-3-pro-image"), messages: z.array(message), modalities: z.array(z.enum(["text", "image"])).optional(), stream: z.boolean().optional() }).strict().parse(raw);
      return json(await generateImage({ model: "google/gemini-3-pro-image", messages: p.messages, modalities: ["image", "text"] }));
    }
    if (url.pathname !== "/v1/chat/completions" || !["google/gemini-3.8-flash", "google/gemini-3.1-flash-lite", "openai/gpt-6-luna"].includes(selected.data.model)) return nativeFetch(input, init);
    const { model, stream: wantsStream, messages, max_tokens: legacyCap, max_completion_tokens: completionCap, ...fields } = migratedChatSchema.parse(raw);
    if (legacyCap !== undefined && completionCap !== undefined && legacyCap !== completionCap) return json({ error: "Conflicting output caps" }, 400);
    const max_tokens = completionCap ?? legacyCap;
    let result: GatewayStream<Chunk>;
    switch (model) {
      case "google/gemini-3.8-flash": result = await streamChatCompletion({ model: "google/gemini-3.8-flash", messages, max_tokens, ...fields, stream_options: { include_usage: true } }); break;
      case "google/gemini-3.1-flash-lite": result = await streamChatCompletion({ model: "google/gemini-3.1-flash-lite", messages, max_tokens, ...fields, stream_options: { include_usage: true } }); break;
      case "openai/gpt-6-luna": {
        // LIA's OpenAI fallback is text-only, with no tools; don't silently discard fields.
        const { tools, tool_choice, ...textFields } = fields;
        if (tools || tool_choice || textFields.temperature !== undefined || textFields.top_p !== undefined) return json({ error: "OpenAI fallback accepts text without tools or sampling overrides" }, 400);
        result = await streamChatCompletion({ model: "openai/gpt-6-luna", messages: openaiMessages.parse(messages), max_completion_tokens: max_tokens, response_format: textFields.response_format, tools: [], stream_options: { include_usage: true } });
        break;
      }
    }
    return wantsStream ? result.toResponse() : json(await collectChat(result));
  } catch (error) {
    if (error instanceof GatewayError) return json({ error: { message: error.message, code: error.code, ...error.ids } }, error.httpStatus ?? 502);
    if (error instanceof z.ZodError) return json({ error: "Invalid migrated model request", details: error.flatten() }, 400);
    // A partial/filtered/incomplete stream never becomes a successful JSON result.
    return json({ error: "Falha na resposta da IA." }, 502);
  }
}
