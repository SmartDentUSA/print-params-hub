import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { crmCall } from "@/lib/crm/api";
import { formatDate, formatDateTime } from "@/lib/crm/format";
import { ATTENDANCE_LABEL, AUDIT_LABEL, HOMOLOG_LABEL, type RiHomolog, type RiHomologLine } from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";
import { Empty } from "./RiParts";

const yes = (v: unknown) => (v ? "Sim" : "Não");
const credits = (c: { creditos: number; minimo: number; maximo: number } | null) => (c ? `≈ ${c.creditos.toLocaleString("pt-BR")} créditos (${c.minimo.toLocaleString("pt-BR")}–${c.maximo.toLocaleString("pt-BR")})` : "—");
const TONE: Record<string, string> = { homologada: "bg-primary text-primary-foreground", reprovada: "bg-destructive text-destructive-foreground", bloqueada: "border border-destructive/50 text-destructive", pendente: "border bg-muted/40" };

/** Painel de homologação: o que está implementado, testado e demonstrado de verdade, sem percentual geral. Só administradores. */
export function HomologView({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["crm-ri-homolog"], queryFn: () => crmCall<RiHomolog>("ri_homolog") });
  const [marking, setMarking] = useState<RiHomologLine | null>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ["crm-ri-homolog"] }); qc.invalidateQueries({ queryKey: ["crm-ri-sdr"] }); };
  const attend = useMutation({ mutationFn: (v: { id: string; state: string }) => crmCall("ri_attendance_set", v), onSuccess: () => { toast.success("Comparecimento registrado"); done(); }, onError: (e: Error) => toast.error(e.message) });
  const flag = useMutation({ mutationFn: (v: { id: string; ativo: boolean }) => crmCall("ri_homolog_flag", v), onSuccess: () => { toast.success("Reunião atualizada"); done(); qc.invalidateQueries({ queryKey: ["crm-ri-overview"] }); }, onError: (e: Error) => toast.error(e.message) });
  if (q.isLoading) return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !q.data) return <Empty>{(q.error as Error)?.message ?? "Não foi possível carregar a homologação."}</Empty>;
  const { matriz, auditoria, comparecimento, fila } = q.data, r = matriz.resumo, sel = auditoria.selecao;
  const areas = [...new Set(matriz.linhas.map((l) => l.area))];
  const picked = new Set([...sel.comerciais, ...(sel.nao_comercial ? [sel.nao_comercial] : [])]);
  return (
    <div className="space-y-6">
      <section aria-label="Situação da homologação" className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold">{matriz.projeto_homologado ? "Todas as funcionalidades foram homologadas" : "Projeto ainda não homologado"}</h2>
        <p className="mt-1 text-xs text-muted-foreground">Uma funcionalidade só conta como homologada quando o critério dela foi demonstrado em operação real e alguém registrou a evidência. Não há percentual geral.</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4 lg:grid-cols-7">
          {[["Funcionalidades", r.total], ["Implementadas", r.implementadas], ["Com teste unitário", r.com_teste_unitario], ["Com teste de integração", r.com_teste_integracao], ["Homologadas", r.homologadas], ["Bloqueadas", r.bloqueadas], ["Pendentes", r.pendentes + r.reprovadas]].map(([t, n]) => <div key={t as string}><dt className="text-xs text-muted-foreground">{t}</dt><dd className="text-xl font-bold tabular-nums">{n}</dd></div>)}
        </dl>
      </section>

      <section aria-label="Matriz de homologação" className="space-y-4">
        {areas.map((area) => (
          <div key={area} className="rounded-xl border bg-card">
            <h3 className="border-b px-4 py-2 text-sm font-semibold">{area}</h3>
            <ul className="divide-y">{matriz.linhas.filter((l) => l.area === area).map((l) => (
              <li key={l.key} className="space-y-1.5 p-4 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-medium">{l.nome}</p>
                  <div className="flex items-center gap-2"><span className={cn("rounded-md px-2 py-0.5 text-xs", TONE[l.operacional])}>{HOMOLOG_LABEL[l.operacional]}</span><Button size="sm" variant="ghost" onClick={() => setMarking(l)}>Registrar</Button></div>
                </div>
                <p className="text-xs text-muted-foreground">Implementada: {yes(l.implementada)} · Teste unitário: {l.unitario ?? "não há"} · Teste de integração: {l.integracao ?? "não feito"}</p>
                <p><span className="text-xs font-semibold text-muted-foreground">Critério de homologação: </span>{l.criterio}</p>
                {l.evidencia && <p><span className="text-xs font-semibold text-muted-foreground">Evidência: </span>{l.evidencia}{l.marcada_por ? ` (${l.marcada_por})` : ""}</p>}
                {l.ultima_execucao && <p className="text-xs text-muted-foreground">Última execução: {formatDateTime(l.ultima_execucao)}</p>}
                {l.erro && <p className="text-xs text-destructive">Erro encontrado: {l.erro}</p>}
                {l.bloqueio && <p className="text-xs text-destructive">Bloqueio: {l.bloqueio}</p>}
                {l.dependencia && <p className="text-xs text-muted-foreground">Depende de: {l.dependencia}</p>}
              </li>
            ))}</ul>
          </div>
        ))}
      </section>

      <section aria-label="Auditoria das transcrições do Meet" className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold">Transcrições do Meet: auditoria e seleção para validação</h2>
        <p className="mt-1 text-xs text-muted-foreground">{sel.comerciais.length} reuniões comerciais completas selecionadas, de {sel.apresentadores} {sel.apresentadores === 1 ? "apresentador" : "apresentadores"}. Custo estimado para analisar as selecionadas: {credits(sel.custo_total)}. {sel.motivo_nao_comercial}</p>
        <p className="mt-1 text-xs text-muted-foreground">{fila.authorized_by ? `Análises autorizadas por ${fila.authorized_by}${fila.authorized_at ? ` em ${formatDateTime(fila.authorized_at)}` : ""}: ${fila.done.length} de ${fila.ids.length} concluídas${Object.keys(fila.failed).length ? `, ${Object.keys(fila.failed).length} com falha` : ""}. Uma reunião por rodada (a cada 15 minutos).` : "Nenhuma análise paga foi autorizada para a homologação. Trechos, transcrições cortadas e cadastros de teste não entram."}</p>
        <ul className="mt-3 divide-y text-sm">{auditoria.reunioes.map((a) => (
          <li key={a.id} className="space-y-1 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <button type="button" className="min-w-0 text-left font-medium hover:underline" onClick={() => onOpen(a.id)}>{a.cliente ?? "Cliente não identificado"} · {a.data ? formatDate(a.data) : "sem data"}</button>
              <div className="flex flex-wrap items-center gap-1.5">
                {picked.has(a.id) && <span className="rounded-md bg-primary px-2 py-0.5 text-xs text-primary-foreground">Selecionada</span>}
                {a.homologacao && <span className="rounded-md border px-2 py-0.5 text-xs">Registro de homologação</span>}
                <span className={cn("rounded-md border px-2 py-0.5 text-xs", a.integridade !== "completa" && "border-destructive/50 text-destructive")}>{AUDIT_LABEL[a.integridade] ?? a.integridade}</span>
                <Button size="sm" variant="ghost" disabled={flag.isPending} onClick={() => flag.mutate({ id: a.id, ativo: !a.homologacao })}>{a.homologacao ? "Voltar aos indicadores" : "Marcar como homologação"}</Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{a.caracteres.toLocaleString("pt-BR")} caracteres · Lead: {AUDIT_LABEL[a.lead] ?? a.lead} · Vendedor registrado: {a.vendedor_registrado ?? "—"} ({AUDIT_LABEL[a.vendedor] ?? a.vendedor}{a.apresentador ? `; apresenta ${a.apresentador}` : ""}) · Produto: {a.produto ?? "—"} · Negócio: {AUDIT_LABEL[a.negocio] ?? a.negocio}{a.negocio_situacao ? ` (${a.negocio_situacao})` : ""} · Tipo: {AUDIT_LABEL[a.tipo] ?? a.tipo} · Ficha: {AUDIT_LABEL[a.ficha] ?? a.ficha} · {AUDIT_LABEL[a.analise_atual] ?? a.analise_atual} · Custo: {credits(a.custo_estimado)}</p>
            {!!a.pendencias.length && <ul className="list-disc pl-4 text-xs text-muted-foreground">{a.pendencias.map((p) => <li key={p}>{p}</li>)}</ul>}
          </li>
        ))}</ul>
      </section>

      <section aria-label="Comparecimento às reuniões" className="rounded-xl border bg-card p-4">
        <h2 className="text-sm font-semibold">Comparecimento às reuniões</h2>
        <p className="mt-1 text-xs text-muted-foreground">Cobertura das evidências: {comparecimento.resumo.cobertura_pct == null ? "sem dados" : `${comparecimento.resumo.cobertura_pct}%`} ({comparecimento.resumo.confirmadas} de {comparecimento.resumo.vencidas} reuniões vencidas com situação confirmada). Reunião não verificada nunca conta como falta.</p>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">{Object.entries(comparecimento.resumo.por).map(([k, n]) => <div key={k}><dt className="text-xs text-muted-foreground">{ATTENDANCE_LABEL[k] ?? k}</dt><dd className="text-xl font-bold tabular-nums">{n}</dd></div>)}</dl>
        {!!comparecimento.pendentes.length && (
          <ul className="mt-3 divide-y text-sm">{comparecimento.pendentes.map((m) => (
            <li key={m.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1">{m.titulo}<span className="block text-xs text-muted-foreground">{[m.vendedor, m.inicio ? formatDateTime(m.inicio) : null, ATTENDANCE_LABEL[m.estado], m.confirmado_por ? `confirmado por ${m.confirmado_por}` : null].filter(Boolean).join(" · ")}</span></span>
              {m.estado === "nao_verificada" ? <><Button size="sm" variant="outline" disabled={attend.isPending} onClick={() => attend.mutate({ id: m.id, state: "compareceu" })}>Aconteceu</Button><Button size="sm" variant="outline" disabled={attend.isPending} onClick={() => attend.mutate({ id: m.id, state: "nao_compareceu" })}>Cliente não compareceu</Button></>
                : <Button size="sm" variant="ghost" disabled={attend.isPending} onClick={() => attend.mutate({ id: m.id, state: "limpar" })}>Desfazer confirmação</Button>}
            </li>
          ))}</ul>
        )}
      </section>
      {marking && <MarkDialog line={marking} onClose={() => setMarking(null)} onSaved={() => { setMarking(null); done(); }} />}
    </div>
  );
}

function MarkDialog({ line, onClose, onSaved }: { line: RiHomologLine; onClose: () => void; onSaved: () => void }) {
  const [status, setStatus] = useState<string>(line.operacional === "pendente" ? "homologada" : line.operacional);
  const [text, setText] = useState("");
  const save = useMutation({ mutationFn: () => crmCall("ri_homolog_mark", { key: line.key, status, evidencia: text.trim() }), onSuccess: () => { toast.success("Registro salvo"); onSaved(); }, onError: (e: Error) => toast.error(e.message) });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{line.nome}</DialogTitle><DialogDescription>Critério: {line.criterio}</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label>Situação</Label><Select value={status} onValueChange={setStatus}><SelectTrigger aria-label="Situação"><SelectValue /></SelectTrigger><SelectContent>{["homologada", "reprovada", "bloqueada", "pendente"].map((s) => <SelectItem key={s} value={s}>{HOMOLOG_LABEL[s]}</SelectItem>)}</SelectContent></Select></div>
          <div className="space-y-1"><Label htmlFor="homolog-evidence">Evidência</Label><Textarea id="homolog-evidence" rows={4} maxLength={1000} placeholder="O que foi feito, com qual contato ou reunião, e o que se viu." value={text} onChange={(e) => setText(e.target.value)} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancelar</Button><Button disabled={save.isPending || text.trim().length < 10} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Salvar registro</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
