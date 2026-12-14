import { lazy, Suspense, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRightLeft, CalendarDays, CalendarPlus, ChevronDown, ChevronLeft, ChevronRight, Copy, Loader2, Mail,
  FileText, FolderOpen, History, Info, ListTodo, MessageCircle, Package, PenLine, Phone, Plus, RotateCcw, Trash2, UserRound, Video, X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { supabase } from "@/integrations/supabase/client";
import {
  ACTIVITY_LABEL, CRM_FILES_BUCKET, crmCall, PROPOSAL_STATUS_LABEL, type CrmActivity, type CrmDealDetail, type CrmMedia, type CrmEvent, type CrmFile, type CrmNote, type ProposalStatus,
} from "@/lib/crm/api";
import { CrmMediaPlayer } from "./CrmMediaPlayer";
import { formatBRL, formatDate, formatDateTime, isOverdue, phoneDigits } from "@/lib/crm/format";
import { CrmContactHeader } from "./CrmContactHeader";
import { cn } from "@/lib/utils";
import { CrmContactTab } from "./CrmContactTab";
import { CrmLeadSummary } from "./CrmLeadSummary";
import { CrmCompanyHistory } from "./CrmCompanyHistory";
import { CrmFilesTab } from "./CrmFilesTab";
import { CrmStagePath } from "./CrmStagePath";
import { MeetingReports } from "./CrmMeetingReport";
import { MeetingBriefings } from "./CrmMeetingBriefing";
import { ProposalDialog, ProposalsTab } from "./CrmProposals";
import { ActivityDialog, CloseDealDialog, ReopenDealDialog, MeetingDialog, NoteDialog, useCrmRefresh, type DealRef } from "./CrmQuickDialogs";
import "@/styles/intelligence-dark.css";
import "@/styles/crm.css";

// A ficha do Público / Lista é reaproveitada como está (mesma timeline e mesmas abas).
const LeadDetailPanel = lazy(() => import("@/components/smartops/LeadDetailPanel").then((m) => ({ default: m.LeadDetailPanel })));

const MAX_FILE_BYTES = 20 * 1024 * 1024;

function Field({ label, value, copy }: { label: string; value: React.ReactNode; copy?: string | null }) {
  const Icon = /mail/i.test(label) ? Mail : /telefone/i.test(label) ? Phone : /produto/i.test(label) ? Package : /responsável/i.test(label) ? UserRound : Info;
  return (
    <div className="border-b py-2.5 last:border-b-0">
      <p className="crm-field-label text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"><Icon className="h-3.5 w-3.5" aria-hidden="true" />{label}</p>
      <div className="mt-0.5 flex items-center justify-between gap-2 text-sm">
        <span className="min-w-0 break-words">{value || "—"}</span>
        {copy && (
          <button type="button" aria-label={`Copiar ${label}`} className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted"
            onClick={() => { navigator.clipboard.writeText(copy); toast.success("Copiado"); }}>
            <Copy className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

type FeedItem = { id: string; at: string; title: string; detail?: string | null; by?: string | null; tag: string; media?: CrmMedia };

const mediaDuration = (s: number | null) => (s ? ` · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");

function buildFeed(events: CrmEvent[], notes: CrmNote[], media: CrmMedia[] = []): FeedItem[] {
  const fromMedia = media.map<FeedItem>((m) => {
    const sent = m.direction === "outbound";
    const audio = m.media_type === "audio";
    return {
      id: `m-${m.id}`, at: m.message_at, media: m, tag: "WhatsApp", by: sent ? m.sender_name || m.instance_name : null,
      title: `${audio ? (sent ? "Áudio enviado" : "Áudio recebido") : (sent ? "Imagem enviada" : "Imagem recebida")} pelo WhatsApp${audio ? mediaDuration(m.duration_seconds) : ""}`,
      detail: audio ? (m.transcript ? `Transcrição: ${m.transcript}` : "Transcrição indisponível para este áudio.") : null,
    };
  });
  const fromEvents = events.filter((e) => e.event_type !== "crm_note_added").map<FeedItem>((e) => {
    const d = e.event_data ?? {};
    const kind = ACTIVITY_LABEL[d.kind as keyof typeof ACTIVITY_LABEL] ?? "Atividade";
    const map: Record<string, { title: string; detail?: string | null }> = {
      crm_stage_moved: { title: `Etapa alterada: ${d.from ?? "—"} → ${d.to ?? "—"}` },
      crm_pipeline_moved: { title: `Funil alterado: ${d.from_pipeline ?? "—"} → ${d.to_pipeline ?? "—"}`, detail: `Etapa: ${d.from ?? "—"} → ${d.to ?? "—"}` },
      crm_activity_created: { title: d.done ? `${kind} registrada` : `${kind} agendada`, detail: d.title },
      crm_activity_done: { title: `${kind} concluída`, detail: d.title },
      crm_meeting_scheduled: { title: "Reunião agendada", detail: [d.title, d.start_at ? formatDateTime(d.start_at) : null].filter(Boolean).join(" · ") },
      reuniao_agendada: { title: "Reunião agendada", detail: [d.title, (d.scheduled_start ?? d.start_at) ? formatDateTime(d.scheduled_start ?? d.start_at) : null].filter(Boolean).join(" · ") },
      reuniao_briefing: { title: "Briefing pré-reunião — em Agendamentos", detail: d.briefing?.resumo_executivo ?? (d.status === "generating" ? "Sendo preparado…" : null) },
      reuniao_analisada: { title: "Reunião analisada — relatório em Agendamentos", detail: d.analysis?.resumo ?? null },
      crm_deal_closed_manual: { title: d.outcome === "won" ? "Negócio marcado como ganho" : "Negócio marcado como perdido", detail: [d.reason, d.comment].filter(Boolean).join(" · ") },
      crm_deal_reopened: { title: "Negócio reaberto", detail: [d.reason, d.omie_order_deleted ? `Pedido ${d.omie_order_number} excluído da Omie` : null].filter(Boolean).join(" · ") },
      crm_omie_order_deleted: { title: `Pedido ${d.omie_order_number ?? ""} excluído da Omie`, detail: d.reason },
      crm_owner_changed: { title: `Responsável alterado: ${d.from ?? "—"} → ${d.to ?? "—"}` },
      crm_whatsapp_call_requested: { title: d.permission_request ? "Autorização de ligação solicitada pelo WhatsApp" : "Ligação solicitada pelo WhatsApp", detail: d.seller_name },
      crm_proposal_created: { title: `Proposta ${d.number ?? ""} criada`, detail: d.total != null ? formatBRL(d.total) : null },
      crm_proposal: { title: `Proposta ${d.number ?? ""} — itens`, detail: Array.isArray(d.items) ? d.items.map((i: any) => `${i.qtd ?? i.quantity ?? 1} × ${i.nome ?? i.name}`).join(" · ").slice(0, 300) : null },
      crm_proposal_opened: { title: `Cliente abriu a proposta ${d.number ?? ""}` },
      crm_proposal_accepted: { title: `Cliente aceitou a proposta ${d.number ?? ""}`, detail: d.accepted_name ?? null },
      crm_proposal_change_requested: { title: `Cliente pediu alteração na proposta ${d.number ?? ""}`, detail: d.note ?? null },
      crm_proposal_refused: { title: `Cliente recusou a proposta ${d.number ?? ""}`, detail: d.note ?? null },
      crm_proposal_status: { title: `Proposta ${d.number ?? ""}: ${PROPOSAL_STATUS_LABEL[d.status as ProposalStatus] ?? d.status}` },
      crm_contact_updated: { title: "Dados do contato atualizados" },
      crm_contract_entity_set: { title: `Contrato com dados de ${d.entity === "pj" ? "pessoa jurídica" : "pessoa física"}` },
    };
    const m = map[e.event_type] ?? { title: e.event_type };
    return { id: e.id, at: e.event_timestamp, title: m.title, detail: m.detail, by: d.by ?? null, tag: e.event_type.startsWith("reuniao_") ? "Reunião" : "Manual" };
  });
  const fromNotes = notes.map<FeedItem>((n) => n.audio
    ? { id: `n-${n.id}`, at: n.created_at, title: `Nota por voz${mediaDuration(n.audio.duration_seconds)}`, detail: `Transcrição: ${n.body}`, by: n.created_by_name, tag: "Nota", media: n.audio }
    : { id: `n-${n.id}`, at: n.created_at, title: "Nota adicionada", detail: n.body, by: n.created_by_name, tag: "Nota" });
  return [...fromEvents, ...fromNotes, ...fromMedia].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
}

export function CrmDealDialog({ dealId, position, total, onPrev, onNext, onClose, onConversation }: {
  dealId: string | null; position?: number; total?: number; onPrev?: () => void; onNext?: () => void;
  onClose: () => void; onConversation: (deal: DealRef) => void;
}) {
  const refresh = useCrmRefresh();
  const [tab, setTab] = useState("historico");
  const [showLead, setShowLead] = useState(true);
  const [activityFor, setActivityFor] = useState<{ deal: DealRef; done: boolean } | null>(null);
  const [noteFor, setNoteFor] = useState<DealRef | null>(null);
  const [meetingFor, setMeetingFor] = useState<DealRef | null>(null);
  const [proposing, setProposing] = useState(false);
  const [closing, setClosing] = useState<{ deal: DealRef; outcome: "won" | "lost" } | null>(null);
  const [reopening, setReopening] = useState<DealRef | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const q = useQuery({
    queryKey: ["crm-deal", dealId], enabled: !!dealId,
    queryFn: () => { if (!dealId) throw new Error("Negócio não selecionado."); return crmCall<CrmDealDetail>("deal", { deal_id: dealId }); },
    refetchInterval: (query) => query.state.data?.events.some((e) => e.event_type === "reuniao_briefing" && e.event_data?.status === "generating") ? 10_000 : false,
  });
  const d = q.data;
  const nome = d?.lead?.nome || d?.person?.nome || d?.deal.deal_title || "Negócio";
  const ref: DealRef | null = d ? { id: d.deal.id, nome } : null;
  const phone = phoneDigits(d?.lead?.telefone_normalized ?? d?.person?.telefone_normalized);
  const email = d?.lead?.email ?? d?.person?.email ?? null;
  const stage = d?.stages.find((s) => s.id === d.deal.crm_stage_id);
  const isOpen = d?.deal.status === "aberta";

  const move = useMutation({
    mutationFn: (stageId: string) => crmCall("move_stage", { deal_id: dealId!, stage_id: stageId }),
    onSuccess: (r: any) => { if (r?.piperun_synced === false) toast.warning("Etapa alterada. Salvo no CRM; o PipeRun ainda não recebeu."); else toast.success("Etapa alterada"); refresh(dealId!); },
    onError: (e: Error) => toast.error(e.message),
  });
  const movePipeline = useMutation({
    mutationFn: (v: { pipeline_id: string; stage_id: string }) => crmCall("move_pipeline", { deal_id: dealId!, ...v }),
    onSuccess: (r: any) => { if (r?.piperun_synced === false) toast.warning("Funil alterado. Salvo no CRM; o PipeRun ainda não recebeu."); else toast.success("Negócio movido de funil"); refresh(dealId!); },
    onError: (e: Error) => toast.error(e.message),
  });
  const setOwner = useMutation({
    mutationFn: (teamMemberId: string) => crmCall("set_owner", { deal_id: dealId!, team_member_id: teamMemberId }),
    onSuccess: (r: any) => { if (r?.piperun_synced === false) toast.warning("Responsável alterado. Salvo no CRM; o PipeRun ainda não recebeu."); else toast.success("Responsável alterado"); refresh(dealId!); },
    onError: (e: Error) => toast.error(e.message),
  });
  const sellers = useQuery({
    queryKey: ["crm-owner-options"], enabled: !!d?.can_edit_owner, staleTime: 5 * 60_000,
    queryFn: async () => (await crmCall<{ sellers: Array<{ id: string; nome: string }> }>("board", { limit: 1 })).sellers,
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; done: boolean }) => crmCall("toggle_activity", { activity_id: v.id, done: v.done }),
    onSuccess: () => refresh(dealId!),
    // Atividade que já não existe (excluída em outra aba ou por clique repetido): a lista é recarregada.
    onError: (e: Error) => { if ((e as { status?: number }).status === 404) { refresh(dealId!); toast.info("Esta atividade já tinha sido excluída. A lista foi atualizada."); } else toast.error(e.message); },
  });
  const removeActivity = useMutation({
    mutationFn: (id: string) => crmCall("delete_activity", { activity_id: id }),
    onSuccess: () => refresh(dealId!), onError: (e: Error) => toast.error(e.message),
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > MAX_FILE_BYTES) throw new Error("O arquivo passa de 20 MB.");
      const r = await crmCall<{ file: CrmFile; upload: { path: string; token: string } }>("file_upload", {
        deal_id: dealId!, file_name: file.name, mime_type: file.type || null, size_bytes: file.size,
      });
      const { error } = await supabase.storage.from(CRM_FILES_BUCKET).uploadToSignedUrl(r.upload.path, r.upload.token, file);
      if (error) { await crmCall("file_delete", { file_id: r.file.id }).catch(() => null); throw new Error("O envio do arquivo falhou."); }
    },
    onSuccess: () => { toast.success("Arquivo anexado"); refresh(dealId!); },
    onError: (e: Error) => toast.error(e.message),
  });
  const openFile = useMutation({
    mutationFn: (id: string) => crmCall<{ url: string }>("file_url", { file_id: id }),
    onSuccess: (r) => { window.open(r.url, "_blank", "noopener"); }, onError: (e: Error) => toast.error(e.message),
  });
  const removeFile = useMutation({
    mutationFn: (id: string) => crmCall("file_delete", { file_id: id }),
    onSuccess: () => refresh(dealId!), onError: (e: Error) => toast.error(e.message),
  });

  const feed = d ? buildFeed(d.events, d.notes, d.media) : [];
  const tasks = (d?.activities ?? []).filter((a) => a.kind !== "reuniao");
  const meetings = (d?.activities ?? []).filter((a) => a.kind === "reuniao");

  const activityRow = (a: CrmActivity) => (
    <li key={a.id} className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2.5">
      <Checkbox checked={!!a.done_at} aria-label={`Concluir ${a.title}`} disabled={toggle.isPending || !!a.cancelled_at}
        onCheckedChange={(v) => toggle.mutate({ id: a.id, done: v === true })} />
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm", (a.done_at || a.cancelled_at) && "text-muted-foreground line-through")}>{a.title}</p>
        <p className={cn("text-xs", !a.done_at && !a.cancelled_at && isOverdue(a.due_at) ? "text-destructive" : "text-muted-foreground")}>
          {a.cancelled_at ? `Cancelada na agenda em ${formatDateTime(a.cancelled_at)}` : a.done_at ? `Concluída em ${formatDateTime(a.done_at)}` : a.due_at ? `${isOverdue(a.due_at) ? "Atrasada · " : ""}${formatDateTime(a.due_at)}` : "Sem data"}
          {a.assigned_name ? ` · ${a.assigned_name}` : ""}
        </p>
      </div>
      {a.meeting_url && (
        <a href={a.meeting_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-muted">
          <Video className="h-3.5 w-3.5" /> Google Meet
        </a>
      )}
      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">{ACTIVITY_LABEL[a.kind]}</span>
      <button type="button" aria-label={`Excluir ${a.title}`} className="rounded p-1 text-destructive hover:bg-destructive/10" disabled={removeActivity.isPending} onClick={() => removeActivity.mutate(a.id)}>
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </li>
  );

  return (
    <>
      <Dialog open={!!dealId} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="crm-premium crm-deal-shell flex h-[92vh] max-w-[1240px] gap-0 overflow-hidden p-0 [&>button.absolute]:hidden">
          <DialogTitle className="sr-only">{nome}</DialogTitle>
          <DialogDescription className="sr-only">Detalhes do negócio</DialogDescription>
          {q.isLoading && <div className="flex flex-1 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
          {q.isError && (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <p className="text-sm text-destructive">{(q.error as Error).message}</p>
              <Button variant="outline" onClick={onClose}>Fechar</Button>
            </div>
          )}
          {d && ref && (
            <>
              {/* Lateral */}
              <aside className="crm-deal-sidebar flex w-[310px] shrink-0 flex-col overflow-y-auto border-r bg-gradient-to-b from-primary/10 via-background to-background p-5">
                <div className="flex flex-col items-center text-center">
                  <CrmContactHeader contact={{ ...d.lead, nome, email, telefone: d.lead?.telefone_normalized || d.lead?.telefone_raw || d.person?.telefone_normalized, origem_lead: d.deal.origin_name || d.deal.piperun_origin_name || d.lead?.origem_primeiro_contato || d.lead?.origem_campanha || d.lead?.form_name || d.lead?.source }} />
                  <div className="mt-2 flex items-center gap-2">
                    {isOpen ? (
                      <Select value={d.deal.crm_stage_id ?? undefined} onValueChange={(v) => move.mutate(v)} disabled={move.isPending}>
                        <SelectTrigger aria-label="Etapa do negócio" className="h-7 w-auto gap-1 border-primary/30 bg-primary/5 px-2 text-xs font-medium text-primary">
                          <SelectValue placeholder={d.deal.stage_name ?? "Sem etapa"} />
                        </SelectTrigger>
                        <SelectContent>{d.stages.map((s) => <SelectItem key={s.id} value={s.id}>{s.display_name}</SelectItem>)}</SelectContent>
                      </Select>
                    ) : (
                      <span className={cn("rounded-md px-2 py-1 text-xs font-semibold", d.deal.status === "ganha" ? "bg-success/10 text-success" : "bg-destructive/10 text-destructive")}>
                        {d.deal.status === "ganha" ? "Ganho" : "Perdido"}
                      </span>
                    )}
                  </div>
                  {isOpen && (
                    <button type="button" className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline" onClick={() => setTab("negocio")}>
                      <ArrowRightLeft className="h-3 w-3" /> Mover para outro funil
                    </button>
                  )}
                </div>

                <div className="mt-5 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" className="px-2 text-xs" onClick={() => setActivityFor({ deal: ref, done: true })}><Plus className="h-4 w-4" /> Add atividade</Button>
                    <Button onClick={() => onConversation(ref)}><MessageCircle className="h-4 w-4" /> Conversa</Button>
                  </div>
                  {email ? (
                    <Button asChild variant="outline" className="w-full justify-start"><a href={`mailto:${email}`}><Mail className="h-4 w-4" /> Enviar e-mail</a></Button>
                  ) : (
                    <Button variant="outline" className="w-full justify-start" disabled><Mail className="h-4 w-4" /> Enviar e-mail</Button>
                  )}
                  <Button variant="outline" className="w-full justify-start" onClick={() => setMeetingFor(ref)}><CalendarDays className="h-4 w-4" /> Agendar reunião</Button>
                  {isOpen && (
                    <Button variant="outline" className="w-full justify-start" onClick={() => setProposing(true)}><FileText className="h-4 w-4" /> Gerar proposta</Button>
                  )}
                  {isOpen && (
                    <div className="grid grid-cols-2 gap-2">
                      <Button variant="outline" className="border-success/30 bg-success/5 text-success hover:bg-success/10 hover:text-success"
                        onClick={() => setClosing({ deal: ref, outcome: "won" })}>Ganho</Button>
                      <Button variant="outline" className="border-destructive/40 bg-destructive/5 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setClosing({ deal: ref, outcome: "lost" })}>Perdido</Button>
                    </div>
                  )}
                  {d.can_reopen && d.deal.status === "ganha" && (
                    <Button variant="outline" className="w-full justify-start" onClick={() => setReopening(ref)}><RotateCcw className="h-4 w-4" /> Reabrir</Button>
                  )}
                </div>

                <div className="mt-5 border-t pt-4">
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Responsável</p>
                  {d.can_edit_owner && isOpen ? (
                    <Select onValueChange={(v) => setOwner.mutate(v)} disabled={setOwner.isPending}>
                      <SelectTrigger aria-label="Responsável"><SelectValue placeholder={d.deal.owner_name ?? "Não atribuído"} /></SelectTrigger>
                      <SelectContent>{(sellers.data ?? []).map((s) => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : (
                    <p className="text-sm">{d.deal.owner_name ?? "Não atribuído"}</p>
                  )}
                </div>

                <div className="mt-4 border-t pt-3">
                  <p className="text-sm font-semibold">Resumo do lead</p>
                  <Field label="E-mail" value={email} copy={email} />
                  <Field label="Telefone" value={phone} copy={phone} />
                  <Field label="Origem" value={d.deal.origin_name ?? d.deal.piperun_origin_name ?? d.lead?.origem_campanha} />
                  <Field label="Produto de interesse" value={d.lead?.produto_interesse ?? d.lead?.produto_interesse_auto ?? d.deal.product} />
                </div>
              </aside>

              {/* Conteúdo */}
              <Tabs value={tab} onValueChange={setTab} className="flex min-w-0 flex-1 flex-col">
                <div className="crm-deal-tabs flex items-center justify-between gap-2 border-b px-4">
                  <TabsList className="h-12 flex-1 justify-start gap-0.5 overflow-x-auto bg-transparent p-0">
                    {[
                      { value: "historico", label: "Histórico", Icon: History }, { value: "atividades", label: "Atividades", Icon: ListTodo },
                      { value: "agendamentos", label: "Agendamentos", Icon: CalendarDays }, { value: "propostas", label: `Propostas${d.proposals.length ? ` (${d.proposals.length})` : ""}`, Icon: FileText },
                      { value: "arquivos", label: "Arquivos", Icon: FolderOpen }, { value: "contato", label: "Informações do Contato", Icon: UserRound }, { value: "negocio", label: "Informações do Negócio", Icon: Info },
                    ].map(({ value, label, Icon }) => (
                      <TabsTrigger key={value} value={value} className="whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground data-[state=active]:shadow-none"><Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{label}</TabsTrigger>
                    ))}
                  </TabsList>
                  <div className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
                    {total != null && position != null && (
                      <>
                        <button type="button" aria-label="Negócio anterior" disabled={!onPrev} onClick={onPrev} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ChevronLeft className="h-4 w-4" /></button>
                        <span>{position} de {total}</span>
                        <button type="button" aria-label="Próximo negócio" disabled={!onNext} onClick={onNext} className="rounded p-1 hover:bg-muted disabled:opacity-30"><ChevronRight className="h-4 w-4" /></button>
                      </>
                    )}
                    <button type="button" aria-label="Fechar" onClick={onClose} className="ml-1 rounded p-1.5 hover:bg-muted"><X className="h-4 w-4" /></button>
                  </div>
                </div>

                <div className="crm-deal-content flex-1 overflow-y-auto p-5">
                  <TabsContent value="historico" className="mt-0 space-y-6">
                    <CrmLeadSummary dealId={dealId!} />
                    <CrmCompanyHistory dealId={dealId!} />
                    <section>
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-sm font-semibold">Acontecendo neste negócio</h3>
                        <Button size="sm" variant="outline" onClick={() => setNoteFor(ref)}><PenLine className="h-4 w-4" /> Adicionar nota</Button>
                      </div>
                      {feed.length === 0 ? (
                        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Nenhuma nota, atividade ou mudança de etapa registrada por aqui ainda.</p>
                      ) : (
                        <ol className="space-y-4 border-l pl-5">
                          {feed.map((f) => (
                            <li key={f.id} className="relative">
                              <span className="absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary" />
                              <p className="text-sm font-medium">{f.title}</p>
                              {f.detail && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{f.detail}</p>}
                              {f.media && <CrmMediaPlayer dealId={dealId!} media={f.media} />}
                              <p className="mt-1 text-xs text-muted-foreground">
                                <span className="mr-1.5 rounded border px-1.5 py-0.5 text-[10px] font-medium">{f.tag}</span>
                                {[f.by, formatDateTime(f.at)].filter(Boolean).join(" • ")}
                              </p>
                            </li>
                          ))}
                        </ol>
                      )}
                    </section>
                    <section>
                      <button type="button" className="mb-3 flex w-full items-center justify-between text-left" aria-expanded={showLead} onClick={() => setShowLead((v) => !v)}>
                        <h3 className="text-sm font-semibold">Linha do tempo e ficha completa do lead</h3>
                        <ChevronDown className={cn("h-4 w-4 transition-transform", showLead && "rotate-180")} />
                      </button>
                      {showLead && (d.deal.lead_id ? (
                        <div className="intel-dark crm-lead-embed">
                          <Suspense fallback={<div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div>}>
                            <LeadDetailPanel key={d.deal.lead_id} lead={{ id: d.deal.lead_id, nome }} refreshKey={q.dataUpdatedAt} onClose={() => setShowLead(false)} />
                          </Suspense>
                        </div>
                      ) : (
                        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Este negócio não está ligado a um lead.</p>
                      ))}
                    </section>
                  </TabsContent>

                  <TabsContent value="atividades" className="mt-0">
                    <div className="mb-3 flex items-center justify-between">
                      <div>
                        <h3 className="text-sm font-semibold">Atividades</h3>
                        <p className="text-xs text-muted-foreground">Lista de tarefas do negócio — marque ao concluir.</p>
                      </div>
                      <Button variant="outline" onClick={() => setActivityFor({ deal: ref, done: false })}><Plus className="h-4 w-4" /> Atividade</Button>
                    </div>
                    {tasks.length === 0
                      ? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Nenhuma atividade neste negócio.</p>
                      : <ul className="space-y-2">{tasks.map(activityRow)}</ul>}
                  </TabsContent>

                  <TabsContent value="agendamentos" className="mt-0">
                    {meetings.length === 0 ? (
                      <div className="flex flex-col items-center gap-2 py-16 text-center">
                        <div className="rounded-xl bg-muted p-3"><CalendarDays className="h-5 w-5 text-muted-foreground" /></div>
                        <p className="font-medium">Nenhuma reunião agendada</p>
                        <p className="max-w-xs text-sm text-muted-foreground">As reuniões agendadas para este negócio aparecem aqui.</p>
                        <Button variant="outline" className="mt-2" onClick={() => setMeetingFor(ref)}>Agendar reunião</Button>
                      </div>
                    ) : (
                      <>
                        <div className="mb-3 flex justify-end"><Button variant="outline" onClick={() => setMeetingFor(ref)}><CalendarPlus className="h-4 w-4" /> Agendar reunião</Button></div>
                        <ul className="space-y-2">{meetings.map(activityRow)}</ul>
                      </>
                    )}
                    <MeetingBriefings events={d.events} leadName={d.lead?.nome} />
                    <MeetingReports dealId={d.deal.id} events={d.events} />
                  </TabsContent>

                  <TabsContent value="arquivos" className="mt-0">
                    <input ref={fileInput} type="file" className="hidden" aria-label="Arquivo do negócio"
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
                    <CrmFilesTab d={d} uploading={upload.isPending} onAttach={() => fileInput.current?.click()}
                      onOpenFile={(id) => openFile.mutate(id)} onRemoveFile={(id) => removeFile.mutate(id)} />
                  </TabsContent>

                  <TabsContent value="propostas" className="mt-0">
                    <ProposalsTab d={d} onNew={() => setProposing(true)} />
                  </TabsContent>

                  <TabsContent value="contato" className="mt-0">
                    <CrmContactTab key={`${d.deal.id}:${d.lead?.updated_at ?? ""}`} d={d} />
                  </TabsContent>

                  <TabsContent value="negocio" className="mt-0 space-y-6">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="crm-info-surface rounded-xl border p-4"><p className="flex items-center gap-1.5 text-xs font-medium text-primary"><Info className="h-4 w-4" />Número</p><p className="mt-2 text-xl font-semibold">#{d.deal.piperun_deal_id ?? "—"}</p></div>
                      <div className="crm-info-surface rounded-xl border p-4"><p className="flex items-center gap-1.5 text-xs font-medium text-success"><Package className="h-4 w-4" />Valor total</p><p className="mt-2 text-xl font-semibold">{formatBRL(d.deal.value)}</p></div>
                      <div className="crm-info-surface rounded-xl border p-4"><p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><CalendarDays className="h-4 w-4" />Data de criação</p><p className="mt-2 text-xl font-semibold">{formatDate(d.deal.piperun_created_at ?? d.deal.created_at)}</p></div>
                    </div>
                    <CrmStagePath key={`${d.deal.id}:${d.pipeline?.id ?? ""}`} d={d} isOpen={isOpen} pending={move.isPending || movePipeline.isPending}
                      onMoveStage={(id) => move.mutate(id)} onMovePipeline={(pipeline_id, stage_id) => movePipeline.mutate({ pipeline_id, stage_id })} />
                    <div className="crm-info-surface rounded-xl border p-4">
                      <div className="grid gap-x-8 sm:grid-cols-2">
                        <div>
                          <Field label="Origem do negócio" value={d.deal.origin_name ?? d.deal.piperun_origin_name} />
                          <Field label="Produto" value={d.deal.product} />
                        </div>
                        <div>
                          <Field label="Responsável" value={d.deal.owner_name} />
                          {!isOpen && <Field label={d.deal.status === "ganha" ? "Ganho em" : "Perdido em"} value={[formatDate(d.deal.closed_at), d.deal.loss_reason].filter(Boolean).join(" · ")} />}
                        </div>
                      </div>
                    </div>
                  </TabsContent>
                </div>
              </Tabs>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ActivityDialog deal={activityFor?.deal ?? null} defaultDone={activityFor?.done ?? false} onClose={() => setActivityFor(null)} />
      <NoteDialog deal={noteFor} onClose={() => setNoteFor(null)} />
      <MeetingDialog deal={meetingFor} onClose={() => setMeetingFor(null)} />
      {d && <ProposalDialog key={d.deal.id} d={d} open={proposing} onClose={() => setProposing(false)} />}
      <ReopenDealDialog deal={reopening} onClose={() => setReopening(null)} />
      <CloseDealDialog deal={closing?.deal ?? null} outcome={closing?.outcome ?? "won"} onClose={() => setClosing(null)} />
    </>
  );
}
