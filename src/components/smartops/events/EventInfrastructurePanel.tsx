import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2, Network, Wrench, Save } from "lucide-react";
import { toast } from "sonner";
import {
  EVENT_PHASES, FORM_PURPOSE_LABELS, MANUAL_STATE_OPTIONS, PHASE_STATUS, RESOURCE_LABELS, RESOURCE_STATES, RESULT_LABELS,
  formatBudget, isValidEventSlug, linesToList, listToLines, normalizeEventSlug, parseBudget, type ResourceState,
} from "@/lib/eventInfrastructure";

type Resource = {
  key: string; state: ResourceState; detected: string; detail: string | null;
  manual_state: string | null; manual_note: string | null; manual_by: string | null; manual_at: string | null; last_error: string | null;
};
type Infra = { event: { id: string; name: string; slug: string | null; event_type: string | null }; applicable_forms: string[]; resources: Resource[] };
type Phase = { id: string; phase_key: string; position: number; status: string; owners: string[]; due_date: string | null; pending_items: string[]; notes: string | null; updated_at: string };
type Planning = { objectives: string | null; budget_amount: number | null; budget_currency: string | null; owners: string[]; schedule: string[]; resource_settings: Record<string, any> };

const db = supabase as any;
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

async function callInfra(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("event-infrastructure", { body });
  if (error) {
    let message = error.message;
    try { const ctx = await (error as any).context?.json?.(); if (ctx?.error && typeof ctx.error === "string") message = ctx.error; } catch { /* mantém a mensagem */ }
    throw new Error(message);
  }
  if ((data as any)?.ok === false) throw new Error(String((data as any).error || "Não foi possível concluir"));
  return data as any;
}

/** Painel administrativo da infraestrutura de um evento: recursos, fases, planejamento e registro. */
export function EventInfrastructureButton({ eventId, eventName, onSlugChanged }: { eventId: string; eventName: string; onSlugChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" title="Infraestrutura do evento" aria-label={`Infraestrutura do evento ${eventName}`} onClick={() => setOpen(true)}>
        <Network className="w-4 h-4" />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Infraestrutura do evento</DialogTitle>
            <DialogDescription>{eventName}</DialogDescription>
          </DialogHeader>
          {open && <PanelBody eventId={eventId} onSlugChanged={onSlugChanged} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function PanelBody({ eventId, onSlugChanged }: { eventId: string; onSlugChanged?: () => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [lastRun, setLastRun] = useState<any | null>(null);

  const infra = useQuery({ queryKey: ["event-infra", eventId], queryFn: async () => (await callInfra({ action: "get", event_id: eventId })).infrastructure as Infra });
  const phases = useQuery({
    queryKey: ["event-phases", eventId],
    queryFn: async () => {
      const { data, error } = await db.from("smartops_event_phases").select("id, phase_key, position, status, owners, due_date, pending_items, notes, updated_at").eq("event_id", eventId).order("position");
      if (error) throw error;
      return (data ?? []) as Phase[];
    },
  });
  const planning = useQuery({
    queryKey: ["event-planning", eventId],
    queryFn: async () => {
      const { data, error } = await db.from("smartops_event_planning").select("objectives, budget_amount, budget_currency, owners, schedule, resource_settings").eq("event_id", eventId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as Planning | null;
    },
  });
  const log = useQuery({
    queryKey: ["event-provisioning-log", eventId],
    queryFn: async () => {
      const { data, error } = await db.from("smartops_event_provisioning_log").select("id, resource_key, action, result, detail, error, executed_by_email, created_at").eq("event_id", eventId).order("created_at", { ascending: false }).limit(100);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });
  const history = useQuery({
    queryKey: ["event-phase-history", eventId],
    queryFn: async () => {
      const { data, error } = await db.from("smartops_event_phase_history").select("id, phase_key, change_type, old_values, new_values, changed_by_email, changed_at").eq("event_id", eventId).eq("change_type", "alterada").order("changed_at", { ascending: false }).limit(50);
      if (error) throw error;
      return (data ?? []) as any[];
    },
  });

  const refreshAll = () => {
    for (const k of ["event-infra", "event-phases", "event-planning", "event-provisioning-log", "event-phase-history"]) qc.invalidateQueries({ queryKey: [k, eventId] });
  };

  const complete = async () => {
    setBusy(true);
    try {
      const r = await callInfra({ action: "complete", event_id: eventId });
      setLastRun(r);
      const s = r.summary;
      if (s.errors > 0) toast.error(`${s.errors} item(ns) com erro. Veja o registro e tente de novo: só o que falta é refeito.`);
      else if (s.created > 0) toast.success(`${s.created} item(ns) criado(s); ${s.skipped} já existia(m).`);
      else toast.success("Nada a criar: a estrutura já estava completa.");
      refreshAll();
      onSlugChanged?.();
    } catch (e: any) {
      toast.error(e?.message || "Não foi possível completar a estrutura");
    } finally {
      setBusy(false);
    }
  };

  const setState = async (resource: string, value: string) => {
    try {
      const r = await callInfra({ action: "set_state", event_id: eventId, resource, state: value === "auto" ? null : value });
      qc.setQueryData(["event-infra", eventId], r.infrastructure);
      qc.invalidateQueries({ queryKey: ["event-provisioning-log", eventId] });
    } catch (e: any) {
      toast.error(e?.message || "Não foi possível alterar a situação");
    }
  };

  if (infra.isLoading) return <div className="flex items-center gap-2 text-sm text-muted-foreground py-8"><Loader2 className="w-4 h-4 animate-spin" /> Carregando…</div>;
  if (infra.isError || !infra.data) return <p className="text-sm text-destructive py-6">{(infra.error as Error)?.message || "Não foi possível carregar a infraestrutura."}</p>;

  const data = infra.data;
  return (
    <div className="space-y-4">
      <SlugEditor eventId={eventId} slug={data.event.slug} onSaved={() => { refreshAll(); onSlugChanged?.(); }} />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
        <p className="text-sm text-muted-foreground max-w-xl">
          Cria somente o que estiver faltando (endereço, fases, planejamento em branco, formulários aplicáveis e pasta do Drive). Nada existente é duplicado ou sobrescrito.
        </p>
        <Button onClick={complete} disabled={busy}>
          {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Wrench className="w-4 h-4 mr-2" />}
          Completar estrutura
        </Button>
      </div>
      {lastRun && (
        <p className="text-xs text-muted-foreground" role="status">
          Última execução: {lastRun.summary.created} criado(s), {lastRun.summary.skipped} já existente(s), {lastRun.summary.pending} pendente(s), {lastRun.summary.errors} erro(s).
        </p>
      )}

      <Tabs defaultValue="recursos">
        <TabsList>
          <TabsTrigger value="recursos">Recursos</TabsTrigger>
          <TabsTrigger value="fases">Fases</TabsTrigger>
          <TabsTrigger value="planejamento">Planejamento</TabsTrigger>
          <TabsTrigger value="registro">Registro</TabsTrigger>
        </TabsList>

        <TabsContent value="recursos">
          <ul className="divide-y rounded-md border">
            {data.resources.map((r) => (
              <li key={r.key} className="flex flex-wrap items-center gap-3 p-3" data-testid={`resource-${r.key}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{RESOURCE_LABELS[r.key] ?? r.key}</span>
                    <Badge variant="outline" className={RESOURCE_STATES[r.state]?.className}>{RESOURCE_STATES[r.state]?.label ?? r.state}</Badge>
                  </div>
                  <p className="text-xs text-muted-foreground break-words">{r.state === "erro" && r.last_error ? r.last_error : r.detail}</p>
                  {r.manual_state && r.manual_by && (
                    <p className="text-[11px] text-muted-foreground">Marcado por {r.manual_by}{r.manual_at ? ` em ${fmtDateTime(r.manual_at)}` : ""}</p>
                  )}
                </div>
                <Select value={r.manual_state ?? "auto"} onValueChange={(v) => setState(r.key, v)}>
                  <SelectTrigger className="w-40 h-8 text-xs" aria-label={`Situação de ${RESOURCE_LABELS[r.key] ?? r.key}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {MANUAL_STATE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            "Configurado", "Pendente" e "Erro" são detectados pelo sistema. "Em validação" e "Homologado" só valem quando uma pessoa marca, e voltam a "Pendente" se o recurso deixar de existir.
          </p>
        </TabsContent>

        <TabsContent value="fases">
          {phases.isLoading ? <p className="text-sm text-muted-foreground">Carregando…</p>
            : (phases.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">As fases ainda não foram criadas. Use "Completar estrutura".</p>
            : <div className="space-y-2">{(phases.data ?? []).map((p) => <PhaseRow key={p.id} phase={p} onSaved={refreshAll} />)}</div>}
          {(history.data ?? []).length > 0 && (
            <details className="mt-3 rounded-md border p-3">
              <summary className="text-sm font-medium cursor-pointer">Histórico de alterações ({history.data!.length})</summary>
              <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                {history.data!.map((h) => (
                  <li key={h.id}>
                    {fmtDateTime(h.changed_at)} — {EVENT_PHASES.find((p) => p.key === h.phase_key)?.label ?? h.phase_key}: {PHASE_STATUS.find((s) => s.value === h.old_values?.status)?.label} → {PHASE_STATUS.find((s) => s.value === h.new_values?.status)?.label}
                    {h.changed_by_email ? ` (${h.changed_by_email})` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </TabsContent>

        <TabsContent value="planejamento">
          {planning.isLoading ? <p className="text-sm text-muted-foreground">Carregando…</p>
            : <PlanningForm eventId={eventId} planning={planning.data ?? null} eventType={data.event.event_type} onSaved={refreshAll} />}
        </TabsContent>

        <TabsContent value="registro">
          {(log.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Nenhuma operação registrada.</p> : (
            <div className="overflow-x-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-left">
                  <tr><th className="p-2">Quando</th><th className="p-2">Recurso</th><th className="p-2">Resultado</th><th className="p-2">Detalhe</th><th className="p-2">Responsável</th></tr>
                </thead>
                <tbody>
                  {log.data!.map((l) => (
                    <tr key={l.id} className="border-t align-top">
                      <td className="p-2 whitespace-nowrap">{fmtDateTime(l.created_at)}</td>
                      <td className="p-2">{RESOURCE_LABELS[l.resource_key] ?? l.resource_key}</td>
                      <td className="p-2">{RESULT_LABELS[l.result] ?? l.result}</td>
                      <td className="p-2 break-words">{l.error || l.detail || "—"}</td>
                      <td className="p-2">{l.executed_by_email || "Sistema"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

function SlugEditor({ eventId, slug, onSaved }: { eventId: string; slug: string | null; onSaved: () => void }) {
  const [value, setValue] = useState(slug ?? "");
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(slug ?? ""), [slug]);
  const candidate = normalizeEventSlug(value);
  const changed = candidate !== (slug ?? "");

  const save = async () => {
    if (!isValidEventSlug(candidate)) { toast.error("Use apenas letras minúsculas, números e hífens."); return; }
    setSaving(true);
    const { error } = await db.from("smartops_events").update({ slug: candidate }).eq("id", eventId);
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Endereço do evento atualizado");
    onSaved();
  };

  return (
    <div className="rounded-md border p-3 space-y-2">
      <Label htmlFor="event-slug">Endereço público do evento</Label>
      <div className="flex gap-2">
        <Input id="event-slug" value={value} onChange={(e) => setValue(e.target.value)} placeholder="Gerado ao completar a estrutura" />
        <Button variant="outline" onClick={save} disabled={!changed || saving || !candidate}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span className="ml-2">Salvar</span>
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {changed && candidate ? `Será salvo como: ${candidate}. ` : ""}
        {slug ? "Ao trocar, o endereço anterior fica registrado, mas a TV e a agenda pública passam a abrir só pelo novo endereço ou pelo código do evento." : "Sem endereço, a TV e a agenda abrem pelo código do evento."}
      </p>
    </div>
  );
}

function PhaseRow({ phase, onSaved }: { phase: Phase; onSaved: () => void }) {
  const label = EVENT_PHASES.find((p) => p.key === phase.phase_key)?.label ?? phase.phase_key;
  const [status, setStatus] = useState(phase.status);
  const [owners, setOwners] = useState(listToLines(phase.owners));
  const [due, setDue] = useState(phase.due_date ?? "");
  const [pending, setPending] = useState(listToLines(phase.pending_items));
  const [notes, setNotes] = useState(phase.notes ?? "");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setStatus(phase.status); setOwners(listToLines(phase.owners)); setDue(phase.due_date ?? ""); setPending(listToLines(phase.pending_items)); setNotes(phase.notes ?? "");
  }, [phase.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    setSaving(true);
    const { data, error } = await db.from("smartops_event_phases")
      .update({ status, owners: linesToList(owners), due_date: due || null, pending_items: linesToList(pending), notes: notes.trim() || null })
      .eq("id", phase.id).eq("updated_at", phase.updated_at).select("id");
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    if (!data?.length) { toast.error("Esta fase foi alterada por outra pessoa. Recarregando."); onSaved(); return; }
    toast.success(`Fase "${label}" salva`);
    onSaved();
  };

  return (
    <details className="rounded-md border p-3" data-testid={`phase-${phase.phase_key}`}>
      <summary className="flex cursor-pointer items-center gap-2 text-sm">
        <span className="font-medium">{phase.position}. {label}</span>
        <Badge variant="outline">{PHASE_STATUS.find((s) => s.value === phase.status)?.label ?? phase.status}</Badge>
        {phase.due_date && <span className="text-xs text-muted-foreground">Prazo: {phase.due_date.split("-").reverse().join("/")}</span>}
        {phase.pending_items.length > 0 && <span className="text-xs text-muted-foreground">{phase.pending_items.length} pendência(s)</span>}
      </summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label>Situação</Label>
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger aria-label={`Situação da fase ${label}`}><SelectValue /></SelectTrigger>
            <SelectContent>{PHASE_STATUS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`due-${phase.id}`}>Prazo</Label>
          <Input id={`due-${phase.id}`} type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`own-${phase.id}`}>Responsáveis (um por linha)</Label>
          <Textarea id={`own-${phase.id}`} rows={2} value={owners} onChange={(e) => setOwners(e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`pen-${phase.id}`}>Pendências (uma por linha)</Label>
          <Textarea id={`pen-${phase.id}`} rows={2} value={pending} onChange={(e) => setPending(e.target.value)} />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor={`not-${phase.id}`}>Observações</Label>
          <Textarea id={`not-${phase.id}`} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="sm" onClick={save} disabled={saving}>{saving ? "Salvando…" : "Salvar fase"}</Button>
      </div>
    </details>
  );
}

function PlanningForm({ eventId, planning, eventType, onSaved }: { eventId: string; planning: Planning | null; eventType: string | null; onSaved: () => void }) {
  const [objectives, setObjectives] = useState(planning?.objectives ?? "");
  const [budget, setBudget] = useState(formatBudget(planning?.budget_amount));
  const [currency, setCurrency] = useState(planning?.budget_currency ?? "");
  const [owners, setOwners] = useState(listToLines(planning?.owners));
  const [schedule, setSchedule] = useState(listToLines(planning?.schedule));
  const [settings, setSettings] = useState<Record<string, any>>(planning?.resource_settings ?? {});
  const [saving, setSaving] = useState(false);

  const purposes = eventType === "campanha_promocional" ? ["distribuicao"] : ["feira_evento", "kol_expansao", "distribuicao"];
  const formOn = (p: string) => settings?.forms?.[p] !== false;

  const save = async () => {
    const amount = parseBudget(budget);
    if (budget.trim() && amount == null) { toast.error("Orçamento inválido. Exemplo: 12.500,00"); return; }
    setSaving(true);
    const { error } = await db.from("smartops_event_planning").upsert({
      event_id: eventId, objectives: objectives.trim() || null, budget_amount: amount,
      budget_currency: amount == null ? null : (currency || "BRL"),
      owners: linesToList(owners), schedule: linesToList(schedule), resource_settings: settings,
    }, { onConflict: "event_id" });
    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Planejamento salvo");
    onSaved();
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="plan-objectives">Objetivos</Label>
        <Textarea id="plan-objectives" rows={3} value={objectives} onChange={(e) => setObjectives(e.target.value)} placeholder="Ainda não informado" />
      </div>
      <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
        <div className="space-y-1">
          <Label htmlFor="plan-budget">Orçamento</Label>
          <Input id="plan-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="Ainda não informado" />
        </div>
        <div className="space-y-1">
          <Label>Moeda</Label>
          <Select value={currency || "BRL"} onValueChange={setCurrency}>
            <SelectTrigger aria-label="Moeda do orçamento"><SelectValue /></SelectTrigger>
            <SelectContent>{["BRL", "USD", "EUR"].map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="plan-owners">Responsáveis (um por linha)</Label>
          <Textarea id="plan-owners" rows={3} value={owners} onChange={(e) => setOwners(e.target.value)} placeholder="Ainda não informado" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="plan-schedule">Cronograma (um marco por linha)</Label>
          <Textarea id="plan-schedule" rows={3} value={schedule} onChange={(e) => setSchedule(e.target.value)} placeholder="Ex.: 15/01 — Divulgação da programação" />
        </div>
      </div>
      <div className="rounded-md border p-3 space-y-2">
        <p className="text-sm font-medium">Recursos deste evento</p>
        {purposes.map((p) => (
          <label key={p} className="flex items-center justify-between gap-3 text-sm">
            <span>Formulário: {FORM_PURPOSE_LABELS[p]}</span>
            <Switch checked={formOn(p)} onCheckedChange={(v) => setSettings((s) => ({ ...s, forms: { ...(s?.forms ?? {}), [p]: v } }))} aria-label={`Formulário ${FORM_PURPOSE_LABELS[p]}`} />
          </label>
        ))}
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Comunidade BEYOND DIGITAL</span>
          <Switch checked={settings?.community === true} onCheckedChange={(v) => setSettings((s) => ({ ...s, community: v }))} aria-label="Comunidade BEYOND DIGITAL" />
        </label>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>Brindes e benefícios</span>
          <Switch checked={settings?.benefits === true} onCheckedChange={(v) => setSettings((s) => ({ ...s, benefits: v }))} aria-label="Brindes e benefícios" />
        </label>
        <p className="text-xs text-muted-foreground">Desligar um formulário não apaga o que já existe; apenas deixa de ser exigido e de ser criado.</p>
      </div>
      <div className="flex justify-end">
        <Button onClick={save} disabled={saving}>{saving ? "Salvando…" : "Salvar planejamento"}</Button>
      </div>
    </div>
  );
}
