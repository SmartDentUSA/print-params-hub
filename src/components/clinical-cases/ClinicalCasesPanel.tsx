import { useCallback, useEffect, useMemo, useState } from "react";
import { ExternalLink, FolderOpen, ImageIcon, Loader2, Plus, Search, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { BdAuthenticationError } from "@/lib/beyondDigitalRequest";
import { CC_CLINICAL_STATUS, CC_EDITORIAL_STATUS, CC_SPECIALTIES, ccFormatDate, type CcMode, type CcStepKey } from "@/lib/clinicalCases";
import { CcPortalContext, ccCall, type CcListItem } from "./api";
import { ClinicalCaseModal, type ClinicalCaseModalProps } from "./ClinicalCaseModal";

interface Props {
  /** Com profissional: casos em que ele é autor ou coautor, e novos casos já nascem com ele como autor principal. */
  leadId?: string | null; origin?: ClinicalCaseModalProps["origin"]; compact?: boolean;
  /** Quando aberto pelo Portal Profissional Parceiro, autentica com o token do profissional. */
  portalToken?: string | null;
}
const REVIEW = ["submetido", "em_revisao", "aguardando_ajustes", "aguardando_autor", "aprovado"];

export function ClinicalCasesPanel({ leadId, origin = "conteudos", compact, portalToken }: Props) {
  const { toast } = useToast();
  const [cases, setCases] = useState<CcListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState(""); const [specialty, setSpecialty] = useState(""); const [status, setStatus] = useState(""); const [year, setYear] = useState("");
  const [modal, setModal] = useState<{ caseId?: string; startStep?: CcStepKey; openFollowup?: boolean; initialMode?: CcMode } | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);

  const load = useCallback(async () => {
    try { const r = await ccCall<{ cases: CcListItem[] }>({ action: "list", lead_id: leadId ?? undefined }, portalToken); setCases(r.cases); setError(null); }
    catch (e: any) { setError(e instanceof BdAuthenticationError ? "Sua sessão expirou. Entre novamente para ver os casos clínicos." : e.message); }
    finally { setLoading(false); }
  }, [leadId, portalToken]);
  useEffect(() => { setLoading(true); void load(); }, [load]);

  const shown = useMemo(() => cases.filter((c) =>
    (!q.trim() || `${c.title} ${c.case_code} ${c.procedure_name ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()))
    && (!specialty || c.specialty === specialty) && (!status || c.editorial_status === status)
    && (!year || String(c.dates?.execucao ?? "").startsWith(year))), [cases, q, specialty, status, year]);
  const years = useMemo(() => Array.from(new Set(cases.map((c) => String(c.dates?.execucao ?? "").slice(0, 4)).filter(Boolean))).sort().reverse(), [cases]);
  const count = (pred: (c: CcListItem) => boolean) => cases.filter(pred).length;

  const remove = async (c: CcListItem) => {
    if (!window.confirm(`Excluir o rascunho "${c.title || "Caso sem título"}"? As imagens enviadas também serão apagadas e não é possível desfazer.`)) return;
    try { await ccCall({ action: "delete_draft", id: c.id }, portalToken); toast({ title: "Rascunho excluído" }); await load(); }
    catch (e: any) { toast({ title: "Não foi possível excluir", description: e.message, variant: "destructive" }); }
  };

  const openFolder = async (which: "cases_folder_id" | "beyond_folder_id") => {
    if (!leadId) return;
    setFolderBusy(true);
    try {
      const r = await ccCall<{ folders: Record<string, string | null> }>({ action: "professional_folders", lead_id: leadId });
      const id = r.folders[which];
      if (id) window.open(`https://drive.google.com/drive/folders/${id}`, "_blank", "noopener");
    } catch (e: any) { toast({ title: "Não foi possível abrir a pasta", description: e.message, variant: "destructive" }); }
    finally { setFolderBusy(false); }
  };

  return (
    <CcPortalContext.Provider value={portalToken ?? null}>
    <section className="space-y-4" aria-label="Casos clínicos">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold">Casos clínicos</h3>
          <p className="text-xs text-muted-foreground">Total: {cases.length} · Publicados: {count((c) => c.editorial_status === "publicado")} · Em revisão: {count((c) => REVIEW.includes(c.editorial_status))} · Rascunhos: {count((c) => c.editorial_status === "rascunho")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => setModal({ initialMode: "step" })}><Plus className="mr-1.5 h-4 w-4" /> Novo step by step</Button>
          <Button type="button" onClick={() => setModal({})}><Plus className="mr-1.5 h-4 w-4" /> Novo caso clínico</Button>
        </div>
      </div>
      {leadId && !portalToken && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={folderBusy} onClick={() => void openFolder("cases_folder_id")}><FolderOpen className="mr-1.5 h-4 w-4" /> Abrir pasta Casos clínicos no Drive</Button>
          <Button type="button" size="sm" variant="outline" disabled={folderBusy} onClick={() => void openFolder("beyond_folder_id")}><FolderOpen className="mr-1.5 h-4 w-4" /> Abrir pasta Imagens BEYOND DIGITAL</Button>
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
        <div className="relative"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Buscar caso" placeholder="Buscar caso…" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select aria-label="Especialidade" className="h-10 rounded-md border border-input bg-background px-2 text-sm" value={specialty} onChange={(e) => setSpecialty(e.target.value)}><option value="">Especialidade</option>{CC_SPECIALTIES.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        <select aria-label="Situação editorial" className="h-10 rounded-md border border-input bg-background px-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Situação</option>{Object.entries(CC_EDITORIAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select aria-label="Período de execução" className="h-10 rounded-md border border-input bg-background px-2 text-sm" value={year} onChange={(e) => setYear(e.target.value)}><option value="">Período</option>{years.map((y) => <option key={y} value={y}>{y}</option>)}</select>
      </div>

      {loading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando casos…</p>
        : error ? <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">{error}</p>
        : !shown.length ? (
          <div className="rounded-lg border border-dashed px-6 py-10 text-center">
            <ImageIcon className="mx-auto mb-2 h-7 w-7 text-muted-foreground" />
            <p className="text-sm font-medium">{cases.length ? "Nenhum caso com esses filtros" : "Nenhum caso clínico documentado ainda"}</p>
            {!cases.length && <p className="mt-1 text-xs text-muted-foreground">Comece por um caso rápido e complete depois: é sempre o mesmo registro.</p>}
          </div>
        ) : (
          <div className={`grid gap-3 ${compact ? "" : "lg:grid-cols-2"}`}>
            {shown.map((c) => (
              <article key={c.id} className="flex gap-3 rounded-lg border bg-card p-3">
                <div className="flex h-24 w-28 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                  {c.cover_url ? <img src={c.cover_url} alt="" className="h-full w-full object-cover" loading="lazy" /> : <ImageIcon className="h-6 w-6 text-muted-foreground" />}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h4 className="truncate text-sm font-semibold" title={c.title}>{c.title || "Caso sem título"}</h4>
                    <Badge variant={c.editorial_status === "publicado" ? "default" : "secondary"} className="text-[10px]">{CC_EDITORIAL_STATUS[c.editorial_status as keyof typeof CC_EDITORIAL_STATUS] ?? c.editorial_status}</Badge>
                    {c.mode === "step" && <Badge variant="outline" className="text-[10px]">Step by step</Badge>}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">{[c.specialty, c.procedure_name, c.mode === "step" ? "" : CC_CLINICAL_STATUS[c.clinical_status as keyof typeof CC_CLINICAL_STATUS]].filter(Boolean).join(" · ") || c.case_code}</p>
                  {!leadId && <p className="truncate text-xs text-muted-foreground">{c.authors.map((a) => a.name).filter(Boolean).join(", ") || "Autor não definido"}</p>}
                  {c.products.length > 0 && <p className="truncate text-xs text-muted-foreground">Produtos: {c.products.join(", ")}</p>}
                  <p className="text-xs">Executado em: <strong>{ccFormatDate(c.dates?.execucao) || "não informado"}</strong> · {c.image_count} {c.image_count === 1 ? "imagem" : "imagens"}</p>
                  {c.mode !== "step" && <p className="text-xs">Acompanhamento documentado: <strong>{c.documented_followup || "sem avaliações"}</strong>{c.last_evaluation ? ` · última avaliação ${ccFormatDate(c.last_evaluation)}` : ""}</p>}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setModal({ caseId: c.id })}>Editar</Button>
                    {c.mode !== "step" && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => setModal({ caseId: c.id, startStep: "acompanhamento", openFollowup: true })}>+ Acompanhamento</Button>}
                    {c.editorial_status === "rascunho" && <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-destructive hover:text-destructive" onClick={() => void remove(c)}><Trash2 className="mr-1 h-3 w-3" /> Excluir</Button>}
                    {c.editorial_status === "publicado" && c.slug && <a className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted" href={`/base-conhecimento/d/${c.slug}`} target="_blank" rel="noreferrer">Visualizar <ExternalLink className="h-3 w-3" /></a>}
                    {c.drive_url && <a className="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs hover:bg-muted" href={c.drive_url} target="_blank" rel="noreferrer">Drive <ExternalLink className="h-3 w-3" /></a>}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

      {modal && (
        <ClinicalCaseModal open onOpenChange={(o) => { if (!o) { setModal(null); void load(); } }} caseId={modal.caseId} authorLeadId={modal.caseId ? null : leadId}
          origin={origin} startStep={modal.startStep} openFollowup={modal.openFollowup} initialMode={modal.initialMode} onChanged={() => void load()} />
      )}
    </section>
    </CcPortalContext.Provider>
  );
}

/** Mesma lista, aberta a partir de um cartão de profissional. */
export function ClinicalCasesDialog({ open, onOpenChange, leadId, name, origin }: { open: boolean; onOpenChange: (o: boolean) => void; leadId: string; name: string; origin?: ClinicalCaseModalProps["origin"] }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle>{name}</DialogTitle><DialogDescription>Casos em que este profissional é autor ou coautor.</DialogDescription></DialogHeader>
        <ClinicalCasesPanel leadId={leadId} origin={origin} />
      </DialogContent>
    </Dialog>
  );
}
