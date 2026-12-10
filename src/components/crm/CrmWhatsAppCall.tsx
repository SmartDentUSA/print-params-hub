import { useRef } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Phone, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { crmCall } from "@/lib/crm/api";
import { useCrmRefresh } from "./CrmQuickDialogs";

type CallInfo = { seller: string; sender_id?: string; phone?: string; from?: string; reason?: string; enabled: boolean; can_call: boolean; can_request: boolean };
export function CrmWhatsAppCall({ dealId, name, onClose }: { dealId: string; name: string; onClose: () => void }) {
  const refresh = useCrmRefresh();
  const key = useRef(crypto.randomUUID());
  const q = useQuery({ queryKey: ["crm-whatsapp-call", dealId], queryFn: () => crmCall<CallInfo>("whatsapp_call_info", { deal_id: dealId }), staleTime: 0 });
  const call = useMutation({
    mutationFn: (permission: boolean) => crmCall<{ status: string }>("whatsapp_call", { deal_id: dealId, sender_id: q.data?.sender_id, request_id: key.current, permission, accept_cost: !permission }),
    onSuccess: (_, permission) => { toast.success(permission ? "Pedido de autorização enviado pelo WhatsApp" : "Ligação solicitada à Zernio"); refresh(dealId); key.current = crypto.randomUUID(); if (permission) void q.refetch(); else onClose(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !call.isPending) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Ligar pelo WhatsApp</DialogTitle><DialogDescription>{name}</DialogDescription></DialogHeader>
        {q.isLoading ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" /> : q.isError ? <p className="text-sm text-destructive">{q.error.message}</p> : q.data && (
          <div className="space-y-3">
            <dl className="space-y-2 text-sm"><div><dt className="text-xs text-muted-foreground">Responsável</dt><dd>{q.data.seller}</dd></div>
              {q.data.from && <div><dt className="text-xs text-muted-foreground">Número de origem</dt><dd>{q.data.from}</dd></div>}
              {q.data.phone && <div><dt className="text-xs text-muted-foreground">Telefone de {name}</dt><dd>{q.data.phone}</dd></div>}
            </dl>
            {q.data.reason && <p role="status" className="rounded-md border bg-muted p-3 text-sm">{q.data.reason}</p>}
            {q.data.enabled && <p className="text-xs text-muted-foreground">Ligação cobrada por minuto pela Zernio e Meta. O áudio será encaminhado ao destino configurado na Zernio para esse número.</p>}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => void q.refetch()} disabled={q.isFetching || call.isPending}><RefreshCw className="h-4 w-4" /> Atualizar</Button>
          {q.data?.can_request && <Button variant="outline" onClick={() => call.mutate(true)} disabled={call.isPending}>Pedir autorização</Button>}
          <Button disabled={!q.data?.can_call || call.isPending || q.isFetching} onClick={() => call.mutate(false)}>{call.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Phone className="h-4 w-4" />} Confirmar ligação</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}