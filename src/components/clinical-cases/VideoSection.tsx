import { useState } from "react";
import { ExternalLink, Plus, Trash2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ccVideoEmbed, type CcVideo, type CcVideoSection } from "@/lib/clinicalCases";

interface Props {
  title?: string; hint?: string; section: CcVideoSection; stepId?: string;
  /** Todos os vídeos do caso; a seção mostra e altera só os seus. */
  videos: CcVideo[]; onChange: (next: CcVideo[]) => void;
}

/** Vídeos por link (YouTube, Vimeo, Panda ou Instagram), com título e descrição; salvos junto com o caso. */
export function VideoSection({ title = "Vídeos", hint, section, stepId, videos, onChange }: Props) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const mine = videos.filter((v) => v.section === section && (section !== "etapa" || v.step_id === stepId));
  const fieldId = `cc-video-${section}-${stepId ?? "caso"}`;

  const add = () => {
    const clean = url.trim();
    if (!clean) return;
    if (!ccVideoEmbed(clean)) { setError("Cole o endereço completo do vídeo, começando por https://"); return; }
    onChange([...videos, { id: crypto.randomUUID(), url: clean, title: "", description: "", section, step_id: stepId ?? null }]);
    setUrl(""); setError("");
  };
  const patch = (id: string, p: Partial<CcVideo>) => onChange(videos.map((v) => (v.id === id ? { ...v, ...p } : v)));

  return (
    <section className="space-y-3" aria-label={title}>
      <div>
        <h4 className="flex items-center gap-1.5 text-sm font-semibold"><Video className="h-4 w-4" /> {title}</h4>
        <p className="text-xs text-muted-foreground">{hint ?? "Cole o endereço do vídeo no YouTube, Vimeo, Panda ou Instagram. Ele aparece dentro do artigo publicado."}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Label htmlFor={fieldId} className="sr-only">Endereço do vídeo</Label>
          <Input id={fieldId} type="url" inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={url} aria-invalid={!!error}
            onChange={(e) => { setUrl(e.target.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        </div>
        <Button type="button" variant="outline" onClick={add}><Plus className="mr-1.5 h-4 w-4" /> Adicionar vídeo</Button>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

      {mine.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {mine.map((v, i) => {
            const e = ccVideoEmbed(v.url);
            return (
              <article key={v.id} className="overflow-hidden rounded-lg border bg-card">
                <header className="flex items-center justify-between border-b px-3 py-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Vídeo {String(i + 1).padStart(2, "0")} · {e?.provider ?? "Link"}</span>
                  <span className="flex items-center gap-0.5">
                    <a href={v.url} target="_blank" rel="noreferrer" title="Abrir vídeo" aria-label="Abrir vídeo em nova aba" className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted"><ExternalLink className="h-4 w-4" /></a>
                    <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-destructive" title="Remover" aria-label="Remover vídeo" onClick={() => { if (window.confirm("Remover este vídeo do caso?")) onChange(videos.filter((x) => x.id !== v.id)); }}><Trash2 className="h-4 w-4" /></Button>
                  </span>
                </header>
                <div className="flex aspect-video items-center justify-center bg-muted">
                  {e?.embed_url
                    ? <iframe src={e.embed_url} title={v.title || `Vídeo ${i + 1}`} loading="lazy" allowFullScreen className="h-full w-full border-0" />
                    : <span className="px-4 text-center text-xs text-muted-foreground">Este endereço não permite exibir o vídeo aqui; no artigo ele aparece como link para assistir.</span>}
                </div>
                <div className="space-y-2 p-3">
                  <div><Label htmlFor={`${fieldId}-t-${v.id}`} className="text-[11px]">Título do vídeo</Label><Input id={`${fieldId}-t-${v.id}`} className="h-8 text-xs" value={v.title ?? ""} onChange={(ev) => patch(v.id, { title: ev.target.value })} /></div>
                  <div><Label htmlFor={`${fieldId}-d-${v.id}`} className="text-[11px]">Descrição</Label><Textarea id={`${fieldId}-d-${v.id}`} rows={2} className="text-xs" value={v.description ?? ""} onChange={(ev) => patch(v.id, { description: ev.target.value })} /></div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
