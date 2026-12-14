import { useDraggable } from "@dnd-kit/core";
import { Briefcase, CalendarClock, Clock, Megaphone, MessageCircle, Package, PenLine, Phone, Plus, Printer, ScanLine, Stethoscope } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ACTIVITY_LABEL, type CrmCard, type CrmStage } from "@/lib/crm/api";
import { formatBRL, formatDate, initials, isOverdue, phoneDigits } from "@/lib/crm/format";
import { cn } from "@/lib/utils";

export type CardActions = {
  onOpen: (card: CrmCard) => void;
  onCall: (card: CrmCard) => void;
  onConversation: (card: CrmCard) => void;
  onActivity: (card: CrmCard) => void;
  onNote: (card: CrmCard) => void;
};

export function CrmDealCardView({ card, stage, actions, dragging = false }: {
  card: CrmCard; stage?: CrmStage; actions?: CardActions; dragging?: boolean;
}) {
  const phone = phoneDigits(card.telefone);
  const next = card.next_activity;
  const equipment = (value: string | boolean | null | undefined) => value === true ? "Sim" : value === false ? "Não" : value?.trim() || "Não informado";
  const contactFields = [
    { label: "Origem do lead", Icon: Megaphone, value: card.origem_lead || "Não informada" },
    { label: "Área de atuação", Icon: Briefcase, value: card.area_atuacao || "Não informada" },
    { label: "Especialidade", Icon: Stethoscope, value: card.especialidade || "Não informada" },
    { label: "Tem scanner", Icon: ScanLine, value: equipment(card.tem_scanner) },
    { label: "Tem impressora", Icon: Printer, value: equipment(card.tem_impressora) },
  ];
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className={cn("rounded-xl border bg-card p-3 text-left shadow-sm transition-shadow hover:shadow-md", dragging && "rotate-1 shadow-lg ring-2 ring-primary/30")}>
      <div className="flex items-start gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{initials(card.nome)}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-sm font-semibold leading-tight">{card.nome}</p>
            {card.piperun_deal_id && <span className="shrink-0 text-[11px] font-medium text-muted-foreground">#{card.piperun_deal_id}</span>}
          </div>
          <p className={cn("truncate text-xs text-muted-foreground", !card.empresa && "italic")}>{card.empresa || "Sem empresa"}</p>
        </div>
      </div>
      <div className="mt-2.5 flex items-center gap-1.5 rounded-md bg-muted/60 px-2 py-1 text-xs text-muted-foreground">
        <Package className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{card.produto || "Sem produto"}</span>
        {Number(card.value) > 0 && <span className="ml-auto shrink-0 font-medium text-foreground">{formatBRL(card.value)}</span>}
      </div>
      <dl className="mt-2.5 space-y-1 text-[11px] leading-4">
        {contactFields.map(({ label, Icon, value }) => (
          <div key={label} className="flex items-start gap-1.5" title={label}>
            <dt className="mt-0.5 shrink-0 text-muted-foreground">
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only">{label}</span>
            </dt>
            <dd className="min-w-0 break-words text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-2.5 flex items-center gap-1.5">
        <span className="inline-flex max-w-[120px] items-center gap-1 truncate rounded-md border border-primary/30 bg-primary/5 px-1.5 py-0.5 text-[11px] font-medium text-primary">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: stage?.color ?? "hsl(var(--primary))" }} />
          <span className="truncate">{stage?.display_name ?? card.stage_name ?? "Sem etapa"}</span>
        </span>
        {next ? (
          <span className={cn("inline-flex min-w-0 items-center gap-1 text-[11px]", isOverdue(next.due_at) ? "text-destructive" : "text-emerald-700")}
            title={`${ACTIVITY_LABEL[next.kind] ?? "Atividade"}: ${next.title}`}>
            <CalendarClock className="h-3 w-3 shrink-0" />
            <span className="truncate">{card.open_activities > 1 ? `${card.open_activities} atividades` : next.due_at ? formatDate(next.due_at) : "1 atividade"}</span>
          </span>
        ) : (
          <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground" title="Última movimentação">
            <Clock className="h-3 w-3 shrink-0" /><span className="truncate">{formatDate(card.last_at)}</span>
          </span>
        )}
        {actions && (
          <div className="ml-auto flex shrink-0 items-center" onPointerDown={stop} onClick={stop}>
            {phone ? (
              <a href={`tel:+${phone}`} aria-label={`Ligar para ${card.nome}`} onClick={() => actions.onCall(card)}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><Phone className="h-3.5 w-3.5" /></a>
            ) : (
              <span className="rounded-md p-1.5 text-muted-foreground/40" title="Sem telefone"><Phone className="h-3.5 w-3.5" /></span>
            )}
            <button type="button" aria-label={`Abrir conversa com ${card.nome}`} onClick={() => actions.onConversation(card)}
              className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><MessageCircle className="h-3.5 w-3.5" /></button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={`Mais ações de ${card.nome}`} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => actions.onActivity(card)}><CalendarClock className="mr-2 h-4 w-4" />Registrar atividade</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => actions.onNote(card)}><PenLine className="mr-2 h-4 w-4" />Adicionar nota</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => actions.onConversation(card)}><MessageCircle className="mr-2 h-4 w-4" />Abrir conversa</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>
    </div>
  );
}

export function CrmDealCard({ card, stage, actions }: { card: CrmCard; stage?: CrmStage; actions: CardActions }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id, data: { card } });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} role="button" tabIndex={0} aria-label={`Abrir negócio de ${card.nome}`}
      onClick={() => actions.onOpen(card)} onKeyDown={(e) => { if (e.key === "Enter") actions.onOpen(card); }}
      className={cn("cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xl", isDragging && "opacity-40")}>
      <CrmDealCardView card={card} stage={stage} actions={actions} />
    </div>
  );
}
