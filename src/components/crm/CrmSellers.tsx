import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AlertTriangle, Copy, Kanban, KeyRound, LayoutDashboard, Loader2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { crmCall } from "@/lib/crm/api";
import { normalizeSellerAccess } from "@/lib/crm/sellers";

const ROLE_LABEL: Record<string, string> = { vendedor: "Vendedor", distribuicao: "Distribuição", marketing: "Marketing", cs: "CS", suporte: "Suporte", operacao: "Operação" };

/** Vendedores do CRM (só administrador): habilita quem entra no CRM e abre a página (funil e dashboard) de cada um. */
export function CrmSellers() {
  const qc = useQueryClient();
  const [, setParams] = useSearchParams();
  const q = useQuery({
    queryKey: ["crm-sellers"],
    queryFn: async () => ({ sellers: normalizeSellerAccess(await crmCall("seller_list")) }),
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) => crmCall<{ seller: { name: string; enabled: boolean } }>("seller_set", { team_member_id: v.id, enabled: v.enabled }),
    onSuccess: ({ seller }) => { toast.success(seller.enabled ? `${seller.name} agora usa o CRM` : `${seller.name} não entra mais no CRM`); qc.invalidateQueries({ queryKey: ["crm-sellers"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const openPage = (id: string, tab: "funil" | "dashboard") => setParams(() => {
    const n = new URLSearchParams(); if (tab === "dashboard") n.set("crm_tab", "dashboard"); n.set("crm_owner", id); return n;
  });
  const [resetFor, setResetFor] = useState<{ id: string; name: string } | null>(null);
  const reset = useMutation({
    mutationFn: (id: string) => crmCall<{ seller: { name: string } }>("seller_password_reset", { team_member_id: id }),
    onSuccess: ({ seller }) => { toast.success(`Senha de ${seller.name} voltou para a inicial`); setResetFor(null); },
    onError: (e: Error) => toast.error(e.message),
  });
  const link = "https://www.smartdent.com.br/crm";

  if (q.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !q.data) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir os vendedores</p>
        <p className="mt-1 text-sm text-muted-foreground">{(q.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => q.refetch()}>Tentar novamente</Button>
      </div>
    );
  }
  const sellers = [...q.data.sellers].sort((a, b) => Number(b.enabled) - Number(a.enabled) || b.open_deals - a.open_deals || a.name.localeCompare(b.name, "pt-BR"));
  const enabled = sellers.filter((s) => s.enabled).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Vendedores</h1>
          <p className="text-sm text-muted-foreground">{enabled} de {sellers.length} pessoas da equipe habilitadas. Cada uma entra com o próprio login e vê só os seus negócios.</p>
        </div>
        <Button variant="outline" onClick={() => navigator.clipboard.writeText(link).then(() => toast.success("Link do CRM copiado"), () => toast.error("Não foi possível copiar"))}>
          <Copy className="h-4 w-4" /> Copiar link do CRM
        </Button>
      </div>
      <p role="note" className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        O endereço é o mesmo para todos ({link}); cada pessoa entra com o celular cadastrado na equipe e a própria senha, e vê só os seus negócios. A senha inicial é trocada no primeiro acesso; "Senha" devolve a inicial a quem esqueceu.
      </p>
      <ul aria-label="Vendedores do CRM" className="divide-y rounded-xl border bg-card">
        {sellers.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <Switch aria-label={`CRM habilitado para ${s.name}`} checked={s.enabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate({ id: s.id, enabled: v })} />
            <div className="min-w-0 flex-1 basis-56">
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold">{s.name}
                <span className="rounded border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">{ROLE_LABEL[s.role ?? ""] ?? s.role ?? "Equipe"}</span>
              </p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {s.phone_end ? `Entra pelo celular final ${s.phone_end}` : "Sem celular cadastrado"}{s.email ? ` · ${s.email}` : ""}
              </p>
              {s.enabled && !s.has_owner_code && (
                <p className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" /> Sem código de responsável na Equipe: a página abre, mas sem negócios.</p>
              )}
            </div>
            <p className="w-32 text-right text-sm tabular-nums"><span className="font-semibold">{s.open_deals.toLocaleString("pt-BR")}</span> <span className="text-xs text-muted-foreground">em aberto</span></p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={!s.has_owner_code} aria-label={`Ver funil de ${s.name}`} onClick={() => openPage(s.id, "funil")}><Kanban className="h-3.5 w-3.5" /> Funil</Button>
              <Button size="sm" variant="outline" aria-label={`Redefinir senha de ${s.name}`} onClick={() => setResetFor({ id: s.id, name: s.name })}><KeyRound className="h-3.5 w-3.5" /> Senha</Button>
              <Button size="sm" variant="outline" disabled={!s.has_owner_code} aria-label={`Ver dashboard de ${s.name}`} onClick={() => openPage(s.id, "dashboard")}><LayoutDashboard className="h-3.5 w-3.5" /> Dashboard</Button>
            </div>
          </li>
        ))}
      </ul>
      <AlertDialog open={!!resetFor} onOpenChange={(o) => { if (!o) setResetFor(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Redefinir a senha de {resetFor?.name}?</AlertDialogTitle>
            <AlertDialogDescription>A senha volta para a inicial e a pessoa cria uma nova no próximo acesso.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction disabled={reset.isPending} onClick={(e) => { e.preventDefault(); if (resetFor) reset.mutate(resetFor.id); }}>Redefinir senha</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default CrmSellers;
