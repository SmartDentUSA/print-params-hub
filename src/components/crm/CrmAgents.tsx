import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Bot, GitBranch, Info, Loader2, MessageSquare, Plus, Repeat, Save, SlidersHorizontal, Sparkles, Trash2, User, Wrench, BookOpen } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { crmCall } from "@/lib/crm/api";
import { formatDateTime } from "@/lib/crm/format";
import { agentProblems, applyChanges, toDraft, type AgentDraft, type BuilderField, type CrmAgent, type CrmAgentList } from "@/lib/crm/agents";
import { AgentBuilderChat, AgentChangesPanel, AgentTestChat, emptyBuilder, useBuilder, type BuilderState } from "./CrmAgentChats";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FollowupTab, InstancesCard, ProfileTab, SettingsTab, ToolsTab, TrainingTab } from "./CrmAgentTabs";
import { FlowsTab } from "./CrmAgentFlows";

/** Dados pedidos ao adicionar um agente: nomes e instâncias; o resto começa nos padrões, uma configuração nova por agente. */
type AgentSeed = Pick<AgentDraft, "name" | "assistant_name" | "instance_ids">;

const TABS = [
  { id: "construtor", label: "Construtor", icon: Sparkles },
  { id: "perfil", label: "Perfil", icon: User },
  { id: "treinamento", label: "Treinamento", icon: BookOpen },
  { id: "configuracoes", label: "Configurações", icon: SlidersHorizontal },
  { id: "ferramentas", label: "Ferramentas", icon: Wrench },
  { id: "followup", label: "Follow-up", icon: Repeat },
  { id: "fluxos", label: "Fluxos", icon: GitBranch },
] as const;
type TabId = typeof TABS[number]["id"];
const IMPROVE = "Melhore e organize as instruções atuais, sem mudar o sentido e sem inventar informações. Altere somente o campo instructions.";

/** Agentes do CRM (só administrador). O agente ativo atende os contatos das instâncias selecionadas (função `crm-agent-reply`). */
export function CrmAgents() {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = params.get("crm_agent");
  const open = (id: string | null) => setParams((prev) => { const n = new URLSearchParams(prev); if (id === "novo") n.delete("crm_agent_tab"); if (id) n.set("crm_agent", id); else { n.delete("crm_agent"); n.delete("crm_agent_tab"); } return n; }, { replace: true });
  const q = useQuery({ queryKey: ["crm-agents"], queryFn: () => crmCall<CrmAgentList>("agent_list"), staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: "always", refetchInterval: 30_000 });
  const [removing, setRemoving] = useState<CrmAgent | null>(null);
  const [adding, setAdding] = useState(false);
  const [seed, setSeed] = useState<AgentSeed | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => crmCall("agent_delete", { id }),
    onSuccess: () => { toast.success("Agente excluído"); setRemoving(null); qc.invalidateQueries({ queryKey: ["crm-agents"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.isLoading) return <div className="flex h-64 items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !q.data) {
    return (
      <div className="mx-auto max-w-md rounded-xl border bg-card p-6 text-center">
        <p className="font-medium">Não foi possível abrir os agentes</p>
        <p className="mt-1 text-sm text-muted-foreground">{(q.error as Error)?.message}</p>
        <Button variant="outline" className="mt-4" onClick={() => q.refetch()}>Tentar novamente</Button>
      </div>
    );
  }
  const meta = q.data;
  // Sem escolha na URL, a aba já abre nas configurações: o único agente, ou um novo quando não há nenhum. "lista" mantém a lista.
  const auto = selected ? null : meta.agents.length === 1 ? meta.agents[0] : null;
  const current = auto ?? (selected && selected !== "novo" ? meta.agents.find((a) => a.id === selected) ?? null : null);
  if (selected === "novo" || current || (!selected && meta.agents.length === 0)) {
    return (<>
      <AgentEditor key={current?.id ?? `novo-${JSON.stringify(seed)}`} meta={meta} saved={current} seed={current ? null : seed} onBack={() => open("lista")}
        onOpen={(id) => open(id)} onAdd={() => setAdding(true)}
        onSaved={(a) => { qc.invalidateQueries({ queryKey: ["crm-agents"] }); if (!current) { setSeed(null); open(a.id); } }} />
      <AddAgentDialog open={adding} meta={meta} onClose={() => setAdding(false)} onCreate={(s) => { setSeed(s); setAdding(false); open("novo"); }} />
    </>);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Agentes</h1>
          <p className="text-sm text-muted-foreground">Agentes de IA do CRM: perfil, treinamento, configurações, ferramentas e follow-up.</p>
        </div>
        <Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Adicionar agente</Button>
      </div>
      <PhaseNote />
      {meta.agents.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed py-16 text-center">
          <div className="rounded-xl bg-muted p-3"><Bot className="h-5 w-5 text-muted-foreground" /></div>
          <p className="font-medium">Nenhum agente cadastrado</p>
          <p className="max-w-sm text-sm text-muted-foreground">Crie o primeiro: dê um nome, escreva as instruções e teste a conversa ao lado.</p>
        </div>
      ) : (
        <ul aria-label="Agentes" className="grid gap-3 lg:grid-cols-2">
          {meta.agents.map((a) => (
            <li key={a.id} className="flex items-start gap-3 rounded-xl border bg-card p-4">
              <button type="button" onClick={() => open(a.id)} className="flex min-w-0 flex-1 items-start gap-3 text-left">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{(a.assistant_name || a.name).slice(0, 2).toUpperCase()}</span>
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">{a.name}
                    <span className={cn("h-2 w-2 rounded-full", a.is_active ? "bg-emerald-500" : "bg-muted-foreground/40")} aria-label={a.is_active ? "Ativo" : "Inativo"} />
                    {a.is_default && <span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">Padrão</span>}
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">{a.personality || "Sem personalidade definida"}</span>
                  <span className="mt-2 block text-[11px] text-muted-foreground">Atualizado em {formatDateTime(a.updated_at)}{a.created_by_name ? ` · criado por ${a.created_by_name}` : ""}</span>
                </span>
              </button>
              <Button size="icon" variant="ghost" aria-label={`Excluir ${a.name}`} className="text-destructive" onClick={() => setRemoving(a)}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
      )}
      <AddAgentDialog open={adding} meta={meta} onClose={() => setAdding(false)} onCreate={(s) => { setSeed(s); setAdding(false); open("novo"); }} />
      <AlertDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Excluir o agente {removing?.name}?</AlertDialogTitle><AlertDialogDescription>Toda a configuração dele é apagada. Esta ação não pode ser desfeita.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancelar</AlertDialogCancel><AlertDialogAction disabled={remove.isPending} onClick={() => removing && remove.mutate(removing.id)}>Excluir</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AddAgentDialog({ open, meta, onClose, onCreate }: { open: boolean; meta: CrmAgentList; onClose: () => void; onCreate: (s: AgentSeed) => void }) {
  const empty: AgentSeed = { name: "", assistant_name: "", instance_ids: [] };
  const [s, setS] = useState<AgentSeed>(empty);
  useEffect(() => { if (open) setS(empty); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [open]);
  const taken = meta.agents.some((a) => a.name.trim().toLowerCase() === s.name.trim().toLowerCase());
  const ok = !!s.name.trim() && !!s.assistant_name.trim() && !taken;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Adicionar agente</DialogTitle>
          <DialogDescription>Escolha a instância e dê um nome. O agente nasce com uma configuração nova, separada dos outros.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <label className="block text-xs font-medium">Nome do agente no sistema
            <Input className="mt-1" maxLength={120} placeholder="Ex.: Agente CS" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} /></label>
          {taken && <p className="text-xs text-destructive">Já existe um agente com esse nome.</p>}
          <label className="block text-xs font-medium">Nome do assistente (como a IA se apresenta)
            <Input className="mt-1" maxLength={120} value={s.assistant_name} onChange={(e) => setS({ ...s, assistant_name: e.target.value })} /></label>
          <InstancesCard draft={{ instance_ids: s.instance_ids, id: null }} meta={meta} set={(p) => setS({ ...s, instance_ids: p.instance_ids ?? [] })} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button disabled={!ok} onClick={() => onCreate({ ...s, name: s.name.trim(), assistant_name: s.assistant_name.trim() })}>Criar configuração</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const PhaseNote = () => (
  <p role="note" className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Agente ativo responde sozinho os contatos das instâncias selecionadas: lê imagens, transcreve áudios e respeita o horário de atendimento. Quando uma pessoa responde pelo celular, a IA para naquele contato por 12 horas. Os fluxos são seguidos na conversa: o agente envia link da loja, cupom e grupo, e ao passar para o time comercial cria o lead pela mesma regra dos simuladores de WhatsApp. Ferramentas de status e tags e o follow-up ainda ficam só salvos.
  </p>
);

function AgentEditor({ meta, saved, seed, onBack, onSaved, onOpen, onAdd }: { meta: CrmAgentList; saved: CrmAgent | null; seed: AgentSeed | null; onBack: () => void; onSaved: (a: CrmAgent) => void; onOpen: (id: string) => void; onAdd: () => void }) {
  const [params, setParams] = useSearchParams();
  const wanted = params.get("crm_agent_tab");
  const tab: TabId = TABS.some((t) => t.id === wanted) ? (wanted as TabId) : saved ? "construtor" : "perfil";
  const setTab = (id: TabId) => setParams((prev) => { const n = new URLSearchParams(prev); n.set("crm_agent_tab", id); return n; }, { replace: true });

  const initial = useMemo(() => toDraft(saved, meta.defaults), [saved, meta.defaults]);
  // O que veio de "Adicionar agente" entra como alteração pendente, para poder salvar em seguida.
  const [draft, setDraft] = useState<AgentDraft>(() => (seed ? { ...initial, ...seed } : initial));
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const set = (patch: Partial<AgentDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const dirty = JSON.stringify(draft) !== baseline;
  const problems = agentProblems(draft);
  const [autosave, setAutosave] = useState(false);
  const [showTest, setShowTest] = useState(true);
  const [side, setSide] = useState<"mudancas" | "testar">("mudancas");
  const [builder, setBuilder] = useState<BuilderState>(emptyBuilder);
  const { send, busy } = useBuilder(draft, builder, setBuilder);

  const save = useMutation({
    mutationFn: (d: AgentDraft) => crmCall<{ agent: CrmAgent }>("agent_save", d as unknown as Record<string, unknown>),
    onSuccess: ({ agent }, sent) => {
      // Mantém o que foi digitado durante o salvamento; só o que foi enviado deixa de estar pendente.
      setBaseline(JSON.stringify({ ...sent, id: agent.id }));
      setDraft((d) => ({ ...d, id: agent.id }));
      if (!autosave) toast.success("Agente salvo");
      onSaved(agent);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const canSave = dirty && problems.length === 0 && !save.isPending;
  useEffect(() => {
    if (!autosave || !canSave || !draft.id) return;
    const t = setTimeout(() => save.mutate(draft), 1500);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autosave, canSave, draft]);

  const apply = (fields: BuilderField[]) => {
    setDraft((d) => applyChanges(d, Object.fromEntries(fields.map((f) => [f, builder.changes[f]]))));
    setBuilder((s) => ({ ...s, changes: Object.fromEntries(Object.entries(s.changes).filter(([k]) => !fields.includes(k as BuilderField))) }));
    toast.success("Mudança aplicada. Salve para valer.");
  };
  const discard = (f: BuilderField) => setBuilder((s) => ({ ...s, changes: Object.fromEntries(Object.entries(s.changes).filter(([k]) => k !== f)) }));
  const improve = () => { send(IMPROVE); setSide("mudancas"); setTab("construtor"); };
  const props = { draft, set, meta };
  const pending = Object.keys(builder.changes).length;
  const leave = (go: () => void) => { if (!dirty || window.confirm("Há alterações não salvas neste agente. Sair mesmo assim?")) go(); };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => leave(onBack)} className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" /> Agentes</button>
            {meta.agents.length > 0 && (
              <Select value={saved?.id ?? ""} onValueChange={(id) => id !== saved?.id && leave(() => onOpen(id))}>
                <SelectTrigger aria-label="Trocar de agente" className="h-8 w-56 text-xs"><SelectValue placeholder="Novo agente (não salvo)" /></SelectTrigger>
                <SelectContent>{meta.agents.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
              </Select>
            )}
            <Button size="sm" variant="outline" className="h-8" onClick={() => leave(onAdd)}><Plus className="h-3.5 w-3.5" /> Adicionar agente</Button>
          </div>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-bold tracking-tight">
            {draft.name || "Novo agente"}
            <span className={cn("h-2 w-2 rounded-full", draft.is_active ? "bg-emerald-500" : "bg-muted-foreground/40")} />
            {draft.is_default && <span className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">Padrão</span>}
          </h1>
          <p className="text-sm text-muted-foreground">Visão geral do agente, perfil, treinamento, configurações, ferramentas e follow-up.</p>
        </div>
        <label className="flex items-center gap-2 text-sm">Padrão <Switch aria-label="Agente padrão" checked={draft.is_default} onCheckedChange={(is_default) => set({ is_default })} /></label>
        <label className="flex items-center gap-2 text-sm">Ativo <Switch aria-label="Agente ativo" checked={draft.is_active} onCheckedChange={(is_active) => set({ is_active })} /></label>
        <label className="flex items-center gap-2 text-sm" title={draft.id ? undefined : "Salve o agente uma vez para ligar o salvamento automático"}>Salvar automaticamente
          <Switch aria-label="Salvar automaticamente" disabled={!draft.id} checked={autosave} onCheckedChange={setAutosave} /></label>
        <Button disabled={!canSave} onClick={() => save.mutate(draft)}>{save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar Alterações</Button>
      </div>
      {dirty && problems.length > 0 && <ul aria-label="Pendências para salvar" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <PhaseNote />

      <div role="tablist" aria-label="Configuração do agente" className="flex gap-1 overflow-x-auto border-b">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={cn("-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              tab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
      </div>

      <div className={cn("grid items-start gap-4", (showTest || tab === "construtor") && "xl:grid-cols-[minmax(0,1.6fr)_minmax(20rem,1fr)]")}>
        <div className="min-w-0">
          {tab === "construtor" && <AgentBuilderChat state={builder} send={send} busy={busy} />}
          {tab === "perfil" && <ProfileTab {...props} />}
          {tab === "treinamento" && <TrainingTab {...props} onImprove={improve} improving={busy} />}
          {tab === "configuracoes" && <SettingsTab {...props} />}
          {tab === "ferramentas" && <ToolsTab {...props} />}
          {tab === "followup" && <FollowupTab {...props} />}
          {tab === "fluxos" && <FlowsTab {...props} />}
        </div>
        {tab === "construtor" ? (
          <aside className="flex h-[36rem] flex-col rounded-xl border bg-card xl:sticky xl:top-4">
            <div role="tablist" aria-label="Painel do Construtor" className="flex gap-1 border-b px-2">
              {([["mudancas", `Mudanças${pending ? ` (${pending})` : ""}`], ["testar", "Testar"]] as const).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={side === id} onClick={() => setSide(id)}
                  className={cn("-mb-px border-b-2 px-3 py-2 text-sm font-medium", side === id ? "border-primary text-foreground" : "border-transparent text-muted-foreground")}>{label}</button>
              ))}
            </div>
            {side === "mudancas" ? <AgentChangesPanel changes={builder.changes} previews={builder.previews} onApply={apply} onDiscard={discard} /> : <AgentTestChat bare draft={draft} />}
          </aside>
        ) : showTest ? (
          <aside className="flex h-[36rem] flex-col xl:sticky xl:top-4"><AgentTestChat draft={draft} onClose={() => setShowTest(false)} /></aside>
        ) : null}
      </div>
      {!showTest && tab !== "construtor" && (
        <Button variant="outline" className="fixed bottom-6 right-6 shadow-lg" onClick={() => setShowTest(true)}><MessageSquare className="h-4 w-4" /> Testar agente</Button>
      )}
    </div>
  );
}

export default CrmAgents;
