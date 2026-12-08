import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Languages, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import type { LandingI18n, LandingI18nEntry } from "@/lib/lp/landingI18n";

type Lang = "en" | "es";

/** Pede a tradução (EN/ES) dos textos salvos da landing; só o que mudou é traduzido de novo. */
export async function translateLanding(landingPageId: string, force = false): Promise<{ translated: number; total: number; content_i18n: LandingI18n }> {
  const { data, error } = await supabase.functions.invoke("landing-page-translate", { body: { landing_page_id: landingPageId, force } });
  if (error || data?.error) {
    let msg = typeof data?.error === "string" ? data.error : "";
    if (!msg && error && "context" in error) {
      try { msg = (await (error as any).context.json())?.error ?? ""; } catch { /* noop */ }
    }
    throw new Error(typeof msg === "string" && msg ? msg : "Não foi possível traduzir a landing page.");
  }
  if (data?.missing?.en || data?.missing?.es) {
    throw new Error("Alguns textos ainda não foram traduzidos. Os textos concluídos estão salvos; use ‘Traduzir o que falta’ novamente.");
  }
  return data;
}

/** Revisão das traduções da landing: o editor continua em português; aqui só se corrige o texto em inglês e espanhol. */
export function LandingTranslationsDialog({ landingPageId, open, onOpenChange }: { landingPageId: string | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [i18n, setI18n] = useState<LandingI18n>({});
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<"" | "translate" | "save">("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!open || !landingPageId) return;
    setLoading(true);
    setDirty(false);
    supabase
      .from("smartops_form_landing_pages" as any)
      .select("content_i18n")
      .eq("id", landingPageId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) toast.error("Não foi possível carregar as traduções.");
        setI18n(((data as any)?.content_i18n ?? {}) as LandingI18n);
        setLoading(false);
      });
  }, [open, landingPageId]);

  const rows = useMemo(() => {
    const paths = new Set([...Object.keys(i18n.en?.strings ?? {}), ...Object.keys(i18n.es?.strings ?? {})]);
    return [...paths].map((path) => ({ path, src: i18n.en?.strings?.[path]?.src ?? i18n.es?.strings?.[path]?.src ?? "" }));
  }, [i18n]);

  const edit = (lang: Lang, path: string, src: string, text: string) => {
    setDirty(true);
    setI18n((prev) => {
      const strings: Record<string, LandingI18nEntry> = { ...(prev[lang]?.strings ?? {}), [path]: { src, text } };
      return { ...prev, [lang]: { ...(prev[lang] ?? {}), strings } };
    });
  };

  const run = async (force: boolean) => {
    if (!landingPageId) return;
    if (dirty && !window.confirm("Há correções não salvas. Traduzir agora descarta essas correções. Continuar?")) return;
    if (force && !window.confirm("Traduzir tudo de novo substitui também as correções feitas à mão. Continuar?")) return;
    setBusy("translate");
    try {
      const res = await translateLanding(landingPageId, force);
      setI18n(res.content_i18n ?? {});
      setDirty(false);
      toast.success(res.translated ? `${res.translated} texto(s) traduzido(s)` : "Traduções já estavam em dia");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    if (!landingPageId) return;
    setBusy("save");
    const { error } = await supabase.from("smartops_form_landing_pages" as any).update({ content_i18n: i18n } as any).eq("id", landingPageId);
    setBusy("");
    if (error) return toast.error("Não foi possível salvar as correções.");
    setDirty(false);
    toast.success("Correções salvas");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl max-h-[88vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Languages className="w-4 h-4" /> Traduções da landing page</DialogTitle>
          <DialogDescription>
            Visitantes de outros países veem estes textos em inglês ou espanhol. Texto alterado em português volta a aparecer em português até ser traduzido de novo. O formulário e os dados enviados ao CRM não mudam.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => run(false)} disabled={!!busy} className="gap-2">
            {busy === "translate" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Languages className="w-4 h-4" />}
            Traduzir o que falta
          </Button>
          <Button size="sm" variant="outline" onClick={() => run(true)} disabled={!!busy} className="gap-2">
            <RefreshCw className="w-4 h-4" /> Traduzir tudo de novo
          </Button>
          <span className="text-xs text-muted-foreground">{rows.length} texto(s)</span>
          <Button size="sm" variant="default" className="ml-auto" onClick={save} disabled={!dirty || !!busy}>
            {busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : "Salvar correções"}
          </Button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto rounded-md border">
          {loading ? (
            <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
          ) : rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">Esta landing ainda não tem traduções. Salve os textos e use “Traduzir o que falta”.</p>
          ) : (
            <div className="divide-y">
              <div className="grid grid-cols-3 gap-3 px-3 py-2 text-xs font-medium text-muted-foreground bg-muted/50 sticky top-0">
                <span>Português (original)</span><span>English</span><span>Español</span>
              </div>
              {rows.map(({ path, src }) => (
                <div key={path} className="grid grid-cols-3 gap-3 px-3 py-2 items-start">
                  <p className="text-sm whitespace-pre-wrap break-words">{src}</p>
                  {(["en", "es"] as const).map((lang) => (
                    <Textarea
                      key={lang}
                      aria-label={`${lang === "en" ? "English" : "Español"}: ${src.slice(0, 60)}`}
                      value={i18n[lang]?.strings?.[path]?.text ?? ""}
                      onChange={(e) => edit(lang, path, i18n[lang]?.strings?.[path]?.src ?? src, e.target.value)}
                      rows={Math.min(6, Math.max(1, Math.ceil(src.length / 42)))}
                      className="text-sm min-h-0"
                    />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
