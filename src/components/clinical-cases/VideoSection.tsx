import { useRef, useState } from "react";
import { ExternalLink, Loader2, Plus, Trash2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { ccVideoEmbed, type CcVideo, type CcVideoSection } from "@/lib/clinicalCases";

import { ccCall, ccUploadVideo, useCcPortalToken } from "./api";
import { validateVideoFile } from "../../../supabase/functions/clinical-cases/video-rules";

interface Props {
  ensureCase: () => Promise<string>;
  title?: string; hint?: string; section: CcVideoSection; stepId?: string;
  /** Todos os vídeos do caso; a seção mostra e altera só os seus. */
  videos: CcVideo[]; onChange: (next: CcVideo[]) => void;
}

/** Upload ao Panda com pasta por autor; links anteriores continuam disponíveis. */
export function VideoSection({ title = "Vídeos", hint, section, stepId, videos, onChange, ensureCase }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const portalToken = useCcPortalToken();
  const [busy, setBusy] = useState(false);
  const latest = useRef(videos); latest.current = videos;
  const upload = async (file?: File) => {
    if (!file) return;
    const invalid = validateVideoFile(file.size, file.type);
    if (invalid) { setError(invalid); return; }
    setBusy(true); setError("");
    try {
      const caseId = await ensureCase();
      const video = await ccUploadVideo(file, { case_id: caseId, section, step_id: stepId }, portalToken);
      onChange([...latest.current, video]);
    } catch (e: any) { setError(e.message); }
    finally { setBusy(false); }
  };
  const refresh = async (v: CcVideo) => {
    setBusy(true); setError("");
    try { const id = await ensureCase(); const r = await ccCall<{ video: CcVideo }>({ action: "video_refresh", id, video_id: v.id }, portalToken); onChange(latest.current.map((x) => x.id === v.id ? r.video : x)); }
    catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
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
        <p className="text-xs text-muted-foreground">{hint ?? "Envie o arquivo do celular ou computador. O vídeo vai ao Panda Video, na pasta do autor. MP4, MOV ou WebM, até 200 MB."}</p>
      </div>
      <div className="rounded-lg border-2 border-dashed p-4 text-center" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!busy) void upload(e.dataTransfer.files[0]); }}>
        <Button type="button" variant="outline" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Video className="mr-2 h-4 w-4" />} {busy ? "Enviando ao Panda Video…" : "Selecionar arquivo de vídeo"}</Button>
        <input ref={input} type="file" accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm" className="hidden" aria-label={`Enviar arquivo de vídeo — ${title}`} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
        <p className="mt-2 text-xs text-muted-foreground">Ou arraste o arquivo aqui</p>
      </div>
      <details><summary className="cursor-pointer text-xs text-muted-foreground">Usar um vídeo já hospedado por link</summary>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row">
        <div className="flex-1">
          <Label htmlFor={fieldId} className="sr-only">Endereço do vídeo</Label>
          <Input id={fieldId} type="url" inputMode="url" placeholder="https://www.youtube.com/watch?v=…" value={url} aria-invalid={!!error}
            onChange={(e) => { setUrl(e.target.value); setError(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
        </div>
        <Button type="button" variant="outline" onClick={add}><Plus className="mr-1.5 h-4 w-4" /> Adicionar vídeo</Button>
      </div>
      </details>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

      {mine.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {mine.map((v, i) => {
            const e = ccVideoEmbed(v.url);
            return (
              <article key={v.id} className="overflow-hidden rounded-lg border bg-card">
                <header className="flex items-center justify-between border-b px-3 py-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Vídeo {String(i + 1).padStart(2, "0")} · {v.panda_id ? "Panda Video" : e?.provider ?? "Link"}</span>
                  <span className="flex items-center gap-0.5">
                    {v.url && <a href={v.url} target="_blank" rel="noreferrer" title="Abrir vídeo" aria-label="Abrir vídeo em nova aba" className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted"><ExternalLink className="h-4 w-4" /></a>}
                    <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-destructive" title="Remover" aria-label="Remover vídeo" onClick={() => { if (window.confirm("Remover este vídeo do caso?")) onChange(videos.filter((x) => x.id !== v.id)); }}><Trash2 className="h-4 w-4" /></Button>
                  </span>
                </header>
                <div className="flex aspect-video items-center justify-center bg-muted">
                  {e?.embed_url
                    ? <iframe src={e.embed_url} title={v.title || `Vídeo ${i + 1}`} loading="lazy" allowFullScreen className="h-full w-full border-0" />
                    : v.panda_id ? <div className="px-4 text-center text-xs text-muted-foreground"><p>{v.panda_status === "error" ? "Panda Video não conseguiu processar este arquivo." : "Arquivo recebido. Panda Video está preparando o player."}</p><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void refresh(v)}>Atualizar vídeo</Button></div> : <span className="px-4 text-center text-xs text-muted-foreground">Este endereço não permite exibir o vídeo aqui; no artigo ele aparece como link para assistir.</span>}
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
