import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { crmCall, type CrmMessage } from "@/lib/crm/api";
import { formatDate } from "@/lib/crm/format";
import { cn } from "@/lib/utils";
import type { DealRef } from "./CrmQuickDialogs";

type ConversationResponse = { messages: CrmMessage[]; phone: string | null; opt_out?: boolean };

export function CrmConversationPanel({ deal, onClose }: { deal: DealRef | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const conv = useQuery({
    queryKey: ["crm-conversation", deal?.id], enabled: !!deal, refetchInterval: 20_000,
    queryFn: () => crmCall<ConversationResponse>("conversation", { deal_id: deal!.id }),
  });
  useEffect(() => { setText(""); }, [deal?.id]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [conv.data?.messages.length]);

  const send = useMutation({
    mutationFn: () => crmCall("send_message", { deal_id: deal!.id, message: text.trim() }),
    onSuccess: () => { setText(""); qc.invalidateQueries({ queryKey: ["crm-conversation", deal?.id] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const messages = conv.data?.messages ?? [];
  let lastDay = "";
  return (
    <Sheet open={!!deal} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-4 py-3 text-left">
          <SheetTitle className="text-base">{deal?.nome}</SheetTitle>
          <SheetDescription>
            {conv.data?.phone ? `WhatsApp ${conv.data.phone}` : "Conversa por WhatsApp"}
            {conv.data?.opt_out ? " · pediu para não receber mensagens" : ""}
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-2 overflow-y-auto bg-muted/30 px-4 py-3" aria-label="Mensagens">
          {conv.isLoading && <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
          {conv.isError && <p className="py-8 text-center text-sm text-destructive">{(conv.error as Error).message}</p>}
          {!conv.isLoading && !conv.isError && messages.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma mensagem registrada com este lead.</p>
          )}
          {messages.map((m) => {
            const day = formatDate(m.created_at);
            const showDay = day !== lastDay; lastDay = day;
            const out = m.direction === "outbound";
            return (
              <div key={m.id}>
                {showDay && <div className="my-2 flex justify-center"><span className="rounded-full border bg-background px-2.5 py-0.5 text-[11px] text-muted-foreground">{day}</span></div>}
                <div className={cn("flex", out ? "justify-end" : "justify-start")}>
                  <div className={cn("max-w-[82%] rounded-2xl px-3 py-2 text-sm shadow-sm", out ? "bg-primary text-primary-foreground" : "bg-background")}>
                    {m.media_url && (
                      <a href={m.media_url} target="_blank" rel="noreferrer" className="mb-1 block text-xs underline">
                        {m.media_type ? `Anexo (${m.media_type})` : "Anexo"}
                      </a>
                    )}
                    {m.message_text && <p className="whitespace-pre-wrap break-words">{m.message_text}</p>}
                    <p className={cn("mt-1 text-[10px]", out ? "text-primary-foreground/70" : "text-muted-foreground")}>
                      {new Date(m.created_at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                      {out && m.sender_name ? ` · ${m.sender_name}` : ""}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
        <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !send.isPending) send.mutate(); }}>
          <Textarea aria-label="Mensagem" value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4000}
            placeholder="Digite uma mensagem…" className="min-h-0 resize-none"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (text.trim() && !send.isPending) send.mutate(); } }} />
          <Button type="submit" size="icon" aria-label="Enviar mensagem" disabled={!text.trim() || send.isPending}>
            {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </form>
      </SheetContent>
    </Sheet>
  );
}
