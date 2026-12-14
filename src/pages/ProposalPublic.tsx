import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, MessageCircle, PencilLine, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type CrmPaymentTerms, type CrmParty } from "@/lib/crm/api";
import { formatBRL, formatDateTime, phoneDigits } from "@/lib/crm/format";

import { ProposalDocument } from "@/components/crm/ProposalDocument";

type Decision = "aceitar" | "alterar" | "recusar";
type PublicProposal = {
  version: string; number: string; status: string; created_at: string; valid_until: string | null; expired: boolean; can_answer: boolean;
  client_name: string | null; entity: "pf" | "pj";
  contract: Pick<CrmParty, "document" | "contact_name" | "phone" | "address">;
  items: { name: string; quantity: number; list_price: number; unit_price: number; total: number }[];
  totals: { list_total?: number; discount?: number; payment_discount?: number; subtotal?: number; freight?: number; total?: number };
  payment_terms: CrmPaymentTerms | null; payment_method: string | null; installments: number | null; freight_type: string | null;
  notes: string | null; intro_text: string | null; terms_text: string | null;
  seller: { name: string | null; phone: string | null }; responded_at: string | null; accepted_name: string | null;
};

async function call(body: Record<string, unknown>): Promise<PublicProposal> {
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/crm-proposal-public`, {
    method: "POST",
    headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new Error(data?.error ?? "Não foi possível abrir a proposta agora. Tente de novo em instantes.");
  return data.proposal as PublicProposal;
}

const ANSWERED: Record<string, { title: string; text: string }> = {
  assinada: { title: "Proposta aceita", text: "Recebemos o seu aceite. O seu consultor vai entrar em contato para os próximos passos." },
  alteracao_solicitada: { title: "Alteração solicitada", text: "Recebemos o seu pedido. O seu consultor vai enviar uma proposta atualizada." },
  recusada: { title: "Proposta recusada", text: "Registramos a sua resposta. Se mudar de ideia, fale com o seu consultor." },
  cancelada: { title: "Proposta indisponível", text: "Esta proposta não está mais disponível. Fale com o seu consultor para receber uma nova." },
};
const DIALOG: Record<Decision, { title: string; text: string; confirm: string }> = {
  aceitar: { title: "Aceitar a proposta", text: "Confirme o seu nome completo. O aceite fica registrado com data, hora e endereço de acesso.", confirm: "Confirmar aceite" },
  alterar: { title: "Solicitar alteração", text: "Conte o que você gostaria de mudar: produtos, quantidades, prazo ou forma de pagamento.", confirm: "Enviar pedido" },
  recusar: { title: "Recusar a proposta", text: "Se quiser, conte o motivo. Isso ajuda o seu consultor a entender o que faltou.", confirm: "Confirmar recusa" },
};

/** Preview allows inspecting decisions but never submits a customer response. */
export default function ProposalPublic() {
  const { token = "" } = useParams();
  const [params] = useSearchParams();
  const preview = params.get("preview") === "1";
  const clientUrl = `/proposta/${encodeURIComponent(token)}`;
  const qc = useQueryClient();
  const key = ["proposal-public", token, preview];
  const q = useQuery({ queryKey: key, retry: false, refetchOnWindowFocus: true, staleTime: 0, refetchInterval: 15000, queryFn: () => call({ action: "view", token, preview, refresh: true }) });
  const [decision, setDecision] = useState<Decision | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [agree, setAgree] = useState(false);
  const respond = useMutation({
    mutationFn: (d: Decision) => call({ action: "respond", token, version: q.data?.version, decision: d, name: name.trim() || undefined, note: note.trim() || undefined }),
    onSuccess: (p) => { qc.setQueryData(key, p); setDecision(null); },
    onError: () => { void qc.invalidateQueries({ queryKey: key }); },
  });

  useEffect(() => {
    void call({ action: "view", token, preview }).then((p) => qc.setQueryData(key, p)).catch(() => undefined);
  }, [token, preview, qc]);

  useEffect(() => { setDecision(null); setAgree(false); }, [q.data?.version]);

  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots"; meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    const title = document.title;
    document.title = "Proposta comercial · Smart Dent";
    return () => { meta.remove(); document.title = title; };
  }, []);

  const p = q.data;
  const open = (d: Decision) => { respond.reset(); setNote(""); setAgree(false); setDecision(d); };
  const invalid = decision === "aceitar" ? name.trim().length < 3 || !agree : decision === "alterar" ? note.trim().length < 3 : false;
  const sellerPhone = phoneDigits(p?.seller.phone);
  const answered = p && !p.can_answer ? ANSWERED[p.status] : null;

  return (
    <div className="proposal-public min-h-screen bg-background font-brand-body text-foreground">
      <main className="mx-auto max-w-[826px] space-y-4 px-3 py-6 sm:px-4">
        {preview && <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground"><p>Prévia do vendedor · nenhuma abertura ou resposta será registrada aqui.</p><Button variant="outline" asChild><a href={clientUrl} target="_blank" rel="noopener noreferrer">Abrir link do cliente</a></Button></div>}
        {q.isLoading && <div className="flex items-center justify-center gap-2 py-24 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /> Abrindo a proposta…</div>}
        {q.isError && <div role="alert" className="rounded-2xl border bg-card p-8 text-center"><p className="font-brand-heading text-lg font-semibold">Não foi possível abrir a proposta</p><p className="mt-2 text-sm text-muted-foreground">{(q.error as Error).message}</p></div>}

        {p && (
          <>
            {answered && (
              <section role="status" className="rounded-2xl border bg-card p-5">
                <p className="flex items-center gap-2 font-brand-heading text-lg font-semibold">
                  {p.status === "assinada" ? <CheckCircle2 className="h-5 w-5 text-primary" /> : p.status === "alteracao_solicitada" ? <PencilLine className="h-5 w-5 text-primary" /> : <XCircle className="h-5 w-5 text-muted-foreground" />}
                  {answered.title}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">{answered.text}</p>
                {p.responded_at && <p className="mt-2 text-xs text-muted-foreground">{p.accepted_name ? `Aceita por ${p.accepted_name} em ` : "Respondida em "}{formatDateTime(p.responded_at)}</p>}
              </section>
            )}

            <ProposalDocument proposal={p} />

            {p.can_answer && (
              <section className="rounded-2xl border bg-card p-5">
                <h2 className="font-brand-heading text-base font-semibold">O que você decide?</h2>
                {p.expired && <p className="mt-1 text-sm text-muted-foreground">A validade terminou: você pode pedir uma alteração para receber uma proposta atualizada.</p>}
                <div className="mt-4 grid gap-2 sm:grid-cols-3">
                  <Button size="lg" disabled={p.expired} onClick={() => open("aceitar")}><CheckCircle2 className="h-4 w-4" /> Aceitar proposta</Button>
                  <Button size="lg" variant="outline" onClick={() => open("alterar")}><PencilLine className="h-4 w-4" /> Solicitar alteração</Button>
                  <Button size="lg" variant="outline" onClick={() => open("recusar")}><XCircle className="h-4 w-4" /> Recusar</Button>
                </div>
              </section>
            )}

            {sellerPhone && (
              <p className="text-center text-sm text-muted-foreground">
                Dúvidas? <a className="inline-flex items-center gap-1 font-medium text-primary underline underline-offset-2" href={`https://wa.me/${sellerPhone}`} target="_blank" rel="noopener noreferrer"><MessageCircle className="h-3.5 w-3.5" /> Fale com {p.seller.name ?? "o seu consultor"}</a>
              </p>
            )}
          </>
        )}
        <p className="pb-6 text-center text-xs text-muted-foreground">Smart Dent | Fluxo Digital · smartdent.com.br</p>
      </main>

      <Dialog open={!!decision} onOpenChange={(o) => { if (!o && !respond.isPending) setDecision(null); }}>
        <DialogContent className="proposal-public font-brand-body sm:max-w-md">
          {decision && (
            <>
              <DialogHeader>
                <DialogTitle className="font-brand-heading">{DIALOG[decision].title}</DialogTitle>
                <DialogDescription>{DIALOG[decision].text}</DialogDescription>
              </DialogHeader>
              {preview && <p className="text-sm text-muted-foreground">Esta é a prévia. A resposta deve ser confirmada pelo cliente no link público.</p>}
              <div className="space-y-3">
                {decision === "aceitar" && (
                  <>
                    <div><Label htmlFor="prop-name">Nome completo</Label><Input id="prop-name" autoComplete="name" maxLength={160} value={name} onChange={(e) => setName(e.target.value)} /></div>
                    <label className="flex items-start gap-2 text-sm">
                      <Checkbox className="mt-0.5" checked={agree} onCheckedChange={(v) => setAgree(v === true)} />
                      <span>Li a proposta {p?.number} e aceito os itens, valores e condições, no total de {formatBRL(p?.totals.total ?? 0)}.</span>
                    </label>
                  </>
                )}
                {decision !== "aceitar" && (
                  <div>
                    <Label htmlFor="prop-note">{decision === "alterar" ? "O que você gostaria de alterar?" : "Motivo (opcional)"}</Label>
                    <Textarea id="prop-note" rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
                  </div>
                )}
                {respond.isError && <p role="alert" className="text-sm text-destructive">{(respond.error as Error).message}</p>}
              </div>
              <DialogFooter>
                <Button variant="outline" disabled={respond.isPending} onClick={() => setDecision(null)}>Voltar</Button>
                {preview ? <Button asChild><a href={clientUrl} target="_blank" rel="noopener noreferrer">Abrir link do cliente</a></Button> : <Button disabled={invalid || respond.isPending} onClick={() => respond.mutate(decision)}>
                  {respond.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {DIALOG[decision].confirm}
                </Button>}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
