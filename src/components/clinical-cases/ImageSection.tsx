import { useRef, useState } from "react";
import { ChevronDown, ExternalLink, ImagePlus, Loader2, Star, Trash2, CheckCircle2, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { CC_VIEW_TYPES } from "@/lib/clinicalCases";
import { ccCall, ccUpload, useCcPortalToken, type CcMedia } from "./api";

const ACCEPT = ".jpg,.jpeg,.png,.webp,.heic,.heif,image/jpeg,image/png,image/webp,image/heic,image/heif";

interface Props {
  title: string; hint?: string; section: string; stepId?: string; followupId?: string;
  media: CcMedia[]; allMedia: CcMedia[]; setAllMedia: (next: CcMedia[]) => void;
  /** Garante que o caso exista (rascunho salvo) antes do primeiro envio. */
  ensureCase: () => Promise<string>;
  primaryLabel?: string; accept?: string; figureOffset?: number;
}

/** Componente único de envio: arrastar, selecionar vários, câmera do celular, legenda, descrição, data e imagem principal. */
export function ImageSection({ title, hint, section, stepId, followupId, media, allMedia, setAllMedia, ensureCase, primaryLabel, accept = ACCEPT }: Props) {
  const { toast } = useToast();
  const portalToken = useCcPortalToken();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const latest = useRef(allMedia); latest.current = allMedia;

  const send = async (files: File[]) => {
    if (!files.length) return;
    let caseId: string;
    try { caseId = await ensureCase(); } catch (e: any) { toast({ title: "Não foi possível salvar o rascunho", description: e.message, variant: "destructive" }); return; }
    const hasPrimary = media.some((m) => m.is_primary);
    for (const [i, file] of files.entries()) {
      setBusy((b) => [...b, file.name]);
      try {
        const r = await ccUpload(file, { case_id: caseId, section, step_id: stepId, followup_id: followupId, is_primary: !!primaryLabel && !hasPrimary && i === 0, view_type: !!primaryLabel && !hasPrimary && i === 0 ? "principal" : "outra" }, portalToken);
        const next = r.media.is_primary ? latest.current.map((m) => (m.section === section ? { ...m, is_primary: false } : m)) : latest.current;
        setAllMedia([...next, r.media]);
        if (!r.drive_ok) toast({ title: "Imagem guardada", description: "A cópia para o Drive ficou pendente e pode ser refeita depois. O arquivo não foi perdido." });
      } catch (e: any) {
        toast({ title: `Falha ao enviar ${file.name}`, description: e.message, variant: "destructive" });
      } finally { setBusy((b) => b.filter((n) => n !== file.name)); }
    }
  };

  const patch = async (m: CcMedia, p: Partial<CcMedia>, local = false) => {
    const apply = (list: CcMedia[]) => list.map((x) => (x.id === m.id ? { ...x, ...p } : p.is_primary && x.section === m.section ? { ...x, is_primary: false } : x));
    setAllMedia(apply(latest.current));
    if (local) return;
    try { await ccCall({ action: "media_update", media_id: m.id, patch: p }, portalToken); }
    catch (e: any) { toast({ title: "Não foi possível salvar a imagem", description: e.message, variant: "destructive" }); }
  };
  const remove = async (m: CcMedia) => {
    if (!window.confirm("Remover esta imagem do caso? O arquivo original continua guardado.")) return;
    try { await ccCall({ action: "media_remove", media_id: m.id }, portalToken); setAllMedia(latest.current.filter((x) => x.id !== m.id)); }
    catch (e: any) { toast({ title: "Não foi possível remover", description: e.message, variant: "destructive" }); }
  };

  return (
    <section className="space-y-3" aria-label={title}>
      <div>
        <h4 className="text-sm font-semibold">{title}</h4>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void send(Array.from(e.dataTransfer.files)); }}
        className={`flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed px-4 py-6 text-center transition-colors ${over ? "border-primary bg-primary/5" : "border-border"}`}
      >
        <ImagePlus className="h-6 w-6 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">Arraste as imagens ou selecione do computador, celular ou câmera</p>
        <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()}>Selecionar fotografias</Button>
        <input ref={input} type="file" multiple accept={accept} className="hidden" aria-label={`Enviar imagens — ${title}`}
          onChange={(e) => { void send(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        {busy.map((n) => <p key={n} className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Enviando {n}…</p>)}
      </div>

      {media.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {media.map((m, i) => (
            <article key={m.id} className={`overflow-hidden rounded-lg border bg-card ${m.is_primary ? "ring-2 ring-primary" : ""}`}>
              <header className="flex items-center justify-between border-b px-3 py-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Figura {String(i + 1).padStart(2, "0")}{m.is_primary && primaryLabel ? ` · ${primaryLabel}` : ""}</span>
                <span className="flex items-center gap-0.5">
                  {primaryLabel && (
                    <Button type="button" size="icon" variant="ghost" className="h-7 w-7" title="Definir como imagem principal" aria-label="Definir como imagem principal" aria-pressed={m.is_primary} onClick={() => void patch(m, { is_primary: true, view_type: "principal" })}>
                      <Star className={`h-4 w-4 ${m.is_primary ? "fill-primary text-primary" : ""}`} />
                    </Button>
                  )}
                  {m.url && <a href={m.url} target="_blank" rel="noreferrer" title="Ampliar" aria-label="Ampliar imagem" className="inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted"><ExternalLink className="h-4 w-4" /></a>}
                  <Button type="button" size="icon" variant="ghost" className="h-7 w-7 text-destructive" title="Remover" aria-label="Remover imagem" onClick={() => void remove(m)}><Trash2 className="h-4 w-4" /></Button>
                </span>
              </header>
              <div className="flex aspect-[4/3] items-center justify-center bg-muted">
                {m.url && !/heic|heif|pdf/.test(m.mime_type) ? <img src={m.url} alt={m.alt_text ?? ""} className="h-full w-full object-contain" loading="lazy" /> : <span className="px-3 text-center text-xs text-muted-foreground">{m.original_filename}</span>}
              </div>
              <div className="space-y-2 p-3">
                <div className="grid grid-cols-2 gap-2">
                  <div><Label className="text-[11px]">Data da imagem</Label><Input type="date" className="h-8 text-xs" value={m.taken_on ?? ""} onChange={(e) => void patch(m, { taken_on: e.target.value || null })} /></div>
                  <div>
                    <Label className="text-[11px]">Tipo</Label>
                    <select className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={m.view_type} onChange={(e) => void patch(m, { view_type: e.target.value })}>
                      {Object.entries(CC_VIEW_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </div>
                </div>
                <div><Label className="text-[11px]">Legenda</Label><Input className="h-8 text-xs" value={m.caption ?? ""} onChange={(e) => void patch(m, { caption: e.target.value }, true)} onBlur={(e) => void patch(m, { caption: e.target.value })} /></div>
                <div><Label className="text-[11px]">Descrição clínica</Label><Textarea rows={2} className="text-xs" value={m.description ?? ""} onChange={(e) => void patch(m, { description: e.target.value }, true)} onBlur={(e) => void patch(m, { description: e.target.value })} /></div>
                <button type="button" className="flex w-full items-center justify-between text-[11px] text-muted-foreground" onClick={() => setOpen(open === m.id ? null : m.id)} aria-expanded={open === m.id}>
                  Nome otimizado e texto alternativo <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open === m.id ? "rotate-180" : ""}`} />
                </button>
                {open === m.id && (
                  <div className="space-y-2 rounded-md bg-muted/50 p-2">
                    <p className="break-all text-[11px]"><strong>Nome otimizado:</strong> {m.optimized_filename || "—"}</p>
                    <p className="break-all text-[11px] text-muted-foreground">Original preservado: {m.original_filename}</p>
                    <div><Label className="text-[11px]">Texto alternativo (ALT)</Label><Textarea rows={2} className="text-xs" value={m.alt_text ?? ""} onChange={(e) => void patch(m, { alt_text: e.target.value }, true)} onBlur={(e) => void patch(m, { alt_text: e.target.value })} /></div>
                  </div>
                )}
                <p className="flex items-center gap-1 text-[11px] text-muted-foreground" title={m.drive_error ?? undefined}>
                  {m.drive_status === "sincronizado" ? <><CheckCircle2 className="h-3.5 w-3.5 text-primary" /> Drive: sincronizado</>
                    : m.drive_status === "nao_aplicavel" ? <>Guardado em armazenamento restrito</>
                    : <><AlertTriangle className="h-3.5 w-3.5 text-destructive" /> Drive: pendente</>}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
