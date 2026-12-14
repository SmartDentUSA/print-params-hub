import { useQuery } from "@tanstack/react-query";
import { Building2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { crmCall } from "@/lib/crm/api";
import { crmTimelineEntry } from "@/lib/crm/leadTimelineEvent";
import { formatBRL, formatDateTime } from "@/lib/crm/format";

type History = {
  company: { nome: string; cnpj: string | null } | null;
  contacts: Array<{ id: string; nome: string; email: string | null; telefone_normalized: string | null }>;
  deals: Array<{ id: string; lead_id: string | null; piperun_deal_id: string | null; deal_title: string | null; pipeline_name: string | null; stage_name: string | null; status: string; value: number | null; owner_name: string | null }>;
  events: Array<{ id: string; lead_id: string; event_type: string; entity_name: string | null; source_channel: string | null; event_timestamp: string; event_data: Record<string, any> | null }>;
  limited: boolean;
};
const STATUS: Record<string, string> = { aberta: "Aberto", ganha: "Ganho", perdida: "Perdido" };
const EVENT: Record<string, string> = { crm_deal_created: "Negócio criado", crm_deal_updated: "Negócio atualizado", crm_deal_won: "Negócio ganho", crm_deal_lost: "Negócio perdido", crm_activity: "Atividade registrada", crm_proposal: "Proposta registrada", form_response: "Resposta ao formulário", form_submission: "Formulário enviado", seller_assigned: "Vendedor atribuído", commercial_conversion_consumed: "Conversão comercial", deal_reativado_via_formulario: "Negócio reativado pelo formulário" };

export function CrmCompanyHistory({ dealId }: { dealId: string }) {
  const q = useQuery({ queryKey: ["crm-company-history", dealId], queryFn: () => crmCall<{ history: History | null }>("company_history", { deal_id: dealId }), staleTime: 0 });
  if (q.isLoading) return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Carregando histórico da organização…</p>;
  if (q.isError) return <div className="rounded-xl border p-4"><p className="text-sm">Não foi possível carregar o histórico da organização.</p><Button variant="outline" size="sm" onClick={() => q.refetch()}>Tentar novamente</Button></div>;
  const h = q.data?.history;
  if (!h) return null;
  const contacts = new Map(h.contacts.map((c) => [c.id, c]));
  return <section className="rounded-xl border bg-card p-4" aria-label="Histórico da organização">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><Building2 className="h-4 w-4" /> Histórico da organização</h3>
    <p className="mt-1 text-xs text-muted-foreground">{h.company?.nome} {h.company?.cnpj && `· CNPJ ${h.company.cnpj}`}</p>
    <p className="mt-2 text-xs text-muted-foreground">Negócios e interações dos contatos da mesma empresa, conforme sua permissão. Os contatos permanecem separados.</p>
    <div className="my-4 grid gap-2 sm:grid-cols-2">
      {h.deals.map((d) => {
        const c = contacts.get(d.lead_id ?? "");
        return <article key={d.id} className="rounded-lg border p-3">
          <p className="text-sm font-medium">#{d.piperun_deal_id ?? d.id} · {STATUS[d.status] ?? d.status}</p>
          <p className="mt-1 text-xs">{[d.pipeline_name, d.stage_name, d.owner_name].filter(Boolean).join(" · ")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{c ? [c.nome, c.email, c.telefone_normalized].filter(Boolean).join(" · ") : d.deal_title}</p>
          {d.value != null && <p className="mt-1 text-xs font-medium">{formatBRL(d.value)}</p>}
        </article>;
      })}
    </div>
    <h4 className="mb-3 text-sm font-semibold">Interações da organização</h4>
    {h.events.length === 0 ? <p className="text-xs text-muted-foreground">Nenhuma interação disponível para seu acesso.</p> : <ol className="max-h-[520px] space-y-3 overflow-y-auto border-l pl-4">
      {h.events.map((e) => {
        const entry = crmTimelineEntry(e), c = contacts.get(e.lead_id), data = e.event_data ?? {};
        const detail = entry?.desc || [data.title, data.note, data.preview_texto].filter((v) => typeof v === "string").join(" · ").slice(0, 500);
        return <li key={e.id} className="border-b pb-3 last:border-0">
          <p className="text-sm font-medium">{entry?.title ?? EVENT[e.event_type] ?? e.entity_name ?? e.event_type.replace(/_/g, " ")}</p>
          {detail && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">{detail}</p>}
          <p className="mt-1 text-xs text-muted-foreground">{formatDateTime(e.event_timestamp)} · {c?.email ?? c?.nome ?? "Contato"}</p>
        </li>;
      })}
    </ol>}
    {h.limited && <p className="mt-3 text-xs text-muted-foreground">Exibindo até 500 negócios e as 200 interações mais recentes.</p>}
  </section>;
}