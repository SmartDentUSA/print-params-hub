import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { crmCall } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";
import { REC_CLASS_LABEL, REC_FIELDS, REC_KIND_INFO, REC_NEXT, REC_STATUS_LABEL, type RiAuto, type RiRec, type RiRecKind } from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";
import { Empty, useRi } from "./RiParts";

const KINDS: RiRecKind[] = ["playbook", "marketing", "knowledge"];

/** Melhoria contínua: sugestões geradas pelas reuniões. Tudo passa por aprovação; nada é publicado ou aplicado sozinho. */
export function LearningView() {
  const qc = useQueryClient();
  const { drill } = useRi();
  const [kind, setKind] = useState<RiRecKind>("playbook");
  const [editing, setEditing] = useState<RiRec | null>(null);
  const list = useQuery({ queryKey: ["crm-ri-recs", kind], queryFn: () => crmCall<{ itens: RiRec[] }>("ri_rec_list", { kind }) });
  const done = () => qc.invalidateQueries({ queryKey: ["crm-ri-recs"] });
  const refresh = useMutation({
    mutationFn: () => crmCall<Record<RiRecKind, { novas: number; atualizadas: number }>>("ri_rec_refresh"),
    onSuccess: (r) => { toast.success(`Listas atualizadas: ${KINDS.map((k) => `${REC_KIND_INFO[k].title.toLowerCase()} ${r[k].novas} novas`).join(" · ")}`); done(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const move = useMutation({ mutationFn: (v: { id: string; status: string }) => crmCall("ri_rec_move", v), onSuccess: done, onError: (e: Error) => toast.error(e.message) });
  const rollback = useMutation({ mutationFn: (id: string) => crmCall("ri_rec_rollback", { id }), onSuccess: () => { toast.success("Versão anterior restaurada"); done(); }, onError: (e: Error) => toast.error(e.message) });
  const info = REC_KIND_INFO[kind], itens = list.data?.itens ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Tipos de recomendação" className="flex gap-1 rounded-lg border bg-muted/40 p-1">
          {KINDS.map((k) => <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("rounded-md px-3 py-1.5 text-sm font-medium", kind === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{REC_KIND_INFO[k].title}</button>)}
        </div>
        <Button variant="outline" size="sm" disabled={refresh.isPending} onClick={() => refresh.mutate()}>{refresh.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Atualizar com as reuniões analisadas</Button>
      </div>
      <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">{info.hint}</p>
      {list.isLoading ? <div className="flex h-32 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        : list.isError ? <Empty>{(list.error as Error).message}</Empty>
        : !itens.length ? <Empty>Nenhum item ainda. As sugestões aparecem depois que reuniões comerciais são analisadas pelo motor atual e você clica em “Atualizar”.</Empty>
        : <ul className="space-y-3">{itens.map((r) => (
          <li key={r.id} className="rounded-xl border bg-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{r.title}</p>
                <p className="text-xs text-muted-foreground">{[r.product, r.profile, `${r.frequency} ${r.frequency === 1 ? "reunião" : "reuniões"}`, `versão ${r.version}`].filter(Boolean).join(" · ")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {r.classification && <span className="rounded-md border bg-muted/40 px-2 py-0.5 text-xs">{REC_CLASS_LABEL[r.classification] ?? r.classification}</span>}
                <span className={cn("rounded-md px-2 py-0.5 text-xs", r.status === "publicada" ? "bg-primary text-primary-foreground" : "border bg-muted/40")}>{REC_STATUS_LABEL[r.status] ?? r.status}</span>
              </div>
            </div>
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">{REC_FIELDS[kind].map(([k, text]) => r.payload[k] ? <div key={k}><dt className="text-xs font-semibold text-muted-foreground">{text}</dt><dd className="text-sm">{String(r.payload[k])}</dd></div> : null)}</dl>
            {kind !== "playbook" && (
              <div className="mt-3">
                <p className="text-xs font-semibold text-muted-foreground">Conteúdo já existente encontrado{r.payload.buscado_em ? ` (busca de ${formatDateTime(String(r.payload.buscado_em))})` : ""}</p>
                {(r.payload.conteudos as RiRec["payload"]["conteudos"])?.length
                  ? <ul className="mt-1 list-disc space-y-0.5 pl-4 text-sm">{(r.payload.conteudos as Array<{ tipo: string; titulo: string }>).map((c, i) => <li key={i}>{c.titulo} <span className="text-xs text-muted-foreground">({c.tipo.replace(/_/g, " ").replace("base tecnica:", "base técnica: ")})</span></li>)}</ul>
                  : <p className="text-sm text-muted-foreground">{r.payload.buscado_em ? "Nada encontrado pelas palavras do tema." : "Busca ainda não feita."}</p>}
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!!r.evidence.length && <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => drill(r.title, r.evidence.map((e) => e.id))}>Ver {r.evidence.length} {r.evidence.length === 1 ? "reunião" : "reuniões"}</button>}
              <span className="flex-1" />
              <Button size="sm" variant="ghost" onClick={() => setEditing(r)}>Editar</Button>
              {r.history.length > 0 && <Button size="sm" variant="ghost" disabled={rollback.isPending} onClick={() => rollback.mutate(r.id)}>Voltar versão</Button>}
              {(REC_NEXT[r.status] ?? []).filter(([to]) => kind === "playbook" || kind === "knowledge" || to !== "publicada").map(([to, text]) => <Button key={to} size="sm" variant={to === "publicada" || to === "aprovada" ? "default" : "outline"} disabled={move.isPending} onClick={() => move.mutate({ id: r.id, status: to })}>{text}</Button>)}
            </div>
            {r.reviewed_by && <p className="mt-2 text-xs text-muted-foreground">Última decisão: {r.reviewed_by}{r.reviewed_at ? ` em ${formatDateTime(r.reviewed_at)}` : ""}</p>}
          </li>
        ))}</ul>}
      {editing && <EditRec rec={editing} kind={kind} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); done(); }} />}
    </div>
  );
}

function EditRec({ rec, kind, onClose, onSaved }: { rec: RiRec; kind: RiRecKind; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(rec.title);
  const [cls, setCls] = useState(rec.classification ?? "");
  const [vals, setVals] = useState<Record<string, string>>(Object.fromEntries(REC_FIELDS[kind].map(([k]) => [k, String(rec.payload[k] ?? "")])));
  const save = useMutation({
    mutationFn: () => crmCall("ri_rec_save", { id: rec.id, title: title.trim(), payload: Object.fromEntries(Object.entries(vals).map(([k, v]) => [k, v.trim() || null])), ...(kind === "marketing" && cls ? { classification: cls } : {}) }),
    onSuccess: () => { toast.success("Edição salva como nova versão em rascunho"); onSaved(); }, onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>Editar recomendação</DialogTitle><DialogDescription>A edição cria a versão {rec.version + 1} em rascunho. Ela só volta a valer depois de aprovada{kind === "marketing" ? "" : " e publicada"}.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1"><Label htmlFor="rec-title">Título</Label><Input id="rec-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          {kind === "marketing" && <div className="space-y-1"><Label>Classificação</Label><Select value={cls} onValueChange={setCls}><SelectTrigger aria-label="Classificação"><SelectValue placeholder="Escolha" /></SelectTrigger><SelectContent>{["existente_suficiente", "precisa_atualizacao", "parcial", "inexistente", "validacao_tecnica"].map((c) => <SelectItem key={c} value={c}>{REC_CLASS_LABEL[c]}</SelectItem>)}</SelectContent></Select></div>}
          {REC_FIELDS[kind].map(([k, text]) => <div key={k} className="space-y-1"><Label htmlFor={`rec-${k}`}>{text}</Label><Textarea id={`rec-${k}`} rows={2} maxLength={2000} value={vals[k]} onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))} /></div>)}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancelar</Button><Button disabled={save.isPending || title.trim().length < 3} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Salvar nova versão</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Reuniões antigas e de outras origens: completa a ficha só com vínculos verificáveis (nunca cria briefing). */
export function RiBackfillButton({ onChanged }: { onChanged: () => void }) {
  const run = useMutation({
    mutationFn: () => crmCall<{ original: number; reconstruida: number; sem_registro: number }>("ri_backfill"),
    onSuccess: (r) => { toast.success(`Fichas completadas: ${r.original} com a ficha original, ${r.reconstruida} reconstruídas pelo histórico, ${r.sem_registro} sem registro de agendamento`); onChanged(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return <Button variant="outline" size="sm" disabled={run.isPending} onClick={() => run.mutate()}>{run.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Completar fichas das reuniões antigas</Button>;
}

const REASON: Record<string, string> = { ok: "Na fila", fragmento: "Trecho curto: não é analisado", ja_tratada: "Já analisada ou em análise", tentativas_esgotadas: "Tentativas esgotadas", aguardando_nova_tentativa: "Aguardando nova tentativa", reuniao_nao_terminou: "Reunião ainda não terminou", origem_manual: "Importação manual" };

/** Chave da análise automática (fica na área de importação e processamento do administrador). */
export function RiAutoCard({ onOpen }: { onOpen: (id: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["crm-ri-auto"], queryFn: () => crmCall<RiAuto>("ri_auto_get") });
  const [limit, setLimit] = useState<string | null>(null);
  const set = useMutation({ mutationFn: (v: { enabled: boolean; daily_limit?: number }) => crmCall<RiAuto>("ri_auto_set", v), onSuccess: (d) => { qc.setQueryData(["crm-ri-auto"], d); toast.success(d.config.enabled ? "Análise automática ligada" : "Análise automática desligada"); }, onError: (e: Error) => toast.error(e.message) });
  const retry = useMutation({ mutationFn: (id: string) => crmCall("ri_auto_retry", { id }), onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-ri-auto"] }), onError: (e: Error) => toast.error(e.message) });
  const d = q.data;
  if (!d) return q.isError ? <p className="text-sm text-destructive">{(q.error as Error).message}</p> : null;
  const value = limit ?? String(d.config.daily_limit);
  return (
    <section aria-label="Análise automática" className="rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">Análise automática</h3>
          <p className="text-xs text-muted-foreground">Quando ligada, cada transcrição completa do Meet que chegar daqui em diante é analisada sozinha, uma por rodada (a cada 15 minutos), pelo mesmo motor do botão “Analisar”. O acervo antigo continua manual.</p>
        </div>
        <Switch aria-label="Ligar análise automática" checked={d.config.enabled} disabled={set.isPending} onCheckedChange={(enabled) => set.mutate({ enabled })} />
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3 text-sm">
        <div className="space-y-1"><Label htmlFor="ri-auto-limit" className="text-xs">Máximo por dia</Label><Input id="ri-auto-limit" type="number" min={1} max={50} className="w-24" value={value} onChange={(e) => setLimit(e.target.value)} onBlur={() => { const n = Math.round(Number(value)); if (n >= 1 && n <= 50 && n !== d.config.daily_limit) set.mutate({ enabled: d.config.enabled, daily_limit: n }); setLimit(null); }} /></div>
        <p className="pb-2 text-xs text-muted-foreground">Hoje: {d.hoje.usadas} de {d.hoje.limite} · {d.prontas} na fila · até {d.config.max_attempts} tentativas por reunião{d.config.updated_by ? ` · alterado por ${d.config.updated_by}` : ""}</p>
      </div>
      {d.config.enabled && !!d.fila.length && (
        <ul className="mt-3 divide-y text-sm">{d.fila.slice(0, 8).map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-2 py-1.5">
            <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => onOpen(f.id)}>{f.title}</button>
            <span className="text-xs text-muted-foreground">{REASON[f.motivo] ?? f.motivo}{f.tentativas ? ` · ${f.tentativas} ${f.tentativas === 1 ? "tentativa" : "tentativas"}` : ""}{f.proxima ? ` · próxima ${formatDateTime(f.proxima)}` : ""}</span>
            {f.motivo === "tentativas_esgotadas" && <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(f.id)}>Tentar de novo</Button>}
            {f.erro && <span className="w-full text-xs text-destructive">{f.erro}</span>}
          </li>
        ))}</ul>
      )}
    </section>
  );
}
