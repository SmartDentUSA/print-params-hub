import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Copy, ExternalLink, FolderOpen, Loader2, Plus, Trash2, UserCircle, X, AlertTriangle, Sparkles } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { useToast } from "@/hooks/use-toast";
import {
  CC_AUTHORIZATIONS, CC_AUTHOR_ROLES, CC_CLINICAL_STATUS, CC_EDITORIAL_STATUS, CC_FOLLOWUP_CONDITIONS, CC_REQUIRED_AUTHORIZATIONS, CC_RESULT_ASPECTS,
  CC_MODES, CC_RESULT_STATUS, CC_SPECIALTIES, CC_STEP_REQUIRED_AUTHORIZATIONS, CC_WORKFLOW_SUGGESTIONS, ccElapsed, ccFormatDate, ccQuickMissing, ccReferenceDate, ccVisibleSteps,
  type CcMode, type CcProductRef, type CcStepKey,
} from "@/lib/clinicalCases";
import { ccCall, useCcPortalToken, type CcAuthor, type CcBundle, type CcFollowup, type CcMedia, type CcProfessional, type CcStep } from "./api";
import { PartialDateInput } from "./PartialDateInput";
import { ProfessionalPicker } from "./ProfessionalPicker";
import { ImageSection } from "./ImageSection";
import { VideoSection } from "./VideoSection";
import { Compare, type CompareOption } from "./Compare";
import { FollowupDialog } from "./FollowupDialog";

export interface ClinicalCaseModalProps {
  open: boolean; onOpenChange: (open: boolean) => void;
  caseId?: string | null;
  /** Aberto pela ficha: o profissional já entra como autor principal e o cadastro começa na identificação. */
  authorLeadId?: string | null;
  origin?: "conteudos" | "ficha_profissional" | "ficha_kol" | "beyond_digital";
  startStep?: CcStepKey; openFollowup?: boolean;
  /** Modalidade de um cadastro novo; o existente mantém a que foi salva. */
  initialMode?: CcMode;
  onChanged?: () => void;
}

type Form = Record<string, any>;
const EMPTY: Form = {
  mode: "completo", title: "", specialty: "", complementary_specialties: [], clinical_application: "", procedure_name: "", region: "", teeth: "", arch: "",
  patient_age_range: "", sessions: null, clinical_status: "concluido", dates: {}, initial: {}, planning: {}, result: {}, conclusion: {}, authorizations: {}, seo: {}, faqs: [], videos: [],
};

function fromCase(c: Record<string, any>): Form {
  const f: Form = { ...EMPTY };
  for (const k of Object.keys(EMPTY)) if (c[k] !== undefined && c[k] !== null) f[k] = c[k];
  f.seo = { ...(c.seo ?? {}), slug: c.slug ?? "" };
  return f;
}

export function ClinicalCaseModal({ open, onOpenChange, caseId, authorLeadId, origin = "conteudos", startStep, openFollowup, initialMode, onChanged }: ClinicalCaseModalProps) {
  const { toast } = useToast();
  const portalToken = useCcPortalToken();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<CcBundle | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [authors, setAuthors] = useState<CcAuthor[]>([]);
  const [steps, setSteps] = useState<CcStep[]>([]);
  const [media, setMedia] = useState<CcMedia[]>([]);
  const [stepKey, setStep] = useState<CcStepKey>(startStep ?? "autor");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [followupFor, setFollowupFor] = useState<CcFollowup | "new" | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const idRef = useRef<string | null>(caseId ?? null);
  const dirty = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const state = useRef({ form, authors, steps }); state.current = { form, authors, steps };

  /* Carga inicial */
  useEffect(() => {
    if (!open) return;
    let alive = true;
    idRef.current = caseId ?? null; dirty.current = false;
    setLoading(true); setLoadError(null); setBundle(null); setForm(initialMode && !caseId ? { ...EMPTY, mode: initialMode } : EMPTY); setAuthors([]); setSteps([]); setMedia([]); setSaveState("idle");
    setStep(startStep ?? (authorLeadId && !caseId ? "identificacao" : "autor"));
    (async () => {
      try {
        if (caseId) {
          const b = await ccCall<CcBundle>({ action: "get", id: caseId }, portalToken);
          if (!alive) return;
          setBundle(b); setForm(fromCase(b.case)); setAuthors(b.authors); setSteps(b.steps); setMedia(b.media);
          if (openFollowup) setFollowupFor("new");
        } else if (authorLeadId) {
          const r = await ccCall<{ professional: CcProfessional }>({ action: "professional_get", lead_id: authorLeadId }, portalToken);
          if (!alive) return;
          setAuthors([{ ...r.professional, role: "autor_principal" }]); dirty.current = true;
        }
      } catch (e: any) { if (alive) setLoadError(e.message); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [open, caseId, authorLeadId, startStep, openFollowup, initialMode, portalToken]);

  /* Salvamento: uma gravação por vez, sempre com o estado mais recente */
  const save = useCallback((): Promise<string> => {
    const job = queue.current.then(async () => {
      const s = state.current;
      setSaveState("saving");
      try {
        const { faqs, ...patch } = s.form;
        const b = await ccCall<CcBundle>({
          action: "save", id: idRef.current ?? undefined, origin,
          patch: { ...patch, faqs: (faqs as any[]).filter((q) => q.question?.trim() && q.answer?.trim()) },
          authors: s.authors.map((a) => ({ lead_id: a.lead_id, role: a.role })), steps: s.steps,
        }, portalToken);
        idRef.current = b.case.id; setBundle(b); setSaveState("saved"); onChanged?.();
        return b.case.id as string;
      } catch (e) { setSaveState("error"); throw e; }
    });
    queue.current = job.catch(() => undefined);
    return job;
  }, [origin, onChanged, portalToken]);

  const ensureCase = useCallback(async () => idRef.current ?? (await save()), [save]);

  useEffect(() => {
    if (!open || loading || !dirty.current) return;
    if (!idRef.current && !form.title.trim() && !authors.length) return;
    const t = setTimeout(() => { dirty.current = false; save().catch(() => undefined); }, 1500);
    return () => clearTimeout(t);
  }, [form, authors, steps, open, loading, save]);

  const set = (patch: Form) => { dirty.current = true; setForm((f) => ({ ...f, ...patch })); };
  const setIn = (group: string, patch: Form) => { dirty.current = true; setForm((f) => ({ ...f, [group]: { ...(f[group] ?? {}), ...patch } })); };
  const touchAuthors = (next: CcAuthor[]) => { dirty.current = true; setAuthors(next); };
  const touchSteps = (next: CcStep[]) => { dirty.current = true; setSteps(next); };

  const stepOnly = form.mode === "step";
  // No step by step só o processo é documentado: as etapas ficam com os campos essenciais, como no caso rápido.
  const quick = form.mode === "rapido" || stepOnly;
  const visibleSteps = ccVisibleSteps(form.mode);
  // Ao trocar de modalidade, a etapa aberta pode deixar de existir: volta para a primeira.
  const step: CcStepKey = visibleSteps.some((s) => s.key === stepKey) ? stepKey : visibleSteps[0].key;
  const index = Math.max(0, visibleSteps.findIndex((s) => s.key === step));
  const editorial = (bundle?.case.editorial_status ?? "rascunho") as keyof typeof CC_EDITORIAL_STATUS;
  const quickMissing = useMemo(() => ccQuickMissing({ ...form, authors, media }), [form, authors, media]);
  const reference = ccReferenceDate(form.dates);
  const mediaOf = (section: string, pred: (m: CcMedia) => boolean = () => true) => media.filter((m) => m.section === section && pred(m)).sort((a, b) => a.position - b.position);

  const close = async () => {
    if (dirty.current) { dirty.current = false; try { await save(); } catch { /* estado de erro já aparece no cabeçalho */ } }
    onOpenChange(false);
  };

  const changeStatus = async (status: string) => {
    setStatusBusy(true);
    try {
      dirty.current = false; const id = await save();
      const b = await ccCall<CcBundle>({ action: "set_status", id, status }, portalToken);
      setBundle(b); onChanged?.();
      toast({ title: `Situação: ${CC_EDITORIAL_STATUS[status as keyof typeof CC_EDITORIAL_STATUS]}`, description: status === "publicado" ? "O caso está na Base de Conhecimento, em Casos Clínicos." : undefined });
    } catch (e: any) { toast({ title: "Não foi possível mudar a situação", description: e.message, variant: "destructive" }); }
    finally { setStatusBusy(false); }
  };

  const suggestSeo = async () => {
    try {
      dirty.current = false; const id = await save();
      const r = await ccCall<{ seo: Form; faqs: { question: string; answer: string }[] }>({ action: "seo_suggest", id }, portalToken);
      const firstPublished = !!bundle?.case.first_published_at;
      set({ seo: { ...r.seo, slug: firstPublished ? form.seo?.slug : r.seo.slug }, faqs: form.faqs?.length ? form.faqs : r.faqs });
      toast({ title: "Sugestões preenchidas", description: "Montadas só com o que foi informado no caso. Revise antes de enviar." });
    } catch (e: any) { toast({ title: "Não foi possível gerar as sugestões", description: e.message, variant: "destructive" }); }
  };

  const videos = (section: "inicial" | "planejamento" | "etapa" | "resultado", stepId?: string, title?: string) => (
    <VideoSection ensureCase={async () => { dirty.current = false; return save(); }} title={title} section={section} stepId={stepId} videos={form.videos ?? []} onChange={(next) => set({ videos: next })} />
  );
  const beforeAfter = () => {
    const before = mediaOf("inicial", (m) => m.is_primary)[0];
    const after = mediaOf("resultado", (m) => m.is_primary)[0];
    const options: CompareOption[] = [before, after].filter((m): m is CcMedia => !!m?.url).map((m) => ({ id: m.id, label: m.section === "inicial" ? "Antes" : "Depois", url: m.url! }));
    return (
      <div className="space-y-4 rounded-lg border p-4">
        <div>
          <h4 className="text-sm font-semibold">Antes e depois</h4>
          <p className="text-xs text-muted-foreground">Opcional. Envie a fotografia de antes e a de depois do processo, de preferência na mesma vista. A primeira de cada lado vira a principal da comparação.</p>
        </div>
        <ImageSection title="Antes" section="inicial" primaryLabel="Antes" media={mediaOf("inicial")} allMedia={media} setAllMedia={setMedia} ensureCase={ensureCase} />
        <ImageSection title="Depois" section="resultado" primaryLabel="Depois" media={mediaOf("resultado")} allMedia={media} setAllMedia={setMedia} ensureCase={ensureCase} />
        {options.length === 2 && <Compare options={options} />}
        {videos("resultado", undefined, "Vídeo do resultado")}
      </div>
    );
  };
  const text = (group: string, key: string, label: string, rows = 3, placeholder?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`cc-${group}-${key}`} className="text-xs">{label}</Label>
      <Textarea id={`cc-${group}-${key}`} rows={rows} placeholder={placeholder} value={form[group]?.[key] ?? ""} onChange={(e) => setIn(group, { [key]: e.target.value })} />
    </div>
  );
  const line = (key: string, label: string, placeholder?: string) => (
    <div className="space-y-1.5">
      <Label htmlFor={`cc-${key}`} className="text-xs">{label}</Label>
      <Input id={`cc-${key}`} placeholder={placeholder} value={form[key] ?? ""} onChange={(e) => set({ [key]: e.target.value })} />
    </div>
  );

  const statusBar = () => (
    <>
      {!!bundle?.blockers.length && (
        <div className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4 text-destructive" /> Falta para publicar</p>
          <ul className="list-disc space-y-0.5 pl-5 text-sm">{bundle.blockers.map((b) => <li key={b}>{b}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Situação editorial: <strong>{CC_EDITORIAL_STATUS[editorial]}</strong></span>
        {(bundle?.next_statuses ?? ["submetido"]).map((s) => (
          <Button key={s} type="button" size="sm" disabled={statusBusy} variant={s === "publicado" || s === "submetido" || s === "aprovado" ? "default" : "outline"} onClick={() => void changeStatus(s)}>
            {{ submetido: "Enviar para revisão", em_revisao: "Iniciar revisão", aguardando_ajustes: "Pedir ajustes", aguardando_autor: "Pedir aprovação do autor", aprovado: "Aprovar", publicado: "Publicar", despublicado: "Despublicar", arquivado: "Arquivar", rascunho: "Voltar para rascunho" }[s] ?? s}
          </Button>
        ))}
        {bundle?.public_url && <a href={bundle.public_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline-offset-2 hover:underline">Abrir publicação <ExternalLink className="h-3.5 w-3.5" /></a>}
      </div>
    </>
  );

  /* ───── Etapas ───── */
  const body: Record<CcStepKey, () => JSX.Element> = {
    autor: () => (
      <div className="space-y-5">
        <div className="space-y-2">
          <h4 className="text-sm font-semibold">Autores do caso</h4>
          {!authors.length && <p className="text-xs text-muted-foreground">Selecione abaixo o profissional responsável. Os dados vêm do cadastro existente; nada precisa ser digitado de novo.</p>}
          {authors.map((a, i) => (
            <div key={a.lead_id} className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted">
                {a.photo_url ? <img src={a.photo_url} alt={a.name} className="h-full w-full object-cover" /> : <UserCircle className="h-7 w-7 text-muted-foreground" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{a.name}</p>
                <p className="truncate text-xs text-muted-foreground">{[a.specialty, a.cro ? `CRO ${a.cro}` : "", [a.city, a.state, a.country].filter(Boolean).join(" / ")].filter(Boolean).join(" · ") || "Sem dados profissionais no cadastro"}</p>
                <p className="mt-1 flex flex-wrap gap-1">{a.origins?.map((o) => <Badge key={o} variant="secondary" className="text-[10px]">{o}</Badge>)}{a.business_id && <Badge variant="outline" className="text-[10px]">ID negócio {a.business_id}</Badge>}</p>
                {!a.photo_url && <p className="mt-1 text-[11px] text-muted-foreground">Sem fotografia no cadastro: inclua a foto real na ficha do profissional.</p>}
              </div>
              <select aria-label={`Função de ${a.name}`} className="h-9 rounded-md border border-input bg-background px-2 text-xs" value={a.role}
                onChange={(e) => touchAuthors(authors.map((x) => x.lead_id === a.lead_id ? { ...x, role: e.target.value } : e.target.value === "autor_principal" && x.role === "autor_principal" ? { ...x, role: "coautor" } : x))}>
                {Object.entries(CC_AUTHOR_ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              {!portalToken && (
                <span className="flex gap-0.5">
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Mover autor para cima" disabled={i === 0} onClick={() => { const n = [...authors]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; touchAuthors(n); }}><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Mover autor para baixo" disabled={i === authors.length - 1} onClick={() => { const n = [...authors]; [n[i + 1], n[i]] = [n[i], n[i + 1]]; touchAuthors(n); }}><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Remover ${a.name}`} onClick={() => touchAuthors(authors.filter((x) => x.lead_id !== a.lead_id))}><X className="h-4 w-4" /></Button>
                </span>
              )}
            </div>
          ))}
        </div>
        {portalToken ? (
          <p className="text-xs text-muted-foreground">Você está identificado automaticamente como autor principal deste caso. Para incluir coautores, informe a equipe durante a revisão.</p>
        ) : (
          <div className="space-y-2">
            <h4 className="text-sm font-semibold">{authors.length ? "Adicionar coautor" : "Selecionar o autor"}</h4>
            <ProfessionalPicker excludeIds={authors.map((a) => a.lead_id)} onPick={(p) => touchAuthors([...authors, { ...p, role: authors.some((a) => a.role === "autor_principal") ? "coautor" : "autor_principal" }])} />
          </div>
        )}
      </div>
    ),

    identificacao: () => (
      <div className="space-y-5">
        {line("title", stepOnly ? "Título do step by step" : "Título do caso clínico", stepOnly ? "Ex.: Caracterização de coroas impressas" : undefined)}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cc-specialty" className="text-xs">{stepOnly ? "Especialidade (opcional)" : "Especialidade principal"}</Label>
            <select id="cc-specialty" className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={form.specialty ?? ""} onChange={(e) => set({ specialty: e.target.value })}>
              <option value="">Selecionar especialidade</option>
              {CC_SPECIALTIES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          {!stepOnly && <div className="space-y-1.5">
            <Label htmlFor="cc-status" className="text-xs">Status clínico</Label>
            <select id="cc-status" className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={form.clinical_status} onChange={(e) => set({ clinical_status: e.target.value })}>
              {Object.entries(CC_CLINICAL_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </div>}
        </div>
        {!quick && (
          <>
            <div className="space-y-1.5">
              <Label className="text-xs">Especialidades complementares</Label>
              <div className="flex flex-wrap gap-1.5">
                {CC_SPECIALTIES.filter((s) => s !== form.specialty).map((s) => {
                  const on = form.complementary_specialties.includes(s);
                  return <button key={s} type="button" aria-pressed={on} onClick={() => set({ complementary_specialties: on ? form.complementary_specialties.filter((x: string) => x !== s) : [...form.complementary_specialties, s] })}
                    className={`rounded-full border px-2.5 py-1 text-xs ${on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"}`}>{s}</button>;
                })}
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {line("clinical_application", "Aplicação clínica")}{line("procedure_name", "Procedimento realizado")}
              {line("region", "Região tratada")}{line("teeth", "Elementos dentários")}
              {line("arch", "Arcada", "Superior, inferior ou ambas")}{line("patient_age_range", "Faixa etária do paciente (opcional)", "Ex.: 30 a 40 anos")}
            </div>
          </>
        )}
        <div className="space-y-3">
          <h4 className="text-sm font-semibold">{stepOnly ? "Data" : "Datas clínicas"}</h4>
          <p className="text-xs text-muted-foreground">{stepOnly ? "Opcional. " : ""}Em casos antigos, informe só o mês e o ano ou apenas o ano. Nenhuma data é preenchida automaticamente.</p>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <PartialDateInput label={stepOnly ? "Execução do processo" : "Execução do caso"} required={!stepOnly} value={form.dates.execucao} onChange={(v) => setIn("dates", { execucao: v })} />
            {!quick && <>
              <PartialDateInput label="Avaliação inicial" value={form.dates.avaliacao} onChange={(v) => setIn("dates", { avaliacao: v })} />
              <PartialDateInput label="Início do tratamento" value={form.dates.inicio} onChange={(v) => setIn("dates", { inicio: v })} />
              <PartialDateInput label="Instalação" value={form.dates.instalacao} onChange={(v) => setIn("dates", { instalacao: v })} />
              <PartialDateInput label="Conclusão" value={form.dates.conclusao} onChange={(v) => setIn("dates", { conclusao: v })} />
              <PartialDateInput label="Documentação do resultado imediato" value={form.dates.resultado_imediato} onChange={(v) => setIn("dates", { resultado_imediato: v })} />
              <PartialDateInput label="Próximo acompanhamento previsto" value={form.dates.proximo_acompanhamento} onChange={(v) => setIn("dates", { proximo_acompanhamento: v })} />
            </>}
          </div>
          {!quick && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="cc-sessions" className="text-xs">Número de sessões</Label><Input id="cc-sessions" type="number" min={0} value={form.sessions ?? ""} onChange={(e) => set({ sessions: e.target.value === "" ? null : Math.max(0, Math.round(+e.target.value)) })} /></div>
              <div className="space-y-1.5"><Label className="text-xs">Duração do tratamento</Label><p className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm">{ccElapsed(form.dates.inicio, form.dates.conclusao) || "Calculada a partir do início e da conclusão"}</p></div>
            </div>
          )}
        </div>
      </div>
    ),

    inicial: () => (
      <div className="space-y-5">
        {text("initial", "queixa", "Queixa principal", 3, "Descreva o motivo da procura pelo atendimento.")}
        {text("initial", "condicao", "Condição clínica inicial")}
        {!quick && <>
          {text("initial", "diagnostico", "Diagnóstico")}{text("initial", "historico", "Histórico clínico relevante", 2)}
          {text("initial", "desafios", "Desafios e limitações (anatômicas, estéticas, funcionais)")}{text("initial", "expectativas", "Expectativas do paciente", 2)}
        </>}
        <ImageSection title="Fotografias de como o paciente chegou" hint="A primeira imagem vira a fotografia principal do antes; depois acrescente vistas, radiografias, tomografias e escaneamentos que se aplicarem."
          section="inicial" primaryLabel="Antes" media={mediaOf("inicial")} allMedia={media} setAllMedia={setMedia} ensureCase={ensureCase} />
        {videos("inicial")}
      </div>
    ),

    planejamento: () => (
      <div className="space-y-5">
        {text("planning", "plano", quick ? "Resumo do tratamento" : "Plano de tratamento", 4)}
        {!quick && <>
          {text("planning", "objetivo", "Objetivo do tratamento", 2)}{text("planning", "justificativa", "Justificativa clínica")}
          {text("planning", "alternativas", "Alternativas consideradas", 2)}{text("planning", "esperado", "Resultados esperados", 2)}{text("planning", "limitacoes", "Limitações previstas", 2)}
          <ImageSection title="Documentação do planejamento" hint="Planejamento digital, design CAD, enceramento, simulações e mock-ups. Simulação não é resultado: identifique no tipo da imagem."
            section="planejamento" media={mediaOf("planejamento")} allMedia={media} setAllMedia={setMedia} ensureCase={ensureCase} />
          {videos("planejamento")}
        </>}
      </div>
    ),

    etapas: () => (
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">{stepOnly ? "Documente o processo de utilização dos produtos, etapa por etapa, na ordem em que é feito. Use quantas etapas quiser." : "Descreva o que foi feito, na ordem em que aconteceu. Use quantas etapas quiser; nenhuma etapa digital é obrigatória."}</p>
        {steps.map((s, i) => {
          const upd = (p: Partial<CcStep>) => touchSteps(steps.map((x) => (x.id === s.id ? { ...x, ...p } : x)));
          const move = (d: number) => { const n = [...steps]; [n[i + d], n[i]] = [n[i], n[i + d]]; touchSteps(n); };
          return (
            <article key={s.id} className="space-y-3 rounded-lg border bg-card p-4">
              <header className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Etapa {String(i + 1).padStart(2, "0")}</span>
                <span className="flex gap-0.5">
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Mover etapa para cima" disabled={i === 0} onClick={() => move(-1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Mover etapa para baixo" disabled={i === steps.length - 1} onClick={() => move(1)}><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label="Duplicar etapa" onClick={() => { const n = [...steps]; n.splice(i + 1, 0, { ...s, id: crypto.randomUUID(), title: `${s.title} (cópia)` }); touchSteps(n); }}><Copy className="h-4 w-4" /></Button>
                  <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label="Excluir etapa" onClick={() => { if (window.confirm("Excluir esta etapa?")) { touchSteps(steps.filter((x) => x.id !== s.id)); set({ videos: (form.videos ?? []).filter((v: any) => v.step_id !== s.id) }); } }}><Trash2 className="h-4 w-4" /></Button>
                </span>
              </header>
              <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                <StepTitleField id={`st-title-${s.id}`} value={s.title} onChange={(title) => upd({ title })} />
                <PartialDateInput label="Data de execução" value={s.executed_on} onChange={(v) => upd({ executed_on: v })} />
              </div>
              <div className="space-y-1.5"><Label htmlFor={`st-desc-${s.id}`} className="text-xs">Descrição do procedimento</Label><Textarea id={`st-desc-${s.id}`} rows={3} value={s.description ?? ""} onChange={(e) => upd({ description: e.target.value })} /></div>
              <ImageSection title="Documentação fotográfica" section="etapa" stepId={s.id} media={mediaOf("etapa", (m) => m.step_id === s.id)} allMedia={media} setAllMedia={setMedia} ensureCase={async () => { dirty.current = false; return save(); }} />
              {videos("etapa", s.id, "Vídeos da etapa")}
              <ProductsField value={s.products ?? []} onChange={(products) => upd({ products })} />
              {!quick && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="space-y-1.5 sm:col-span-3"><Label htmlFor={`st-par-${s.id}`} className="text-xs">Parâmetros técnicos</Label><Textarea id={`st-par-${s.id}`} rows={2} value={s.technical_parameters ?? ""} onChange={(e) => upd({ technical_parameters: e.target.value })} /></div>
                  <div className="space-y-1.5"><Label htmlFor={`st-time-${s.id}`} className="text-xs">Tempo de execução</Label><Input id={`st-time-${s.id}`} value={s.execution_time ?? ""} onChange={(e) => upd({ execution_time: e.target.value })} /></div>
                  <div className="space-y-1.5 sm:col-span-2"><Label htmlFor={`st-resp-${s.id}`} className="text-xs">Responsável</Label><Input id={`st-resp-${s.id}`} value={s.responsible ?? ""} onChange={(e) => upd({ responsible: e.target.value })} /></div>
                </div>
              )}
            </article>
          );
        })}
        <Button type="button" variant="outline" onClick={() => touchSteps([...steps, { id: crypto.randomUUID(), title: CC_WORKFLOW_SUGGESTIONS[steps.length] ?? "", products: [] }])}><Plus className="mr-1.5 h-4 w-4" /> Adicionar nova etapa</Button>
        {stepOnly && (
          <div className="space-y-4 border-t pt-4">
            {beforeAfter()}
            <div className="space-y-2 rounded-lg border p-4">
              <h4 className="text-sm font-semibold">Autorizações</h4>
              <p className="text-xs text-muted-foreground">Necessárias para publicar. Nenhuma vem marcada: quem registra é o responsável pelo conteúdo.</p>
              {CC_STEP_REQUIRED_AUTHORIZATIONS.map((k) => (
                <label key={k} className="flex items-start gap-2 text-sm">
                  <Checkbox className="mt-0.5" checked={form.authorizations[k] === true} onCheckedChange={(on) => setIn("authorizations", { [k]: on === true })} />
                  <span>{CC_AUTHORIZATIONS[k]}<span className="text-destructive"> *</span></span>
                </label>
              ))}
            </div>
            {statusBar()}
          </div>
        )}
      </div>
    ),

    resultado: () => {
      const before = mediaOf("inicial", (m) => m.is_primary)[0];
      const after = mediaOf("resultado", (m) => m.is_primary)[0];
      const options: CompareOption[] = [before, after].filter((m): m is CcMedia => !!m?.url).map((m) => ({ id: m.id, label: m.section === "inicial" ? "Antes" : "Depois", url: m.url! }));
      return (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <figure className="overflow-hidden rounded-lg border bg-muted">
              <div className="flex aspect-[4/3] items-center justify-center">{before?.url ? <img src={before.url} alt={before.alt_text ?? "Antes"} className="h-full w-full object-contain" /> : <span className="px-4 text-center text-xs text-muted-foreground">A fotografia principal do antes aparece aqui quando for enviada na etapa Situação inicial.</span>}</div>
              <figcaption className="border-t bg-card px-3 py-1.5 text-center text-xs font-semibold">ANTES{before?.taken_on ? ` · ${ccFormatDate(before.taken_on)}` : ""}</figcaption>
            </figure>
            <figure className="overflow-hidden rounded-lg border bg-muted">
              <div className="flex aspect-[4/3] items-center justify-center">{after?.url ? <img src={after.url} alt={after.alt_text ?? "Depois"} className="h-full w-full object-contain" /> : <span className="px-4 text-center text-xs text-muted-foreground">Envie abaixo a fotografia do resultado, na mesma vista do antes.</span>}</div>
              <figcaption className="border-t bg-card px-3 py-1.5 text-center text-xs font-semibold">DEPOIS{after?.taken_on ? ` · ${ccFormatDate(after.taken_on)}` : ""}</figcaption>
            </figure>
          </div>
          {options.length === 2 && <Compare options={options} />}
          <ImageSection title="Fotografias de como o paciente ficou" hint="A primeira imagem vira a fotografia principal do depois. Acrescente outras vistas e exames finais."
            section="resultado" primaryLabel="Depois" media={mediaOf("resultado")} allMedia={media} setAllMedia={setMedia} ensureCase={ensureCase} />
          {videos("resultado")}
          {text("result", "descricao", "Descrição do resultado alcançado", 4)}
          {!quick && <>
            <div className="space-y-2">
              <Label className="text-xs">Aspectos avaliados</Label>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {CC_RESULT_ASPECTS.map((a) => { const list: string[] = form.result.aspectos ?? []; return (
                  <label key={a} className="flex items-center gap-2 text-sm"><Checkbox checked={list.includes(a)} onCheckedChange={(on) => setIn("result", { aspectos: on ? [...list, a] : list.filter((x) => x !== a) })} /> {a}</label>
                ); })}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cc-result-status" className="text-xs">Status do resultado</Label>
              <select id="cc-result-status" className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm sm:w-64" value={form.result.status ?? ""} onChange={(e) => setIn("result", { status: e.target.value })}>
                <option value="">Não informado</option>{Object.entries(CC_RESULT_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            {text("result", "intercorrencias", "Intercorrências", 2)}{text("result", "limitacoes", "Limitações", 2)}{text("result", "manutencao", "Necessidade de manutenção", 2)}
          </>}
        </div>
      );
    },

    acompanhamento: () => {
      const list = [...(bundle?.followups ?? [])].sort((a, b) => a.evaluated_on.localeCompare(b.evaluated_on));
      const options: CompareOption[] = [
        ...mediaOf("resultado").filter((m) => m.url).map((m) => ({ id: m.id, label: `Resultado${m.is_primary ? " (principal)" : ""}`, url: m.url! })),
        ...list.flatMap((f) => mediaOf("acompanhamento", (m) => m.followup_id === f.id && !!m.url).map((m, i) => ({ id: m.id, label: `${ccElapsed(reference, f.evaluated_on) || ccFormatDate(f.evaluated_on)} · foto ${i + 1}`, url: m.url! }))),
      ];
      return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-semibold">Histórico do caso clínico</h4>
              <p className="text-xs text-muted-foreground">Acompanhamento documentado: <strong>{bundle?.documented_followup.label || "ainda sem avaliações registradas"}</strong>. O caso continua aberto para novos registros por meses, anos ou décadas.</p>
            </div>
            <Button type="button" onClick={async () => { try { dirty.current = false; await save(); setFollowupFor("new"); } catch (e: any) { toast({ title: "Salve o caso antes", description: e.message, variant: "destructive" }); } }}><Plus className="mr-1.5 h-4 w-4" /> Adicionar acompanhamento</Button>
          </div>
          <ol className="relative space-y-4 border-l-2 border-border pl-5">
            {[{ date: form.dates.avaliacao || form.dates.inicio, title: "Situação inicial", section: "inicial" }, { date: form.dates.conclusao || form.dates.instalacao || form.dates.execucao, title: "Resultado", section: "resultado" }].map((p) => (
              <li key={p.title} className="relative">
                <span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full bg-primary" />
                <p className="text-sm font-medium">{ccFormatDate(p.date) || "Data não informada"} — {p.title}</p>
                <Thumbs items={mediaOf(p.section)} />
              </li>
            ))}
            {list.map((f) => (
              <li key={f.id} className="relative">
                <span className="absolute -left-[27px] top-1 h-3 w-3 rounded-full bg-primary" />
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-medium">{ccFormatDate(f.evaluated_on)}{ccElapsed(reference, f.evaluated_on) ? ` — ${ccElapsed(reference, f.evaluated_on)}` : ""}</p>
                  <Badge variant={f.editorial_status === "publicado" ? "default" : "secondary"} className="text-[10px]">{f.editorial_status === "publicado" ? "Aprovado" : f.editorial_status === "submetido" ? "Em revisão" : "Rascunho"}</Badge>
                  <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setFollowupFor(f)}>Editar</Button>
                  {f.editorial_status !== "publicado" && <Button type="button" size="sm" variant="ghost" className="h-7 text-xs text-destructive hover:text-destructive" onClick={async () => { if (!window.confirm("Excluir este acompanhamento? As imagens dele saem do caso.")) return; try { const b = await ccCall<CcBundle>({ action: "followup_delete", id: f.id }, portalToken); setBundle(b); setMedia(b.media); onChanged?.(); } catch (e: any) { toast({ title: "Não foi possível excluir", description: e.message, variant: "destructive" }); } }}>Excluir</Button>}
                  {bundle?.is_admin && f.editorial_status !== "publicado" && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={async () => { try { setBundle(await ccCall<CcBundle>({ action: "followup_status", id: f.id, status: "publicado" })); onChanged?.(); } catch (e: any) { toast({ title: "Não foi possível aprovar", description: e.message, variant: "destructive" }); } }}>Aprovar</Button>}
                </div>
                {f.condition && <p className="text-xs text-muted-foreground">{CC_FOLLOWUP_CONDITIONS[f.condition as keyof typeof CC_FOLLOWUP_CONDITIONS]}</p>}
                {f.description && <p className="mt-1 whitespace-pre-line text-sm">{f.description}</p>}
                <Thumbs items={mediaOf("acompanhamento", (m) => m.followup_id === f.id)} />
              </li>
            ))}
          </ol>
          <div className="space-y-2 rounded-lg border p-4">
            <h4 className="text-sm font-semibold">Comparar evolução clínica</h4>
            <Compare options={options} />
          </div>
        </div>
      );
    },

    conclusao: () => (
      <div className="space-y-5">
        {!quick && <>
          {text("conclusion", "consideracoes", "Considerações finais", 4)}{text("conclusion", "aprendizados", "Principais aprendizados")}{text("conclusion", "dicas", "Dicas clínicas", 2)}
          {text("conclusion", "recomendacoes", "Recomendações técnicas", 2)}{text("conclusion", "limitacoes", "Limitações", 2)}{text("conclusion", "referencias", "Referências bibliográficas")}
          {text("conclusion", "conflitos", "Conflitos de interesse", 2)}{text("conclusion", "relacoes", "Relações comerciais ou patrocínio", 2)}
          {text("conclusion", "experiencia_paciente", "Experiência do paciente (opcional, fica privada)", 2)}
        </>}
        <div className="space-y-2 rounded-lg border p-4">
          <h4 className="text-sm font-semibold">Autorizações</h4>
          <p className="text-xs text-muted-foreground">As marcadas com * são necessárias para publicar. Nenhuma vem marcada: quem registra é o responsável pelo caso.</p>
          {Object.entries(CC_AUTHORIZATIONS).map(([k, v]) => (
            <label key={k} className="flex items-start gap-2 text-sm">
              <Checkbox className="mt-0.5" checked={form.authorizations[k] === true} onCheckedChange={(on) => setIn("authorizations", { [k]: on === true })} />
              <span>{v}{CC_REQUIRED_AUTHORIZATIONS.includes(k as any) && <span className="text-destructive"> *</span>}</span>
            </label>
          ))}
        </div>
        <ImageSection title="Documentos de autorização" hint="Imagem ou PDF. Ficam em armazenamento restrito: não vão para o Drive compartilhado, para a publicação nem para a Base de Conhecimento."
          section="autorizacao" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" media={mediaOf("autorizacao")} allMedia={media} setAllMedia={setMedia} ensureCase={ensureCase} />
      </div>
    ),

    seo: () => {
      const seo = form.seo ?? {}; const faqs: { question: string; answer: string }[] = form.faqs ?? [];
      const locked = !!bundle?.case.first_published_at;
      return (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Título, endereço, descrição e perguntas são sugeridos a partir do que foi preenchido. Tudo pode ser editado.</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void suggestSeo()}><Sparkles className="mr-1.5 h-4 w-4" /> {seo.meta_description ? "Regenerar SEO" : "Gerar sugestões"}</Button>
          </div>
          <div className="space-y-1.5"><Label htmlFor="cc-seo-title" className="text-xs">Título para buscadores</Label><Input id="cc-seo-title" value={seo.seo_title ?? ""} onChange={(e) => setIn("seo", { seo_title: e.target.value })} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-seo-slug" className="text-xs">Endereço (slug)</Label>
            <Input id="cc-seo-slug" disabled={locked} value={seo.slug ?? ""} onChange={(e) => setIn("seo", { slug: e.target.value })} />
            {locked && <p className="text-[11px] text-muted-foreground">O endereço fica fixo depois da primeira publicação, inclusive quando houver novos acompanhamentos.</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cc-seo-meta" className="text-xs">Descrição para buscadores</Label>
            <Textarea id="cc-seo-meta" rows={3} value={seo.meta_description ?? ""} onChange={(e) => setIn("seo", { meta_description: e.target.value })} />
            <p className="text-[11px] text-muted-foreground">Caracteres: {(seo.meta_description ?? "").length} (ideal entre 140 e 160)</p>
          </div>
          <div className="space-y-1.5"><Label htmlFor="cc-seo-summary" className="text-xs">Resumo editorial</Label><Textarea id="cc-seo-summary" rows={2} value={seo.summary ?? ""} onChange={(e) => setIn("seo", { summary: e.target.value })} /></div>
          <div className="rounded-lg border bg-muted/40 p-3">
            <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Prévia no Google</p>
            <p className="mt-1 text-xs text-muted-foreground">smartdent.com.br › base-conhecimento › d › {seo.slug || "endereco-do-caso"}</p>
            <p className="text-base text-primary">{seo.seo_title || form.title || "Título da publicação"}</p>
            <p className="text-sm text-muted-foreground">{seo.meta_description || "Descrição objetiva do caso clínico."}</p>
          </div>
          <div className="space-y-3">
            <h4 className="text-sm font-semibold">Perguntas frequentes</h4>
            {faqs.map((q, i) => (
              <div key={i} className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between"><Label htmlFor={`faq-q-${i}`} className="text-xs">Pergunta {String(i + 1).padStart(2, "0")}</Label><Button type="button" size="sm" variant="ghost" className="h-7 text-xs text-destructive" onClick={() => set({ faqs: faqs.filter((_, x) => x !== i) })}>Remover</Button></div>
                <Input id={`faq-q-${i}`} value={q.question} onChange={(e) => set({ faqs: faqs.map((x, n) => (n === i ? { ...x, question: e.target.value } : x)) })} />
                <Textarea aria-label={`Resposta ${i + 1}`} rows={2} value={q.answer} onChange={(e) => set({ faqs: faqs.map((x, n) => (n === i ? { ...x, answer: e.target.value } : x)) })} />
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => set({ faqs: [...faqs, { question: "", answer: "" }] })}><Plus className="mr-1.5 h-4 w-4" /> Adicionar pergunta</Button>
          </div>
          <div className="space-y-2 rounded-lg border p-4">
            <h4 className="text-sm font-semibold">Ao publicar, o caso vai para</h4>
            <ul className="space-y-1 text-sm">
              {["Conteúdos → D • Casos Clínicos", "Base de Conhecimento → Artigos → Casos clínicos", "Ficha do autor e dos coautores", "Pasta do caso no Google Drive", "Produtos relacionados"].map((d) => <li key={d} className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-primary" /> {d}</li>)}
            </ul>
          </div>
          {statusBar()}
        </div>
      );
    },
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o) void close(); }}>
        <DialogContent className="flex h-[92vh] w-[95vw] max-w-[95vw] flex-col gap-0 overflow-hidden p-0 sm:rounded-xl" onInteractOutside={(e) => e.preventDefault()}>
          <header className="shrink-0 space-y-3 border-b px-4 py-3 pr-12 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Smart Dent · Casos clínicos</p>
                <DialogTitle className="text-lg">{form.title.trim() || (stepOnly ? (caseId ? "Step by step" : "Novo step by step") : caseId ? "Caso clínico" : "Novo caso clínico")}</DialogTitle>
                <DialogDescription className="sr-only">Documentação do caso clínico em etapas, com salvamento automático.</DialogDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {bundle?.case.case_code && <Badge variant="outline">{bundle.case.case_code}</Badge>}
                <Badge variant="secondary">{CC_EDITORIAL_STATUS[editorial]}</Badge>
                <div className="flex rounded-md border p-0.5" role="group" aria-label="Modalidade de preenchimento">
                  {(Object.keys(CC_MODES) as CcMode[]).map((m) => <button key={m} type="button" aria-pressed={form.mode === m} onClick={() => set({ mode: m })} className={`rounded px-2.5 py-1 text-xs ${form.mode === m ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>{CC_MODES[m]}</button>)}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Progress value={((index + 1) / visibleSteps.length) * 100} className="h-1.5 flex-1" />
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground" aria-live="polite">
                {saveState === "saving" && <><Loader2 className="h-3 w-3 animate-spin" /> Salvando…</>}
                {saveState === "saved" && <><CheckCircle2 className="h-3 w-3 text-primary" /> Rascunho salvo</>}
                {saveState === "error" && <><AlertTriangle className="h-3 w-3 text-destructive" /> Não salvou — tente de novo</>}
                {saveState === "idle" && "Salvamento automático"}
              </span>
            </div>
          </header>

          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            <nav aria-label="Etapas do caso" className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 md:w-56 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r md:p-3">
              {visibleSteps.map((s) => (
                <button key={s.key} type="button" aria-current={step === s.key ? "step" : undefined} onClick={() => setStep(s.key)}
                  className={`flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors ${step === s.key ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}>
                  <span className="text-[11px] font-semibold opacity-70">{s.n}</span><span className="whitespace-nowrap">{s.label}</span>
                </button>
              ))}
              {!portalToken && bundle?.drive_url && <a href={bundle.drive_url} target="_blank" rel="noreferrer" className="mt-auto hidden items-center gap-2 rounded-md px-3 py-2 text-xs text-muted-foreground hover:bg-muted md:flex"><FolderOpen className="h-4 w-4" /> Pasta do caso no Drive</a>}
            </nav>
            <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
              {loading ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando…</p>
                : loadError ? <p className="text-sm text-destructive">{loadError}</p>
                : <div className="mx-auto max-w-4xl space-y-4">
                    <h3 className="text-base font-semibold">{{ autor: "Autor e coautores", identificacao: "Identificação do caso", inicial: "Como o paciente chegou", planejamento: "Planejamento do tratamento", etapas: stepOnly ? "Step by step do processo" : "Step by step clínico e laboratorial", resultado: "Como o paciente ficou", acompanhamento: "Acompanhamento clínico ao longo do tempo", conclusao: "Conclusão e autorizações", seo: "SEO, perguntas frequentes e publicação" }[step]}</h3>
                    {form.mode === "rapido" && quickMissing.length > 0 && step !== "seo" && <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">Caso rápido — ainda falta: {quickMissing.join(", ")}.</p>}
                    {body[step]()}
                  </div>}
            </main>
          </div>

          <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-3 sm:px-6">
            <Button type="button" variant="ghost" onClick={() => void close()}>Fechar</Button>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" disabled={loading || saveState === "saving"} onClick={() => { dirty.current = false; save().then(() => toast({ title: "Rascunho salvo" })).catch((e) => toast({ title: "Não foi possível salvar", description: e.message, variant: "destructive" })); }}>Salvar rascunho</Button>
              <Button type="button" variant="outline" disabled={index === 0} onClick={() => setStep(visibleSteps[index - 1].key)}>Anterior</Button>
              <Button type="button" disabled={index === visibleSteps.length - 1} onClick={() => setStep(visibleSteps[index + 1].key)}>Continuar</Button>
            </div>
          </footer>
        </DialogContent>
      </Dialog>

      {followupFor && bundle && (
        <FollowupDialog open onOpenChange={(o) => !o && setFollowupFor(null)} bundle={bundle} followup={followupFor === "new" ? null : followupFor}
          media={media} setMedia={setMedia} onSaved={(b) => { setBundle(b); onChanged?.(); }} />
      )}
    </>
  );
}

/** Título da etapa escolhido na lista padrão ou digitado; a lista aparece inteira mesmo com um título já preenchido. */
function StepTitleField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const listed = CC_WORKFLOW_SUGGESTIONS.includes(value);
  const [custom, setCustom] = useState(!!value && !listed);
  const other = custom || (!!value && !listed);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">Título da etapa</Label>
      <select id={id} className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm" value={other ? "__outra" : value}
        onChange={(e) => { const v = e.target.value; setCustom(v === "__outra"); onChange(v === "__outra" ? "" : v); }}>
        <option value="">Selecionar a etapa</option>
        {CC_WORKFLOW_SUGGESTIONS.map((w) => <option key={w} value={w}>{w}</option>)}
        <option value="__outra">Outra etapa (digitar)</option>
      </select>
      {other && <Input aria-label="Título da outra etapa" autoFocus={custom && !value} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Digite o título da etapa" />}
    </div>
  );
}

function Thumbs({ items }: { items: CcMedia[] }) {
  const shown = items.filter((m) => m.url && !/heic|heif|pdf/.test(m.mime_type));
  if (!shown.length) return null;
  return <div className="mt-2 flex flex-wrap gap-2">{shown.map((m) => <a key={m.id} href={m.url!} target="_blank" rel="noreferrer"><img src={m.url!} alt={m.alt_text ?? ""} className="h-20 w-28 rounded-md border object-cover" loading="lazy" /></a>)}</div>;
}

type CatalogItem = CcProductRef & { group?: string };
let catalogCache: Promise<CatalogItem[]> | null = null;

/** Portfólio Smart Dent em lista para marcar (agrupado pela etapa do catálogo) ou produto de terceiros digitado; o mesmo produto pode aparecer em várias etapas. */
function ProductsField({ value, onChange }: { value: CcProductRef[]; onChange: (v: CcProductRef[]) => void }) {
  const portalToken = useCcPortalToken();
  const [q, setQ] = useState("");
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    catalogCache ??= ccCall<{ products: CatalogItem[] }>({ action: "catalog_search", q: "" }, portalToken).then((r) => r.products);
    catalogCache.then((list) => alive && setCatalog(list)).catch(() => { catalogCache = null; if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [portalToken]);
  const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const term = norm(q.trim());
  const groups = useMemo(() => {
    const out = new Map<string, CatalogItem[]>();
    for (const p of catalog ?? []) {
      if (term && !norm(`${p.name} ${p.group ?? ""} ${p.category ?? ""}`).includes(term)) continue;
      const g = p.group || "Outros";
      out.set(g, [...(out.get(g) ?? []), p]);
    }
    return Array.from(out.entries());
  }, [catalog, term]);
  const has = (p: CcProductRef) => value.some((v) => (p.id ? v.id === p.id : !v.id && v.name.toLowerCase() === p.name.toLowerCase()));
  const toggle = ({ group: _g, ...p }: CatalogItem) => onChange(has(p) ? value.filter((v) => v.id !== p.id) : [...value, p]);
  const addExternal = () => { const name = q.trim(); if (name && !has({ name })) onChange([...value, { name, external: true }]); setQ(""); };
  return (
    <div className="space-y-2">
      <Label className="text-xs">Produtos e tecnologias</Label>
      {value.length > 0 && <div className="flex flex-wrap gap-1.5">{value.map((p) => (
        <span key={p.id ?? p.name} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2.5 py-1 text-xs">
          {p.name}{p.external && <span className="text-muted-foreground">(externo)</span>}
          <button type="button" aria-label={`Remover ${p.name}`} onClick={() => onChange(value.filter((v) => v !== p))}><X className="h-3 w-3" /></button>
        </span>
      ))}</div>}
      <Input aria-label="Filtrar produtos do portfólio" placeholder="Filtrar o portfólio Smart Dent ou digitar um produto de terceiros" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-64 overflow-y-auto rounded-md border bg-background p-1" role="group" aria-label="Portfólio Smart Dent">
        {!catalog && !failed && <p className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando o portfólio…</p>}
        {failed && <p className="px-2 py-3 text-xs text-destructive">Não foi possível carregar o portfólio. Feche e abra o caso para tentar de novo.</p>}
        {groups.map(([group, items]) => (
          <div key={group}>
            <p className="sticky top-0 bg-background px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{group}</p>
            {items.map((p) => (
              <label key={p.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted">
                <Checkbox checked={has(p)} onCheckedChange={() => toggle(p)} />
                {p.image_url && <img src={p.image_url} alt="" className="h-7 w-7 rounded object-cover" loading="lazy" />}
                <span className="flex-1 truncate">{p.name}</span>
                {p.category && p.category !== group && <span className="hidden text-[11px] text-muted-foreground sm:inline">{p.category}</span>}
              </label>
            ))}
          </div>
        ))}
        {catalog && !groups.length && <p className="px-2 py-3 text-xs text-muted-foreground">Nenhum produto do portfólio com esse nome.</p>}
        {q.trim().length >= 2 && <button type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={addExternal}><Plus className="h-4 w-4" /> Adicionar “{q.trim()}” como produto de terceiros</button>}
      </div>
    </div>
  );
}
