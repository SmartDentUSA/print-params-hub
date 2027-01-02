// Tradução de conteúdo da Base de Conhecimento. Gera texto com IA paga, então só
// entra quem edita conteúdo (admin ou autor), com a sessão conferida no servidor.
// Nenhuma chave pública, visitante ou chave de serviço dispara a IA por aqui.
import { z } from "npm:zod@3";
import { SYSTEM_SUPER_PROMPT } from "../_shared/system-prompt.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const MAX_BODY_BYTES = 300_000;
const LANGS = { es: "Spanish (Español)", en: "English (United States)" } as const;

const text = (max: number) =>
  z.string().max(max).nullish().transform((v) => (typeof v === "string" && v.trim() ? v : ""));
const Faq = z.object({ question: z.string().min(1).max(2_000), answer: z.string().min(1).max(20_000) }).passthrough();
const Body = z.object({
  title: text(500),
  excerpt: text(2_000),
  htmlContent: text(150_000),
  faqs: z.array(Faq).max(80).nullish().transform((v) => v ?? []),
  targetLanguage: z.enum(["en", "es"]),
});

export interface CompleteResult {
  ok: boolean;
  text?: string;
  error_code?: string;
}
export interface Deps {
  /** Chaves públicas do projeto: recusadas sem consultar nada. */
  publicKeys: string[];
  /** Confere a sessão no servidor de login. null = sessão inválida; erro = falha de infraestrutura. */
  getUserId(token: string): Promise<string | null>;
  /** Papel lido no servidor (admin ou autor). Erro = falha de leitura, nunca "sem papel". */
  isContentEditor(userId: string): Promise<boolean>;
  complete(messages: { role: string; content: string }[]): Promise<CompleteResult>;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};

function stripFences(s: string): string {
  const t = s.trim();
  if (!t.startsWith("```")) return t;
  return t.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

const filled = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

export function createHandler(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    if (req.method !== "POST") return json(405, { error: "Método não permitido." });

    // 1) Quem chama — antes de ler o corpo ou tocar na IA.
    const h = req.headers.get("authorization") ?? "";
    const token = /^bearer\s+/i.test(h) ? h.replace(/^bearer\s+/i, "").trim() : "";
    if (!token || deps.publicKeys.some((k) => k && same(token, k))) return json(401, { error: "Login necessário." });
    let userId: string | null;
    try {
      userId = await deps.getUserId(token);
    } catch {
      return json(500, { error: "Não foi possível confirmar a permissão." });
    }
    if (!userId) return json(401, { error: "Sessão inválida." });
    try {
      if (!(await deps.isContentEditor(userId))) return json(403, { error: "Apenas editores de conteúdo." });
    } catch {
      return json(500, { error: "Não foi possível confirmar a permissão." });
    }

    // 2) Tamanho e formato.
    if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return json(413, { error: "Conteúdo grande demais." });
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { error: "Conteúdo grande demais." });
    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(raw);
    } catch {
      return json(400, { error: "Corpo inválido." });
    }
    const parsed = Body.safeParse(parsedBody);
    if (!parsed.success) return json(400, { error: parsed.error.flatten().fieldErrors });
    const { title, excerpt, htmlContent, faqs, targetLanguage } = parsed.data;
    if (!title && !excerpt && !htmlContent && faqs.length === 0) return json(400, { error: "Nada para traduzir." });

    // 3) Chamada paga.
    const systemPrompt = `You are a professional translator specialized in HTML content translation.

**CRITICAL RULES:**
1. Preserve ALL HTML structure exactly (tags, attributes, classes, IDs)
2. Preserve ALL links (href, src attributes) - DO NOT translate URLs
3. Preserve ALL image URLs - DO NOT change src attributes
4. Translate ONLY text content inside HTML tags
5. Maintain formatting (bold, italic, lists, etc.)
6. Return ONLY the translated HTML, no explanations

**FOR FAQs (if provided):**
- Translate both "question" and "answer" fields
- Maintain exact JSON structure: [{"question": "...", "answer": "..."}]
- Return as valid JSON array`;
    let userPrompt = `Translate the following content from Portuguese to ${LANGS[targetLanguage]}:\n\n`;
    if (title) userPrompt += `**TITLE:**\n${title}\n\n`;
    if (excerpt) userPrompt += `**EXCERPT (max 160 chars):**\n${excerpt}\n\n`;
    if (htmlContent) userPrompt += `**HTML CONTENT:**\n${htmlContent}\n\n`;
    if (faqs.length > 0) userPrompt += `**FAQs:**\n${JSON.stringify(faqs, null, 2)}\n\n`;
    userPrompt += `\nReturn ONLY a JSON object in this exact format:\n{\n  "title": "translated title here",\n  "excerpt": "translated excerpt (max 160 chars)",\n  "html": "translated HTML content",\n  "faqs": [{"question": "...", "answer": "..."}]\n}`;

    let r: CompleteResult;
    try {
      r = await deps.complete([
        { role: "system", content: `${SYSTEM_SUPER_PROMPT}\n\n---\n\nTAREFA ESPECÍFICA: Tradução Profissional\n${systemPrompt}` },
        { role: "user", content: userPrompt },
      ]);
    } catch {
      return json(502, { error: "A tradução falhou.", code: "ai_failed" });
    }
    if (!r.ok) {
      if (r.error_code === "rate_limited") return json(429, { error: "Rate limit em todos os provedores." });
      if (r.error_code === "credits_exhausted") return json(402, { error: "Créditos esgotados em todos os provedores (Lovable + Poe)." });
      return json(502, { error: "A tradução falhou.", code: "ai_failed" });
    }

    // 4) Só vale como tradução o que veio completo. Nunca devolver o original como traduzido.
    const fail = (reason: string) => {
      console.error(`translate-content: resposta da IA recusada (${reason}), idioma=${targetLanguage}`);
      return json(502, { error: "A IA devolveu uma tradução inválida ou incompleta. Nada foi traduzido.", code: "invalid_translation" });
    };
    let out: Record<string, unknown>;
    try {
      const v = JSON.parse(stripFences(r.text ?? ""));
      if (!v || typeof v !== "object" || Array.isArray(v)) return fail("formato");
      out = v as Record<string, unknown>;
    } catch {
      return fail("json");
    }
    if (title && !filled(out.title)) return fail("title");
    if (excerpt && !filled(out.excerpt)) return fail("excerpt");
    if (htmlContent && !filled(out.html)) return fail("html");
    let outFaqs: { question: string; answer: string }[] | null = null;
    if (faqs.length > 0) {
      const f = out.faqs;
      if (!Array.isArray(f) || f.length !== faqs.length || !f.every((x) => x && filled(x.question) && filled(x.answer))) return fail("faqs");
      outFaqs = f.map((x) => ({ question: x.question, answer: x.answer }));
    }

    console.log(`translate-content: ok idioma=${targetLanguage}`);
    return json(200, {
      translatedTitle: title ? out.title : "",
      translatedExcerpt: excerpt ? out.excerpt : "",
      translatedHTML: htmlContent ? out.html : "",
      translatedFAQs: outFaqs,
    });
  };
}
