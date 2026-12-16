import { CrmInsertionButton } from "@/components/agenda/CrmInsertionButton";
import { KolCandidateButton } from "@/components/agenda/KolCandidateButton";
import { CurrentPriceTableButton } from "@/components/agenda/CurrentPriceTableButton";
import { CreativesButton } from "@/components/agenda/CreativesButton";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DndContext, DragOverlay, PointerSensor, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { ArrowUpDown, CalendarRange, Kanban, Loader2, Plus, RefreshCw, Search, SlidersHorizontal, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { crmCall, type CrmBoardResponse, type CrmCard, type CrmStage } from "@/lib/crm/api";
import { formatBRL } from "@/lib/crm/format";
import { cn } from "@/lib/utils";
import { CrmConversationPanel } from "./CrmConversationPanel";
import { CrmDealCard, CrmDealCardView, type CardActions } from "./CrmDealCard";
import { CrmDealDialog } from "./CrmDealDialog";
import { ActivityDialog, NoteDialog, type DealRef } from "./CrmQuickDialogs";
import { CrmWaSendDialog } from "./CrmWaSendDialog";
import { CrmStageSettings } from "./CrmStageSettings";
import { CrmBoardFilters, EMPTY_FILTERS, type ContactFilters } from "./CrmBoardFilters";
import { CrmClientLegend } from "./CrmClientLegend";

const PAGE = 40;
const SORTS: Record<string, string> = { recent: "Mais recentes", oldest: "Mais antigas", created: "Criados por último", value: "Maior valor" };
const PERIODS: Record<string, string> = { all: "Todos", "30": "Últimos 30 dias", "90": "Últimos 90 dias", "365": "Último ano" };

function Column({ stage, cards, count, value, canLoadMore, onLoadMore, actions, dropDisabled }: {
  stage: CrmStage; cards: CrmCard[]; count: number; value: number; canLoadMore: boolean; onLoadMore: () => void; actions: CardActions; dropDisabled: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id, disabled: dropDisabled });
  return (
    <section aria-label={`Etapa ${stage.display_name}`} className="crm-column flex w-[310px] shrink-0 flex-col">
      <header className="crm-column-heading rounded-xl border bg-card px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: stage.color ?? "hsl(var(--primary))" }} />
          <h3 className="truncate text-sm font-semibold">{stage.display_name}</h3>
          <span className="ml-auto rounded-full border bg-muted px-2 text-xs text-muted-foreground" aria-label={`${count} negócios`}>{count}</span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{formatBRL(value)}</p>
      </header>
      <div ref={setNodeRef} className={cn("mt-2 flex min-h-[140px] flex-1 flex-col gap-3 rounded-xl p-1 transition-colors", isOver && "bg-primary/5 ring-2 ring-primary/30")}>
        {cards.map((c) => <CrmDealCard key={c.id} card={c} stage={stage} actions={actions} />)}
        {cards.length === 0 && (
          <div className="flex h-20 items-center justify-center rounded-xl border border-dashed text-xs text-muted-foreground">Arraste negócios para cá</div>
        )}
        {canLoadMore && <Button variant="ghost" size="sm" className="text-xs" onClick={onLoadMore}>Ver mais ({count - cards.length} restantes)</Button>}
      </div>
    </section>
  );
}

export function CrmBoard() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string | null) =>
    setParams((prev) => { const n = new URLSearchParams(prev); if (value) n.set(key, value); else n.delete(key); return n; }, { replace: true });

  const search = params.get("crm_q") ?? "";
  const sort = params.get("crm_sort") ?? "recent";
  const period = params.get("crm_period") ?? "all";
  const status = params.get("crm_status") ?? "open";
  const filters = Object.fromEntries(Object.keys(EMPTY_FILTERS).map((key) => [key, params.get(`crm_${key}`) ?? ""])) as ContactFilters;
  const applyFilters = (next: ContactFilters) => setParams((prev) => {
    const p = new URLSearchParams(prev);
    for (const [key, value] of Object.entries(next)) { if (value.trim()) p.set(`crm_${key}`, value.trim()); else p.delete(`crm_${key}`); }
    return p;
  }, { replace: true });
  const owner = params.get("crm_owner");
  const pipelineId = Number(params.get("crm_pipeline") ?? 18784);
  const isCs = pipelineId === 83896; // CS Onboarding: filtros e sinais de treinamento/NPS
  const openDealId = params.get("crm_deal");

  const [searchInput, setSearchInput] = useState(search);
  useEffect(() => { setSearchInput(search); }, [search]);
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => { setLimit(PAGE); }, [search, sort, period, owner, pipelineId, status, ...Object.values(filters)]);

  const [dragging, setDragging] = useState<CrmCard | null>(null);
  const [conversation, setConversation] = useState<DealRef | null>(null);
  const [activityFor, setActivityFor] = useState<{ deal: DealRef; done: boolean } | null>(null);
  const [noteFor, setNoteFor] = useState<DealRef | null>(null);
  const [officialFor, setOfficialFor] = useState<DealRef | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const queryKey = ["crm-board", pipelineId, owner, search, sort, period, limit, status, ...Object.values(filters)];
  const q = useQuery({
    queryKey, placeholderData: keepPreviousData, refetchInterval: 120_000,
    // O servidor já repete uma vez uma leitura cancelada por tempo limite; evita multiplicar a carga.
    retry: 1,
    queryFn: () => crmCall<CrmBoardResponse>("board", {
      pipeline_id: pipelineId, owner: owner ?? undefined, search: search || null, sort, limit, period_days: period === "all" ? null : Number(period),
      status, origin: filters.origin || null, product: filters.product || null, area: filters.area || null, specialty: filters.specialty || null,
      ...(isCs ? { scanner: filters.scanner || null, printer: filters.printer || null, training: filters.training || null, nps: filters.nps || null } : {}),
    }),
  });
  const data = q.data;

  const move = useMutation({
    mutationFn: (v: { card: CrmCard; stage: CrmStage }) => crmCall("move_stage", { deal_id: v.card.id, stage_id: v.stage.id }),
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: ["crm-board"] });
      const prev = qc.getQueryData<CrmBoardResponse>(queryKey);
      if (prev) {
        const val = Number(v.card.value ?? 0);
        const bump = (id: string | null, n: number) => {
          const row = stages.find((s) => s.stage_id === id);
          if (row) { row.count += n; row.value += n * val; } else if (n > 0) stages.push({ stage_id: id, count: 1, value: val });
        };
        const stages = prev.board.stages.map((s) => ({ ...s }));
        bump(v.card.stage_id, -1); bump(v.stage.id, 1);
        qc.setQueryData<CrmBoardResponse>(queryKey, {
          ...prev, board: { ...prev.board, stages, cards: prev.board.cards.map((c) => (c.id === v.card.id ? { ...c, stage_id: v.stage.id } : c)) },
        });
      }
      return { prev };
    },
    onError: (e: Error, _v, ctx) => { if (ctx?.prev) qc.setQueryData(queryKey, ctx.prev); toast.error(e.message); },
    onSuccess: (r: any, v) => r?.piperun_synced === false ? toast.warning(`Movido para ${v.stage.display_name}. Salvo no CRM; o PipeRun ainda não recebeu.`) : toast.success(`Movido para ${v.stage.display_name}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ["crm-board"] }),
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const cardsByStage = useMemo(() => {
    const map = new Map<string | null, CrmCard[]>();
    for (const c of data?.board.cards ?? []) { const k = c.stage_id; map.set(k, [...(map.get(k) ?? []), c]); }
    return map;
  }, [data]);
  const totals = useMemo(() => new Map((data?.board.stages ?? []).map((s) => [s.stage_id, s])), [data]);
  const visibleIds = useMemo(() => (data ? data.stages.flatMap((s) => (cardsByStage.get(s.id) ?? []).map((c) => c.id)) : []), [data, cardsByStage]);
  const openIndex = openDealId ? visibleIds.indexOf(openDealId) : -1;

  const refOf = (c: CrmCard): DealRef => ({ id: c.id, nome: c.nome });
  const actions: CardActions = {
    onOpen: (c) => setParam("crm_deal", c.id),
    onCall: (c) => setActivityFor({ deal: refOf(c), done: true }),
    onConversation: (c) => setConversation(refOf(c)),
    onOfficial: (c) => setOfficialFor(refOf(c)),
    onActivity: (c) => setActivityFor({ deal: refOf(c), done: false }),
    onNote: (c) => setNoteFor(refOf(c)),
  };

  const onDragStart = (e: DragStartEvent) => setDragging((e.active.data.current as any)?.card ?? null);
  const onDragEnd = (e: DragEndEvent) => {
    const card = (e.active.data.current as any)?.card as CrmCard | undefined;
    setDragging(null);
    const stage = data?.stages.find((s) => s.id === e.over?.id);
    if (card && stage && stage.id !== card.stage_id) move.mutate({ card, stage });
  };

  if (q.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !data) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir o funil</p>
        <p className="mt-1 text-sm text-muted-foreground">{(q.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => q.refetch()}>Tentar novamente</Button>
      </div>
    );
  }

  const ownerLabel = data.me.is_admin
    ? data.owner === "all" ? "todos os vendedores" : data.sellers.find((s) => s.id === data.owner)?.nome ?? "vendedor"
    : data.me.name;
  const unknown = totals.get(null);

  return (
    <div className="space-y-4">
      <div className="crm-board-heading flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">{data.pipeline.display_name}</h1>
          <p className="text-sm text-muted-foreground">Negócios {({ open: "em aberto", won: "ganhos", lost: "perdidos", deleted: "excluídos" } as Record<string, string>)[status]} de {ownerLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form className="relative" onSubmit={(e) => { e.preventDefault(); setParam("crm_q", searchInput.trim() || null); }}>
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Buscar negócio" className="w-64 pl-8" placeholder="Nome, telefone ou e-mail…" value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)} onBlur={() => { if (searchInput.trim() !== search) setParam("crm_q", searchInput.trim() || null); }} />
          </form>
          <Button variant="outline" size="icon" aria-label="Atualizar" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw className={cn("h-4 w-4", q.isFetching && "animate-spin")} />
          </Button>
          {data.me.is_admin && <Button variant="outline" onClick={() => setSettingsOpen(true)}><SlidersHorizontal className="h-4 w-4" /> Configurar</Button>}
          <Button asChild><Link to="/agenda"><Plus className="h-4 w-4" /> Novo negócio</Link></Button>
        </div>
      </div>

      {/* Mesmos atalhos da Agenda (equipe): cada botão abre a própria janela, sem sair do CRM. */}
      <div role="group" aria-label="Atalhos da Agenda" className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <CrmInsertionButton />
        <KolCandidateButton />
        <CurrentPriceTableButton />
        <CreativesButton />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={(v) => setParam("crm_status", v === "open" ? null : v)}>
          <SelectTrigger aria-label="Situação do negócio" className="h-9 w-[170px]"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="open">Em aberto</SelectItem><SelectItem value="won">Ganhos</SelectItem><SelectItem value="lost">Perdidos</SelectItem><SelectItem value="deleted">Excluídos</SelectItem></SelectContent>
        </Select>
        <Select value={String(data.pipeline.piperun_pipeline_id)} onValueChange={(v) => {
          setParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set("crm_pipeline", v);
            next.delete("crm_deal");
            for (const key of ["scanner", "printer", "training", "nps"]) next.delete(`crm_${key}`);
            return next;
          }, { replace: true });
          setConversation(null);
          setActivityFor(null);
          setNoteFor(null);
          setSettingsOpen(false);
        }} disabled={q.isFetching}>
          <SelectTrigger aria-label="Selecionar funil" className="h-9 w-full gap-2 sm:w-[280px]">
            <Kanban className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="shrink-0 text-muted-foreground">Funil</span>
            <span className="min-w-0 flex-1 truncate text-left"><SelectValue /></span>
          </SelectTrigger>
          <SelectContent>{(data.pipelines?.length ? data.pipelines : [data.pipeline]).map((p) => (
            <SelectItem key={p.id} value={String(p.piperun_pipeline_id)}>{p.display_name}</SelectItem>
          ))}</SelectContent>
        </Select>
        <Select value={sort} onValueChange={(v) => setParam("crm_sort", v === "recent" ? null : v)}>
          <SelectTrigger aria-label="Ordenar por" className="h-8 w-auto gap-2 rounded-full text-xs"><ArrowUpDown className="h-3.5 w-3.5" /><span className="text-muted-foreground">Última atividade</span><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(SORTS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={period} onValueChange={(v) => setParam("crm_period", v === "all" ? null : v)}>
          <SelectTrigger aria-label="Período de criação" className="h-8 w-auto gap-2 rounded-full text-xs"><CalendarRange className="h-3.5 w-3.5" /><span className="text-muted-foreground">Criados em</span><SelectValue /></SelectTrigger>
          <SelectContent>{Object.entries(PERIODS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
        </Select>
        {data.me.is_admin && (
          <Select value={data.owner} onValueChange={(v) => setParam("crm_owner", v === "all" ? null : v)}>
            <SelectTrigger aria-label="Responsável" className="h-8 w-auto gap-2 rounded-full text-xs"><UserRound className="h-3.5 w-3.5" /><span className="text-muted-foreground">Responsável</span><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos</SelectItem>
              {data.sellers.map((s) => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <p className="ml-auto text-sm text-muted-foreground" aria-live="polite">
          {data.board.total_count.toLocaleString("pt-BR")} negócios · <span className="font-semibold text-success">{formatBRL(data.board.total_value)}</span>
        </p>
      </div>

      <CrmBoardFilters filters={filters} onApply={applyFilters} cs={isCs} />
      <CrmClientLegend counts={isCs ? data.board.client_dots : null} />

      {unknown && unknown.count > 0 && (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {unknown.count} negócio(s) estão numa etapa que não foi reconhecida.
        </p>
      )}

      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)}>
        <div className="flex gap-3 overflow-x-auto pb-4">
          {data.stages.map((s) => {
            const cards = cardsByStage.get(s.id) ?? [];
            const t = totals.get(s.id);
            return (
              <Column key={s.id} stage={s} cards={cards} count={t?.count ?? 0} value={t?.value ?? 0} actions={actions}
                canLoadMore={(t?.count ?? 0) > cards.length} onLoadMore={() => setLimit((l) => l + PAGE)} dropDisabled={move.isPending || status !== "open"} />
            );
          })}
          {unknown && unknown.count > 0 && <Column stage={{ id: "unmapped", piperun_stage_id: 0, piperun_name: "Sem etapa", display_name: "Sem etapa reconhecida", position: 999, color: null, allow_win: false, allow_lose: false }} cards={cardsByStage.get(null) ?? []} count={unknown.count} value={unknown.value} actions={actions} canLoadMore={unknown.count > (cardsByStage.get(null)?.length ?? 0)} onLoadMore={() => setLimit((l) => l + PAGE)} dropDisabled />}
        </div>
        <DragOverlay>{dragging && <div className="w-[284px]"><CrmDealCardView card={dragging} stage={data.stages.find((s) => s.id === dragging.stage_id)} dragging /></div>}</DragOverlay>
      </DndContext>

      <CrmDealDialog
        dealId={openDealId}
        position={openIndex >= 0 ? openIndex + 1 : undefined}
        total={openIndex >= 0 ? visibleIds.length : undefined}
        onPrev={openIndex > 0 ? () => setParam("crm_deal", visibleIds[openIndex - 1]) : undefined}
        onNext={openIndex >= 0 && openIndex < visibleIds.length - 1 ? () => setParam("crm_deal", visibleIds[openIndex + 1]) : undefined}
        onClose={() => setParam("crm_deal", null)}
        onConversation={setConversation}
      />
      <CrmConversationPanel deal={conversation} onClose={() => setConversation(null)} />
      <ActivityDialog deal={activityFor?.deal ?? null} defaultDone={activityFor?.done ?? false} onClose={() => setActivityFor(null)} />
      <NoteDialog deal={noteFor} onClose={() => setNoteFor(null)} />
      <CrmWaSendDialog open={!!officialFor} deal={officialFor} onClose={() => setOfficialFor(null)} />
      {data.me.is_admin && <CrmStageSettings open={settingsOpen} pipeline={data.pipeline} stages={data.stages} onClose={() => setSettingsOpen(false)} />}
    </div>
  );
}

export default CrmBoard;
