import { createClient } from "npm:@supabase/supabase-js@2";
import { createHandler } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const service = () => createClient(url, serviceKey, { auth: { persistSession: false } });

Deno.serve(createHandler({
  publicKeys: [Deno.env.get("SUPABASE_ANON_KEY") ?? "", Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? ""],
  // O servidor de login confere assinatura, validade e existência da sessão.
  getUserId: async (token) => {
    const { data, error } = await service().auth.getUser(token);
    if (error || !data?.user) {
      const status = (error as { status?: number } | null)?.status ?? 0;
      if (error && (status >= 500 || status === 0)) throw error;
      return null;
    }
    return data.user.id;
  },
  // Mesma regra de quem pode gravar em knowledge_contents: admin ou autor.
  isContentEditor: async (userId) => {
    const { data, error } = await service().from("user_roles")
      .select("role").eq("user_id", userId).in("role", ["admin", "author"]).limit(1);
    if (error) throw error;
    return (data ?? []).length > 0;
  },
  complete: async (messages) => {
    const { aiComplete } = await import("../_shared/ai-router.ts");
    return await aiComplete({
      task: "content_seo",
      functionName: "translate-content",
      messages,
      temperature: 0.3,
      maxTokens: 16000,
    });
  },
}));
