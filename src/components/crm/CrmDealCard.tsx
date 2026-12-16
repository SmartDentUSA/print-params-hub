import { useDraggable } from "@dnd-kit/core";
import { CalendarClock, Clock, MessageCircle, Package, PenLine, Phone, Plus, UserRound } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ACTIVITY_LABEL, type CrmCard, type CrmStage } from "@/lib/crm/api";
import { daysSinceCreation, initials, formatBRL, formatDate, formatDateTime, isOverdue, phoneDigits } from "@/lib/crm/format";
import { CrmContactHeader } from "./CrmContactHeader";
import { cn } from "@/lib/utils";
import { WhatsAppGlyph } from "./CrmWaSendDialog";

export type CardActions = {
  onOpen: (card: CrmCard) => void;
  onCall: (card: CrmCard) => void;
  onConversation: (card: CrmCard) => void;
  /** Disparo de um modelo liberado pelo número oficial, só para este lead. */
  onOfficial?: (card: CrmCard) => void;
  onActivity: (card: CrmCard) => void;
  onNote: (card: CrmCard) => void;
};

export function CrmDealCardView({ card, stage, actions, dragging = false }: {
  card: CrmCard; stage?: CrmStage; actions?: CardActions; dragging?: boolean;
}) {
  const phone = phoneDigits(card.telefone);
  const next = card.next_activity;
  const age = daysSinceCreation(card.created_at);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <div className={cn("crm-deal-card rounded-xl border bg-card text-left shadow-sm transition-shadow hover:shadow-md", dragging && "rotate-1 shadow-lg ring-2 ring-primary/30")}>
      <CrmContactHeader contact={card} compact company={card.empresa} dealNumber={card.piperun_deal_id} cs={card.cs} />
      <div className="crm-product-strip mt-2.5 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Package className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span className="truncate font-medium text-foreground" title={card.produto || undefined}>{card.produto || "Sem produto"}</span>
        {Number(card.value) > 0 && <span className="ml-auto shrink-0 font-semibold text-foreground">{formatBRL(card.value)}</span>}
      </div>
      <div className="crm-card-footer mt-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="inline-flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-primary" title={`Vendedor: ${card.owner_name || "Não atribuído"}`}>
          {card.owner_photo
            ? <img src={card.owner_photo} alt="" loading="lazy" className="crm-seller-photo h-5 w-5 shrink-0 rounded-full object-cover" />
            : card.owner_name
              ? <span aria-hidden="true" className="crm-seller-photo flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[9px] font-semibold">{initials(card.owner_name)}</span>
              : <UserRound className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{card.owner_name || "Vendedor não atribuído"}</span>
        </span>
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
            {actions.onOfficial && (
              <button type="button" aria-label={`Disparar modelo do WhatsApp oficial para ${card.nome}`} title="Disparo pelo WhatsApp oficial" onClick={() => actions.onOfficial?.(card)}
                className="crm-wa-official-icon rounded-md p-1.5 hover:bg-muted"><WhatsAppGlyph className="h-3.5 w-3.5" /></button>
            )}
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
        <div className="flex w-full items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground" title="Criação do negócio — horário de Brasília">
          <Clock className="mt-0.5 h-3 w-3 shrink-0" />
          {age === null ? <span>Criação não informada</span> : <span><time dateTime={card.created_at!}>{formatDateTime(card.created_at)}</time> · {age} {age === 1 ? "dia" : "dias"} desde a criação</span>}
        </div>
        {next && (
          <span className={cn("inline-flex w-full min-w-0 items-center gap-1 text-[11px]", isOverdue(next.due_at) ? "text-destructive" : "text-success")}
            title={`${ACTIVITY_LABEL[next.kind] ?? "Atividade"}: ${next.title}`}>
            <CalendarClock className="h-3 w-3 shrink-0" />
            <span className="truncate">{card.open_activities > 1 ? `${card.open_activities} atividades` : next.due_at ? formatDate(next.due_at) : "1 atividade"}</span>
          </span>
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
