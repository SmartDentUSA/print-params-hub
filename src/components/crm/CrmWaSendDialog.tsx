import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { crmCall } from "@/lib/crm/api";
import { formatBRL } from "@/lib/crm/format";
import { waSendSummary, type WaPreview, type WaSendResult, type WaTarget, type WaTemplatesResponse } from "@/lib/crm/waDispatch";

/** Ícone do WhatsApp (o conjunto de ícones do projeto não tem a marca). */
export function WhatsAppGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.16-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48 0 1.46 1.07 2.88 1.21 3.07.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.7.25-1.29.18-1.42-.08-.12-.27-.2-.57-.35ZM12.05 21.8h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.9-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.89 9.88Zm8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.9c0 2.1.55 4.14 1.59 5.94L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.17-1.24-6.16-3.48-8.4Z" />
    </svg>
  );
}

type Props = {
  open: boolean;
  onClose: () => void;
  /** Negócio do card: envia só para este lead. Sem ele, o vendedor escolhe funil e etapas. */
  deal?: { id: string; nome: string } | null;
  /** Modelo já escolhido na aba de disparo. */
  templateId?: string | null;
};

/** Janela de disparo do modelo liberado pelo administrador: para um lead (card) ou para funil/etapas (aba). */
export function CrmWaSendDialog({ open, onClose, deal, templateId }: Props) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ["crm-wa-templates", null], queryFn: () => crmCall<WaTemplatesResponse>("wa_templates", {}), enabled: open, staleTime: 30_000 });
  const [tplId, setTplId] = useState<string>("");
  const [pipelineId, setPipelineId] = useState<string>("");
  const [stageIds, setStageIds] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => { if (open) { setTplId(templateId ?? ""); setPipelineId(""); setStageIds([]); setConfirmed(false); } }, [open, templateId, deal?.id]);

  const data = list.data;
  const templates = data?.templates ?? [];
  const tpl = templates.find((t) => t.id === tplId) ?? null;
  const pipeline = data?.pipelines.find((p) => String(p.id) === pipelineId) ?? null;
  const target: WaTarget | null = deal ? { kind: "deal", deal_id: deal.id }
    : pipeline ? { kind: "pipeline", pipeline_id: pipeline.id, ...(stageIds.length ? { stage_ids: stageIds } : {}) } : null;
  const targetKey = target ? JSON.stringify(target) : "";
  useEffect(() => { setConfirmed(false); }, [tplId, targetKey]);

  const preview = useQuery({
    queryKey: ["crm-wa-preview", tplId, targetKey],
    queryFn: () => crmCall<WaPreview>("wa_template_preview", { template_id: tplId, target }),
    enabled: open && !!tplId && !!target, retry: false,
  });
  const send = useMutation({
    mutationFn: () => crmCall<WaSendResult>("wa_template_send", { template_id: tplId, target }),
    onSuccess: (r) => {
      toast.success(waSendSummary(r));
      qc.invalidateQueries({ queryKey: ["crm-wa-templates"] });
      if (deal) { qc.invalidateQueries({ queryKey: ["crm-deal", deal.id] }); qc.invalidateQueries({ queryKey: ["crm-conversation", deal.id] }); }
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const p = preview.data;
  const blocked = data?.seller_problem ?? null;
  const canSend = !!tpl && !!target && !!p && p.count > 0 && !p.over_limit && !blocked && confirmed && !send.isPending;
  const toggleStage = (id: string) => setStageIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !send.isPending) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><WhatsAppGlyph className="crm-wa-official-icon h-5 w-5" /> Disparo pelo WhatsApp oficial</DialogTitle>
          <DialogDescription>
            {deal ? `Envia o modelo escolhido para ${deal.nome}, pelo número oficial.` : "Envia o modelo escolhido para os leads dos seus negócios em aberto, pelo número oficial."}
          </DialogDescription>
        </DialogHeader>

        {list.isLoading ? (
          <div className="flex h-32 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        ) : list.isError ? (
          <p className="text-sm text-destructive">{(list.error as Error).message}</p>
        ) : !templates.length ? (
          <p className="text-sm text-muted-foreground">Nenhum modelo foi liberado para o CRM ainda. O administrador libera os modelos na Central de Campanhas, em WhatsApp Oficial.</p>
        ) : (
          <div className="space-y-4">
            {blocked && (
              <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {blocked}
              </p>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="crm-wa-template">Modelo</Label>
              <Select value={tplId} onValueChange={setTplId}>
                <SelectTrigger id="crm-wa-template"><SelectValue placeholder="Escolha o modelo" /></SelectTrigger>
                <SelectContent>{templates.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>

            {!deal && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="crm-wa-pipeline">Funil</Label>
                  <Select value={pipelineId} onValueChange={(v) => { setPipelineId(v); setStageIds([]); }}>
                    <SelectTrigger id="crm-wa-pipeline"><SelectValue placeholder="Escolha o funil" /></SelectTrigger>
                    <SelectContent>{(data?.pipelines ?? []).map((pl) => <SelectItem key={pl.id} value={String(pl.id)}>{pl.name}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {pipeline && (
                  <fieldset className="space-y-1.5">
                    <legend className="text-sm font-medium">Etapas</legend>
                    <p className="text-xs text-muted-foreground">Sem etapa marcada, o disparo vai para o funil inteiro.</p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {pipeline.stages.map((s) => (
                        <label key={s.id} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm">
                          <Checkbox checked={stageIds.includes(s.id)} onCheckedChange={() => toggleStage(s.id)} /> {s.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>
            )}

            {tpl && target && (
              <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm">
                {preview.isLoading ? (
                  <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Conferindo o público…</div>
                ) : preview.isError ? (
                  <p className="text-destructive">{(preview.error as Error).message}</p>
                ) : p ? (
                  <>
                    <p className="font-medium">
                      {deal ? p.label : `${p.label}: ${p.count} ${p.count === 1 ? "lead" : "leads"}`}
                      {p.estimated_cost != null && <span className="font-normal text-muted-foreground"> · custo estimado {formatBRL(p.estimated_cost)}</span>}
                    </p>
                    {p.over_limit && <p className="text-destructive">Este público passa de {data?.max_leads.toLocaleString("pt-BR")} leads. Marque etapas específicas para dividir o disparo.</p>}
                    {p.count === 0 && <p className="text-destructive">Nenhum lead deste público pode receber o disparo.</p>}
                    {p.count > 0 && (
                      <div className="space-y-2 rounded-lg border bg-background p-3">
                        {p.header_media_url && <img src={p.header_media_url} alt="Imagem da campanha" className="max-h-40 w-full rounded-md object-cover" />}
                        <p className="whitespace-pre-wrap text-sm">{p.sample}</p>
                        <div className="flex flex-wrap gap-1.5">{p.buttons.map((b, i) => <Badge key={i} variant="secondary">{b.text}</Badge>)}</div>
                        <p className="text-xs text-muted-foreground">
                          {deal ? "Prévia com os dados deste lead." : "Prévia com os dados do primeiro lead; cada lead recebe com os próprios dados."} O 1º botão inicia o atendimento do SDR; o 2º envia a sua foto e abre o seu WhatsApp.
                        </p>
                      </div>
                    )}
                    {p.count > 0 && !p.over_limit && (
                      <label className="flex items-start gap-2 text-sm">
                        <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} className="mt-0.5" />
                        <span>Confirmo o envio para {p.count} {p.count === 1 ? "lead" : "leads"}. Cada mensagem do número oficial é cobrada.</span>
                      </label>
                    )}
                  </>
                ) : null}
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={send.isPending}>Cancelar</Button>
          <Button onClick={() => send.mutate()} disabled={!canSend}>
            {send.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" />}
            {send.isPending ? "Enviando…" : "Enviar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default CrmWaSendDialog;
