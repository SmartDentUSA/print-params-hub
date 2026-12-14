import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ListChecks, Loader2, RefreshCw, Sparkles, Target } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { crmCall } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";

type Summary = {
  content: { resumo: string; pontos: string[]; instrucoes: string[]; alertas: string[] };
  generated_at: string; generated_by?: string | null;
  sources?: { negocios?: number; notas_fiscais?: number; chamados?: number; eventos?: number };
};
type Answer = { summary: Summary | null; no_lead?: boolean; cooldown?: boolean };

/** Resumo de IA do histórico do lead (a pessoa inteira, não só este negócio), gerado quando o vendedor pede. */
export function CrmLeadSummary({ dealId }: { dealId: string }) {
  const qc = useQueryClient();
  const key = ["crm-lead-summary", dealId];
  const q = useQuery({ queryKey: key, queryFn: () => crmCall<Answer>("lead_summary", { deal_id: dealId }) });
  const generate = useMutation({
    mutationFn: () => crmCall<Answer>("lead_summary", { deal_id: dealId, generate: true }),
    onSuccess: (r) => { qc.setQueryData(key, r); if (r.cooldown) toast.info("O resumo acabou de ser gerado. Aguarde um minuto para atualizar."); },
    onError: (e: Error) => toast.error(e.message || "Não foi possível gerar o resumo."),
  });
  const s = q.data?.summary;
  const src = s?.sources;
  const lists = s ? [
    { title: "O que importa no histórico", Icon: ListChecks, items: s.content.pontos, tone: "text-primary" },
    { title: "Como conduzir o contato", Icon: Target, items: s.content.instrucoes, tone: "text-success" },
    { title: "Atenção", Icon: AlertTriangle, items: s.content.alertas, tone: "text-destructive" },
  ].filter((l) => l.items?.length) : [];

  return (
    <section aria-label="Resumo do histórico do lead" className="crm-lead-summary">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="h-4 w-4 text-primary" aria-hidden="true" />Resumo do histórico do lead</h3>
        {!q.data?.no_lead && !q.isLoading && !q.isError && (
          <Button size="sm" variant="outline" disabled={generate.isPending} onClick={() => generate.mutate()}>
            {generate.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : s ? <RefreshCw className="h-4 w-4" /> : <Sparkles className="h-4 w-4" />}
            {generate.isPending ? "Lendo o histórico..." : s ? "Atualizar resumo" : "Gerar resumo"}
          </Button>
        )}
      </div>
      {q.isLoading ? (
        <div className="flex justify-center p-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : q.isError ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-destructive">Não foi possível carregar o resumo. <button type="button" className="underline" onClick={() => q.refetch()}>Tentar de novo</button></p>
      ) : q.data?.no_lead ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Este negócio não está ligado a um lead.</p>
      ) : !s ? (
        <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">A IA lê todo o histórico do lead — negócios, compras, suporte e interações — e orienta o próximo contato. Clique em “Gerar resumo”.</p>
      ) : (
        <div className="space-y-4">
          <p className="rounded-xl border border-primary/15 bg-primary/5 p-4 text-sm leading-relaxed">{s.content.resumo}</p>
          <div className="grid gap-4 md:grid-cols-2">
            {lists.map(({ title, Icon, items, tone }) => (
              <div key={title} className={title === "Atenção" ? "md:col-span-2" : undefined}>
                <p className={`mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${tone}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" />{title}</p>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  {items.map((item, i) => <li key={i} className="flex gap-2"><span aria-hidden="true" className="mt-2 h-1 w-1 shrink-0 rounded-full bg-current" /><span className="text-foreground">{item}</span></li>)}
                </ul>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            Gerado em {formatDateTime(s.generated_at)}{s.generated_by ? ` por ${s.generated_by}` : ""}
            {src && ` · ${src.negocios ?? 0} negócios, ${src.notas_fiscais ?? 0} notas fiscais, ${src.chamados ?? 0} chamados e ${src.eventos ?? 0} interações`} · confira antes de usar com o cliente.
          </p>
        </div>
      )}
    </section>
  );
}
