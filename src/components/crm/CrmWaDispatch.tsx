import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { crmCall } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";
import { WA_STAT_LABELS, waStatusLabel, type WaTemplate, type WaTemplatesResponse } from "@/lib/crm/waDispatch";
import { CrmWaSendDialog, WhatsAppGlyph } from "./CrmWaSendDialog";

/** Aba "Disparo WhatsApp": modelos liberados pelo administrador, indicadores e envio para funil ou etapas. */
export function CrmWaDispatch() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const seller = params.get("crm_wa_seller");
  const q = useQuery({
    queryKey: ["crm-wa-templates", seller],
    queryFn: () => crmCall<WaTemplatesResponse>("wa_templates", { seller: seller || null }),
  });
  const [sendFor, setSendFor] = useState<WaTemplate | null>(null);
  const [removing, setRemoving] = useState<WaTemplate | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => crmCall("wa_template_remove", { template_id: id }),
    onSuccess: () => { toast.success("Modelo retirado do CRM"); setRemoving(null); qc.invalidateQueries({ queryKey: ["crm-wa-templates"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const pickSeller = (v: string) => setParams((prev) => {
    const n = new URLSearchParams(prev);
    if (v === "all") n.delete("crm_wa_seller"); else n.set("crm_wa_seller", v);
    return n;
  }, { replace: true });

  if (q.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !q.data) return <p className="rounded-md border border-destructive/40 p-4 text-sm text-destructive">{(q.error as Error)?.message ?? "Não foi possível carregar os modelos."}</p>;
  const d = q.data;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><WhatsAppGlyph className="crm-wa-official-icon h-5 w-5" /> Disparo WhatsApp</h2>
          <p className="text-sm text-muted-foreground">
            Modelos já preenchidos e liberados pelo administrador. Você escolhe o funil ou as etapas; para um lead só, use o ícone azul no card.
          </p>
        </div>
        {d.can_manage && d.sellers.length > 0 && (
          <div className="w-56">
            <label htmlFor="crm-wa-seller" className="mb-1 block text-xs font-medium text-muted-foreground">Indicadores de</label>
            <Select value={seller ?? "all"} onValueChange={pickSeller}>
              <SelectTrigger id="crm-wa-seller"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os vendedores</SelectItem>
                {d.sellers.map((s) => <SelectItem key={s.id} value={s.id}>{s.nome}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        )}
      </header>

      {d.seller_problem && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {d.seller_problem}
        </p>
      )}

      {!d.templates.length ? (
        <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nenhum modelo liberado ainda. O administrador libera os modelos na Central de Campanhas: WhatsApp Oficial → Disparo CRM → Disponibilizar para o CRM.
        </p>
      ) : (
        <ul className="space-y-3">
          {d.templates.map((t) => (
            <li key={t.id} className="rounded-xl border bg-card p-4 shadow-sm">
              <div className="flex flex-wrap items-start gap-4">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-semibold">{t.name}</h3>
                    <Badge variant="outline" className="font-normal">{t.template_name}</Badge>
                  </div>
                  <p className="line-clamp-3 whitespace-pre-wrap text-sm text-muted-foreground">{t.preview}</p>
                  <div className="flex flex-wrap gap-1.5">{t.buttons.map((b, i) => <Badge key={i} variant="secondary">{b.text}</Badge>)}</div>
                  <p className="text-xs text-muted-foreground">
                    Liberado em {formatDateTime(t.created_at)}{t.created_by_name ? ` por ${t.created_by_name}` : ""}{t.account_label ? ` · ${t.account_label}` : ""}
                  </p>
                </div>
                <dl className="grid grid-cols-4 gap-2 text-center" aria-label={`Indicadores de ${t.name}`}>
                  {WA_STAT_LABELS.map((s) => (
                    <div key={s.key} title={s.hint} className="min-w-[72px] rounded-lg border bg-muted/30 px-2 py-1.5">
                      <dd className="text-lg font-semibold tabular-nums">{t.stats[s.key].toLocaleString("pt-BR")}</dd>
                      <dt className="text-[11px] text-muted-foreground">{s.label}</dt>
                    </div>
                  ))}
                </dl>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button size="sm" onClick={() => setSendFor(t)} disabled={!!d.seller_problem}><Send className="mr-1 h-4 w-4" /> Disparar</Button>
                  {d.can_manage && (
                    <Button size="icon" variant="ghost" aria-label={`Retirar ${t.name} do CRM`} onClick={() => setRemoving(t)}><Trash2 className="h-4 w-4" /></Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Últimos disparos</h3>
        {!d.history.length ? (
          <p className="text-sm text-muted-foreground">Nenhum disparo feito pelo CRM ainda.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2 font-medium">Data</th><th className="px-3 py-2 font-medium">Disparo</th><th className="px-3 py-2 font-medium">Público</th><th className="px-3 py-2 font-medium">Vendedor</th><th className="px-3 py-2 text-right font-medium">Leads</th><th className="px-3 py-2 font-medium">Situação</th></tr>
              </thead>
              <tbody className="divide-y">
                {d.history.map((h) => (
                  <tr key={h.id}>
                    <td className="whitespace-nowrap px-3 py-2">{formatDateTime(h.created_at)}</td>
                    <td className="px-3 py-2">{h.name}</td>
                    <td className="px-3 py-2 text-muted-foreground">{h.target?.replace(/^CRM · /, "") ?? "—"}</td>
                    <td className="px-3 py-2">{h.seller_name ?? "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{h.leads}</td>
                    <td className="px-3 py-2">{waStatusLabel(h.status)}{h.status === "scheduled" && h.scheduled_at ? ` para ${formatDateTime(h.scheduled_at)}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <CrmWaSendDialog open={!!sendFor} templateId={sendFor?.id ?? null} onClose={() => setSendFor(null)} />
      <AlertDialog open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Retirar "{removing?.name}" do CRM?</AlertDialogTitle>
            <AlertDialogDescription>Os vendedores deixam de ver este modelo. Os envios já feitos e os indicadores continuam no histórico.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && remove.mutate(removing.id)}>Retirar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default CrmWaDispatch;
