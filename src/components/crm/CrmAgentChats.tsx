import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, CalendarClock, Check, CircleAlert, CircleCheck, CornerDownLeft, Loader2, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { crmCall } from "@/lib/crm/api";
import { BUILDER_FIELD_LABELS, BUILDER_QUOTA, type AgentDraft, type BuilderChanges, type BuilderField, type BuilderPreviews, type SchedSim, type SchedTraceStep } from "@/lib/crm/agents";

export type ChatMsg = { role: "user" | "assistant"; content: string };

function Bubbles({ messages, busy, empty }: { messages: ChatMsg[]; busy: boolean; empty: React.ReactNode }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages.length, busy]);
  if (!messages.length && !busy) return <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">{empty}</div>;
  return (
    <div className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
      {messages.flatMap((m, i) => m.content.split("\n\n").map((part, j) => (
        <div key={`${i}-${j}`} className={cn("max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm", m.role === "user" ? "ml-auto bg-primary text-primary-foreground" : "bg-muted")}>{part}</div>
      )))}
      {busy && <div className="flex w-fit items-center gap-2 rounded-2xl bg-muted px-3 py-2 text-sm text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Escrevendo…</div>}
      <div ref={end} />
    </div>
  );
}

function Composer({ placeholder, disabled, busy, onSend, label }: { placeholder: string; disabled?: boolean; busy: boolean; onSend: (text: string) => void; label: string }) {
  const [text, setText] = useState("");
  const send = () => { const t = text.trim(); if (!t || busy || disabled) return; setText(""); onSend(t); };
  return (
    <div className="flex items-end gap-2 border-t p-3">
      <Textarea aria-label={label} rows={1} value={text} placeholder={placeholder} disabled={disabled} className="max-h-32 min-h-10 resize-none text-sm"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
      <Button size="icon" aria-label="Enviar" disabled={busy || disabled || !text.trim()} onClick={send}><Send className="h-4 w-4" /></Button>
    </div>
  );
}

/** Painel do agendamento simulado: vendedor e horário do teste, e o que cada ferramenta fez na última execução. */
function SchedulingPanel({ sim, setSim, trace, busy }: { sim: SchedSim; setSim: (s: SchedSim) => void; trace: SchedTraceStep[] | null; busy: boolean }) {
  const sellers = useQuery({ queryKey: ["crm-agent-sim-sellers"], queryFn: () => crmCall<{ sellers: { id: string; name: string }[]; rules_version: string }>("agent_sim_sellers", {}), staleTime: 5 * 60_000 });
  const local = sim.now ? new Date(new Date(sim.now).getTime() - new Date(sim.now).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : "";
  return (
    <details open className="border-b bg-muted/30 text-xs" aria-label="Execução das ferramentas">
      <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 font-medium"><CalendarClock className="h-3.5 w-3.5" /> Execução das ferramentas de agendamento <span className="ml-auto rounded-full border px-2 py-0.5 text-[10px] font-normal text-muted-foreground">Simulação: nada é criado nem enviado</span></summary>
      <div className="space-y-2 px-3 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sim.seller_id ?? "auto"} disabled={busy} onValueChange={(v) => setSim({ ...sim, seller_id: v === "auto" ? null : v, offer: null })}>
            <SelectTrigger aria-label="Vendedor do teste" className="h-8 w-52 text-xs"><SelectValue placeholder="Vendedor do teste" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="auto">Primeiro vendedor ativo</SelectItem>
              {(sellers.data?.sellers ?? []).map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Input type="datetime-local" aria-label="Horário simulado da conversa" value={local} disabled={busy} className="h-8 w-52 text-xs"
            onChange={(e) => setSim({ ...sim, now: e.target.value ? new Date(e.target.value).toISOString() : null, offer: null })} />
          <span className="text-muted-foreground">{sim.now ? "Horário simulado" : "Horário atual"}{sellers.data ? ` · regras ${sellers.data.rules_version}` : ""}</span>
        </div>
        {trace?.length ? (
          <ol aria-label="Passos executados" className="space-y-1">
            {trace.map((t, i) => (
              <li key={i} className="flex gap-2 rounded border bg-background px-2 py-1.5">
                {t.ok ? <CircleCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />}
                <span><span className="font-medium">{t.label}:</span> {t.detail}</span>
              </li>
            ))}
          </ol>
        ) : <p className="text-muted-foreground">Peça uma demonstração na conversa para ver a consulta da agenda, as regras aplicadas e as três opções. A agenda consultada é a real do vendedor, só para leitura.</p>}
      </div>
    </details>
  );
}

/** Chat de teste: conversa com o rascunho da tela (mesmo sem salvar). Não cria reuniões nem envia nada a leads. */
export function AgentTestChat({ draft, onClose, bare }: { draft: AgentDraft; onClose?: () => void; bare?: boolean }) {
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [sim, setSim] = useState<SchedSim>({});
  const [trace, setTrace] = useState<SchedTraceStep[] | null>(null);
  const scheduling = !!draft.settings.scheduling?.enabled;
  const ask = useMutation({
    mutationFn: (history: ChatMsg[]) => crmCall<{ segments: string[]; sim?: SchedSim; trace?: SchedTraceStep[] }>("agent_test", { agent: draft, messages: history.slice(-40), ...(scheduling ? { sim } : {}) }),
    onSuccess: (out) => {
      setMessages((m) => [...m, { role: "assistant", content: out.segments.join("\n\n") }]);
      if (out.sim) setSim(out.sim);
      if (out.trace) setTrace(out.trace);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const send = (text: string) => { const next = [...messages, { role: "user" as const, content: text }]; setMessages(next); ask.mutate(next); };
  const reset = () => { setMessages([]); setTrace(null); setSim((s) => ({ ...s, offer: null })); };
  const initials = (draft.assistant_name || draft.name || "AG").slice(0, 2).toUpperCase();
  return (
    <section aria-label="Teste seu Agente" className={cn("flex min-h-0 flex-1 flex-col", !bare && "rounded-xl border bg-card")}>
      <header className="flex items-center gap-3 border-b p-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">{initials}</div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold">Teste seu Agente</h3>
          <p className="truncate text-xs text-muted-foreground">Converse para validar as respostas. Nada é enviado a leads.</p>
        </div>
        <Button size="icon" variant="ghost" aria-label="Reiniciar conversa de teste" disabled={!messages.length || ask.isPending} onClick={reset}><RotateCcw className="h-4 w-4" /></Button>
        {onClose && <Button size="icon" variant="ghost" aria-label="Fechar teste" onClick={onClose}><X className="h-4 w-4" /></Button>}
      </header>
      {scheduling && <SchedulingPanel sim={sim} setSim={setSim} trace={trace} busy={ask.isPending} />}
      <Bubbles messages={messages} busy={ask.isPending} empty={<><div className="rounded-xl bg-muted p-3"><Bot className="h-5 w-5" /></div>Envie uma mensagem para começar</>} />
      <Composer label="Mensagem de teste" placeholder="Digite uma mensagem..." busy={ask.isPending} onSend={send} />
    </section>
  );
}

const SUGGESTIONS = [
  { label: "Se pedirem desconto", text: "Quando o contato pedir desconto, o agente deve " },
  { label: "Definir o tom de voz", text: "O tom de voz do agente deve ser " },
  { label: "Horário de atendimento", text: "O agente deve atender de segunda a " },
  { label: "Criar um fluxo", text: "Quando o contato perguntar sobre , o agente deve perguntar se prefere o time comercial ou a loja. Se escolher o time, ; se escolher a loja, " },
];

export type BuilderState = { messages: ChatMsg[]; used: number; changes: BuilderChanges; previews: BuilderPreviews };
export const emptyBuilder = (): BuilderState => ({ messages: [], used: 0, changes: {}, previews: {} });

/** Pede ao Construtor uma mudança; o resultado entra em "Mudanças" para revisão, nunca direto no agente. */
export function useBuilder(draft: AgentDraft, state: BuilderState, setState: (fn: (s: BuilderState) => BuilderState) => void) {
  const ask = useMutation({
    mutationFn: (history: ChatMsg[]) => crmCall<{ reply: string; changes: BuilderChanges; previews?: BuilderPreviews }>("agent_builder", { agent: draft, messages: history.slice(-40) }),
    onSuccess: (out) => setState((s) => ({ ...s, messages: [...s.messages, { role: "assistant", content: out.reply }], changes: { ...s.changes, ...out.changes }, previews: { ...s.previews, ...(out.previews ?? {}) } })),
    onError: (e: Error) => toast.error(e.message),
  });
  const send = (text: string) => {
    if (state.used >= BUILDER_QUOTA) { toast.error("Limite de mensagens do Construtor atingido nesta sessão."); return; }
    const next = [...state.messages, { role: "user" as const, content: text }];
    setState((s) => ({ ...s, messages: next, used: s.used + 1 }));
    ask.mutate(next);
  };
  return { send, busy: ask.isPending };
}

export function AgentBuilderChat({ state, send, busy }: { state: BuilderState; send: (t: string) => void; busy: boolean }) {
  const [seed, setSeed] = useState<{ text: string; n: number }>({ text: "", n: 0 });
  return (
    <section aria-label="Construtor" className="flex min-h-[28rem] flex-1 flex-col rounded-xl border bg-card">
      <Bubbles messages={state.messages} busy={busy} empty={
        <p className="max-w-md text-left text-foreground"><Sparkles className="mr-2 inline h-4 w-4 text-primary" />Oi! Me conta como esse agente precisa trabalhar. Pode ser uma frase ou o roteiro inteiro colado aqui: eu monto perfil, instruções, horários, ferramentas, follow-up e fluxos do tipo "se o contato escolher A, faça B".</p>} />
      <div className="flex flex-wrap gap-2 px-3 pb-2">
        {SUGGESTIONS.map((s) => (
          <button key={s.label} type="button" onClick={() => setSeed((v) => ({ text: s.text, n: v.n + 1 }))}
            className="flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium hover:bg-muted">{s.label} <CornerDownLeft className="h-3 w-3" /></button>
        ))}
      </div>
      <SeededComposer key={seed.n} initial={seed.text} busy={busy} disabled={state.used >= BUILDER_QUOTA} onSend={send} />
      <p className="px-3 pb-2 text-[11px] text-muted-foreground">Enter envia, Shift + Enter quebra a linha · {state.used} de {BUILDER_QUOTA} mensagens usadas</p>
    </section>
  );
}
function SeededComposer({ initial, busy, disabled, onSend }: { initial: string; busy: boolean; disabled: boolean; onSend: (t: string) => void }) {
  const [text, setText] = useState(initial);
  const send = () => { const t = text.trim(); if (!t || busy || disabled) return; setText(""); onSend(t); };
  return (
    <div className="flex items-end gap-2 border-t p-3">
      <Textarea aria-label="Conte como o agente deve trabalhar" autoFocus={!!initial} rows={2} value={text} disabled={disabled} placeholder="Conte como o agente deve trabalhar" className="max-h-40 resize-none text-sm"
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
      <Button size="icon" aria-label="Enviar ao Construtor" disabled={busy || disabled || !text.trim()} onClick={send}><Send className="h-4 w-4" /></Button>
    </div>
  );
}

/** Mudanças propostas pelo Construtor, aplicadas uma a uma ou todas; só valem depois de "Salvar Alterações". */
export function AgentChangesPanel({ changes, previews, onApply, onDiscard }: { changes: BuilderChanges; previews: BuilderPreviews; onApply: (fields: BuilderField[]) => void; onDiscard: (field: BuilderField) => void }) {
  const fields = Object.keys(changes) as BuilderField[];
  if (!fields.length) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
        <div className="rounded-xl bg-muted p-3"><Sparkles className="h-5 w-5" /></div>
        <p><span className="font-semibold text-foreground">Nenhuma mudança ainda.</span> Conte pro Construtor o que esse agente precisa fazer.</p>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ul aria-label="Mudanças propostas" className="flex-1 space-y-3 overflow-y-auto p-3">
        {fields.map((f) => (
          <li key={f} className="rounded-lg border p-3">
            <div className="flex items-center gap-2">
              <h4 className="flex-1 text-sm font-semibold">{BUILDER_FIELD_LABELS[f]}</h4>
              <Button size="sm" variant="ghost" onClick={() => onDiscard(f)}>Descartar</Button>
              <Button size="sm" onClick={() => onApply([f])}><Check className="h-3.5 w-3.5" /> Aplicar</Button>
            </div>
            <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded bg-muted p-2 font-sans text-xs">{previews[f] ?? (typeof changes[f] === "string" ? (changes[f] as string) : "Mudança pronta para aplicar.")}</pre>
          </li>
        ))}
      </ul>
      <div className="border-t p-3"><Button className="w-full" onClick={() => onApply(fields)}>Aplicar todas</Button></div>
    </div>
  );
}
