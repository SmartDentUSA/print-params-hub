import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LayoutTemplate, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { crmCall, paymentTermsLines, type CrmProposalTemplate, type CrmTemplateList } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";
import { ProposalDialog } from "./CrmProposals";

/** Templates de propostas: produtos, condições e textos prontos. Só administrador cria e edita; vendedores escolhem um ao gerar a proposta. */
export function CrmProposalTemplates() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["crm-proposal-templates"], queryFn: () => crmCall<CrmTemplateList>("template_list") });
  const [editor, setEditor] = useState<{ template: CrmProposalTemplate | null } | null>(null);
  const [removing, setRemoving] = useState<CrmProposalTemplate | null>(null);
  const reload = () => qc.invalidateQueries({ queryKey: ["crm-proposal-templates"] });
  const remove = useMutation({
    mutationFn: (id: string) => crmCall("template_delete", { id }),
    onSuccess: () => { toast.success("Template excluído"); setRemoving(null); reload(); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !q.data) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir os templates</p>
        <p className="mt-1 text-sm text-muted-foreground">{(q.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => q.refetch()}>Tentar novamente</Button>
      </div>
    );
  }
  const { templates, can_edit } = q.data;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Templates de propostas</h1>
          <p className="text-sm text-muted-foreground">
            {can_edit ? "Propostas prontas com produtos, condições e textos. Os vendedores escolhem uma em Gerar proposta." : "Escolha um destes modelos em Gerar proposta, dentro do negócio."}
          </p>
        </div>
        {can_edit && <Button onClick={() => setEditor({ template: null })}><Plus className="h-4 w-4" /> Novo template</Button>}
      </div>

      {templates.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-center">
          <div className="rounded-xl bg-muted p-3"><LayoutTemplate className="h-5 w-5 text-muted-foreground" /></div>
          <p className="font-medium">Nenhum template cadastrado</p>
          <p className="max-w-sm text-sm text-muted-foreground">{can_edit ? "Crie o primeiro: escolha os produtos, as condições de pagamento e os textos que saem no PDF." : "O administrador ainda não cadastrou templates."}</p>
        </div>
      ) : (
        <ul aria-label="Templates de propostas" className="grid gap-3 lg:grid-cols-2">
          {templates.map((t) => {
            const terms = paymentTermsLines({ payment_terms: t.payment_terms, payment_method: null, installments: null });
            const facts = [
              terms.ps ? `P&S: ${terms.ps}` : null, terms.mrr ? `MRR: ${terms.mrr}` : null, terms.carrier ? `Transportadora: ${terms.carrier}` : null,
              t.freight_type ? `Frete: ${t.freight_type}` : null, t.valid_days ? `Validade: ${t.valid_days} dias` : null,
              t.intro_text ? "Texto de apresentação" : null, t.terms_text ? "Condições gerais" : null,
            ].filter(Boolean);
            return (
              <li key={t.id} className="rounded-xl border bg-card p-4">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                      {t.name}
                      {!t.is_active && <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase text-muted-foreground">Oculto dos vendedores</span>}
                    </h3>
                    {t.description && <p className="text-sm text-muted-foreground">{t.description}</p>}
                  </div>
                  {can_edit && (
                    <div className="flex shrink-0 gap-1">
                      <Button size="icon" variant="ghost" aria-label={`Editar ${t.name}`} onClick={() => setEditor({ template: t })}><Pencil className="h-4 w-4" /></Button>
                      <Button size="icon" variant="ghost" aria-label={`Excluir ${t.name}`} className="text-destructive" onClick={() => setRemoving(t)}><Trash2 className="h-4 w-4" /></Button>
                    </div>
                  )}
                </div>
                <p className="mt-3 text-xs font-medium">{t.items.length} {t.items.length === 1 ? "item" : "itens"}</p>
                {t.items.length > 0 && (
                  <p className="mt-0.5 line-clamp-3 text-xs text-muted-foreground">
                    {t.items.map((i) => `${i.quantity} × ${i.name}${i.discount_pct ? ` (−${i.discount_pct}%)` : ""}`).join(" · ")}
                  </p>
                )}
                {facts.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{facts.join(" · ")}</p>}
                <p className="mt-2 text-[11px] text-muted-foreground">Atualizado em {formatDateTime(t.updated_at)}{t.created_by_name ? ` · criado por ${t.created_by_name}` : ""}</p>
              </li>
            );
          })}
        </ul>
      )}

      {editor && (
        <ProposalDialog key={editor.template?.id ?? "novo"} open onClose={() => setEditor(null)} templateEdit={{ template: editor.template, onSaved: reload }} />
      )}
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && !remove.isPending && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir o template "{removing?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>As propostas já geradas com ele não mudam. Esta ação não pode ser desfeita.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={remove.isPending} onClick={(e) => { e.preventDefault(); if (removing) remove.mutate(removing.id); }}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default CrmProposalTemplates;
