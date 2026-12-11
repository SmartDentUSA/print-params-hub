import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { CalendarClock, Clock, Copy, Eye, Globe, Hash, Loader2, Plus, Repeat, Scissors, Smartphone, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { crmCall } from "@/lib/crm/api";
import { AGENT_TOOL_HELP, AGENT_TOOL_KEYS, WEEK_DAY_LABELS, copyMonday, toggleInstance, addBlockedDate, type AgentDraft, type AgentSchedule, type AgentTool, type AgentToolKey, type CrmAgentList } from "@/lib/crm/agents";

export type TabProps = { draft: AgentDraft; set: (patch: Partial<AgentDraft>) => void; meta: CrmAgentList };

export function Card({ title, hint, icon: Icon, action, children }: { title: string; hint?: string; icon?: typeof Clock; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-2 text-sm font-semibold">{Icon && <Icon className="h-4 w-4 text-muted-foreground" />}{title}</h3>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children && <div className="mt-3">{children}</div>}
    </section>
  );
}
const Chip = ({ children }: { children: React.ReactNode }) => <code className="rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">{children}</code>;

export function ProfileTab({ draft, set }: TabProps) {
  return (
    <div className="space-y-3">
      <Card title="Nome do Assistente no Sistema" hint="Nome identificador do assistente no sistema">
        <Input aria-label="Nome do Assistente no Sistema" maxLength={120} value={draft.name} onChange={(e) => set({ name: e.target.value })} />
      </Card>
      <Card title="Nome do assistente" hint="Será o nome da IA">
        <Input aria-label="Nome do assistente" maxLength={120} value={draft.assistant_name} onChange={(e) => set({ assistant_name: e.target.value })} />
      </Card>
      <Card title="Personalidade" hint="Defina a personalidade da IA">
        <Textarea aria-label="Personalidade" rows={4} maxLength={2000} value={draft.personality} onChange={(e) => set({ personality: e.target.value })} />
      </Card>
      <Card title="Mensagem de boas-vindas" hint="Será a mensagem de boas-vindas da IA. Você pode usar as seguintes variáveis:">
        <ul className="mb-3 space-y-1 text-xs text-muted-foreground">
          <li><Chip>{"{{LEAD_NAME}}"}</Chip> Nome do contato</li>
          <li><Chip>{"{{LEAD_COMPANY}}"}</Chip> Empresa do contato</li>
          <li><Chip>{"{{GREETING}}"}</Chip> Saudação pelo horário (Bom dia, Boa tarde, Boa noite)</li>
        </ul>
        <Textarea aria-label="Mensagem de boas-vindas" rows={3} maxLength={2000} value={draft.welcome_message} onChange={(e) => set({ welcome_message: e.target.value })} />
      </Card>
      <Card title="Empresa atendida" hint="Nome e descrição da empresa que o agente representa">
        <div className="space-y-2">
          <Input aria-label="Empresa atendida" maxLength={200} value={draft.company_name} onChange={(e) => set({ company_name: e.target.value })} />
          <Textarea aria-label="Descrição da empresa" rows={3} maxLength={2000} placeholder="Descrição da empresa" value={draft.company_description} onChange={(e) => set({ company_description: e.target.value })} />
        </div>
      </Card>
    </div>
  );
}

export function TrainingTab({ draft, set, onImprove, improving }: TabProps & { onImprove: () => void; improving: boolean }) {
  return (
    <Card title="Instruções" hint="Defina como o agente deve se comportar e responder">
      <div className="overflow-hidden rounded-lg border">
        <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          Variáveis: {["{{lead.nome}}", "{{lead.empresa}}", "{{lead.cargo}}", "{{data_atual}}", "{{empresa}}"].map((v) => <Chip key={v}>{v}</Chip>)}
          <Button size="sm" variant="outline" className="ml-auto h-7 text-xs" disabled={improving || !draft.instructions.trim()} onClick={onImprove}>
            {improving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />} Melhorar com IA
          </Button>
        </div>
        <Textarea aria-label="Instruções" rows={22} maxLength={20000} value={draft.instructions} onChange={(e) => set({ instructions: e.target.value })}
          className="rounded-none border-0 font-mono text-xs leading-relaxed focus-visible:ring-0" placeholder={"## IDENTIDADE\nVocê é…\n\n## OBJETIVO\n…\n\n## TOM\n…\n\n## FLUXO\n1. …"} />
      </div>
      <p className="mt-1 text-right text-[11px] text-muted-foreground">{draft.instructions.length.toLocaleString("pt-BR")} de 20.000 caracteres</p>
    </Card>
  );
}

function Range({ label, hint, value, min, max, step, suffix, marks, onChange }: { label: string; hint: string; value: number; min: number; max: number; step: number; suffix?: string; marks: [string, string, string]; onChange: (v: number) => void }) {
  return (
    <div className="py-3">
      <p className="text-sm font-medium">{label}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>
      <div className="mt-3 flex items-center gap-4">
        <Slider aria-label={label} className="flex-1" min={min} max={max} step={step} value={[value]} onValueChange={([v]) => onChange(v)} />
        <output className="w-16 rounded-md border px-2 py-1 text-center text-sm tabular-nums">{suffix ? `${value}${suffix}` : value.toFixed(2).replace(".", ",")}</output>
      </div>
      <div className="mt-1 flex justify-between pr-20 text-[11px] text-muted-foreground"><span>{marks[0]}</span><span>{marks[1]}</span><span>{marks[2]}</span></div>
    </div>
  );
}
const num = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || 0)));

export function ScheduleEditor({ label, value, timezones, onChange }: { label: string; value: AgentSchedule; timezones: string[]; onChange: (s: AgentSchedule) => void }) {
  const setDay = (i: number, patch: Partial<AgentSchedule["days"][number]>) => onChange({ ...value, days: value.days.map((d, j) => (j === i ? { ...d, ...patch } : d)) });
  return (
    <div className={cn("space-y-2", !value.enabled && "pointer-events-none opacity-50")} aria-label={label} role="group">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
        <Globe className="h-3.5 w-3.5 text-muted-foreground" /> Fuso horário
        <Select value={value.timezone} onValueChange={(timezone) => onChange({ ...value, timezone })}>
          <SelectTrigger aria-label={`${label}: fuso horário`} className="h-8 w-56 text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{timezones.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
        </Select>
        <Button size="sm" variant="ghost" className="ml-auto h-8 text-xs" onClick={() => onChange(copyMonday(value))}><Copy className="h-3.5 w-3.5" /> Copiar de seg</Button>
      </div>
      {value.days.map((d, i) => (
        <div key={i} className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
          <Switch aria-label={`${label}: ${WEEK_DAY_LABELS[i]}`} checked={d.enabled} onCheckedChange={(enabled) => setDay(i, { enabled })} />
          <span className="w-28 text-sm">{WEEK_DAY_LABELS[i]}</span>
          {d.enabled ? (
            <>
              <Input type="time" aria-label={`${WEEK_DAY_LABELS[i]}: início`} value={d.from} onChange={(e) => setDay(i, { from: e.target.value })} className={cn("h-8 w-28 text-xs", d.from >= d.to && "border-destructive")} />
              <span className="text-xs text-muted-foreground">até</span>
              <Input type="time" aria-label={`${WEEK_DAY_LABELS[i]}: fim`} value={d.to} onChange={(e) => setDay(i, { to: e.target.value })} className={cn("h-8 w-28 text-xs", d.from >= d.to && "border-destructive")} />
            </>
          ) : <span className="text-xs text-muted-foreground">Fechado</span>}
        </div>
      ))}
    </div>
  );
}

/** Instâncias de WhatsApp ativas em que o agente é usado; uma instância atende por um agente só. */
export function InstancesCard({ draft, set, meta }: Pick<TabProps, "set" | "meta"> & { draft: Pick<AgentDraft, "instance_ids"> & { id?: string | null } }) {
  const list = meta.instances ?? [];
  const ids = draft.instance_ids ?? [];
  return (
    <Card title="Instâncias de WhatsApp" icon={Smartphone}
      hint="Escolha em quais instâncias ativas este agente é usado. Cada instância atende por um agente só."
      action={<div className="flex flex-wrap justify-end gap-2 text-[11px] text-muted-foreground">
        <span className="rounded-full border px-2 py-0.5">{list.filter((i) => i.connected).length} conectadas</span>
        <span className="rounded-full border px-2 py-0.5">{ids.length} selecionada{ids.length === 1 ? "" : "s"} neste agente</span>
      </div>}>
      {list.length === 0 ? (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">Nenhuma instância ativa e conectada no momento.</p>
      ) : (
        <ul aria-label="Instâncias de WhatsApp" className="divide-y rounded-lg border">
          {list.map((i) => {
            const other = i.used_by && i.used_by.id !== draft.id ? i.used_by.name : null;
            const on = ids.includes(i.id);
            return (
              <li key={i.id} className={cn("flex items-center gap-3 px-3 py-2", other && "opacity-60")}>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">{i.owner || i.instance}
                    <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-medium", i.connected ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" : "bg-destructive/10 text-destructive")}>{i.connected ? "Conectada" : "Desconectada"}</span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{i.instance}{i.phone ? ` · +${i.phone}` : ""}{other ? ` · em uso pelo agente ${other}` : ""}</p>
                </div>
                <Switch aria-label={`Usar o agente em ${i.owner || i.instance}`} checked={on} disabled={!!other && !on}
                  onCheckedChange={(v) => set({ instance_ids: toggleInstance(ids, i.id, v) })} />
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Dias sem atendimento além dos fins de semana e feriados nacionais (recessos, pontos facultativos). */
function BlockedDates({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [date, setDate] = useState("");
  const br = (d: string) => d.split("-").reverse().join("/");
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">Fins de semana e feriados nacionais já ficam de fora. Inclua aqui recessos, Carnaval, Corpus Christi e outros dias sem atendimento. Férias ou folga de um vendedor: crie um evento de dia inteiro na agenda oficial com ele como convidado.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input type="date" aria-label="Dia sem atendimento" value={date} onChange={(e) => setDate(e.target.value)} className="h-8 w-44 text-xs" />
        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!date || value.includes(date)} onClick={() => { onChange(addBlockedDate(value, date)); setDate(""); }}><Plus className="h-3.5 w-3.5" /> Adicionar dia</Button>
      </div>
      {value.length > 0 && (
        <ul aria-label="Dias sem atendimento" className="flex flex-wrap gap-1.5">
          {value.map((d) => (
            <li key={d} className="flex items-center gap-1 rounded-full border bg-muted/40 py-0.5 pl-2.5 pr-1 text-xs">
              {br(d)}
              <button type="button" aria-label={`Remover ${br(d)}`} className="rounded-full p-0.5 hover:bg-muted" onClick={() => onChange(value.filter((x) => x !== d))}><X className="h-3 w-3" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SettingsTab({ draft, set, meta }: TabProps) {
  const s = draft.settings;
  const upd = (patch: Partial<AgentDraft["settings"]>) => set({ settings: { ...s, ...patch } });
  return (
    <div className="space-y-3">
      <InstancesCard draft={draft} set={set} meta={meta} />
      <Card title="Origem de conversão" hint="Identifica no CRM os leads que este agente qualificar (enviados ao CRM ou com reunião agendada para o vendedor) e os links e cupons que ele enviar. Aparece no Dashboard Agentes.">
        <Input aria-label="Origem CRM" maxLength={200} placeholder="Nome da origem no CRM" value={draft.conversion_origin} onChange={(e) => set({ conversion_origin: e.target.value })} />
      </Card>
      <Card title="SDR Adaptativo" hint="Antes de cada resposta o agente identifica o produto no catálogo oficial, usa o formulário desse produto como roteiro de qualificação (sem menus), recupera o histórico do contato e consulta apenas o conhecimento validado. Nesta fase só lê dados: ainda não atualiza o cadastro nem a base de conhecimento." icon={Sparkles}
        action={<Switch aria-label="Ativar SDR Adaptativo" checked={!!s.adaptive?.enabled} onCheckedChange={(enabled) => upd({ adaptive: { ...(s.adaptive ?? {}), enabled } })} />}>
        <p className="text-xs text-muted-foreground">{s.adaptive?.enabled ? "Ligado. Use o chat de teste para conferir antes de ativar o agente em um WhatsApp." : "Desligado. O agente responde só com as instruções e os fluxos configurados."}</p>
        <label className="mt-3 flex items-start gap-3 rounded-lg border p-3 text-sm">
          <Switch aria-label="Usar o playbook aprovado" checked={!!s.adaptive?.playbook} disabled={!s.adaptive?.enabled} onCheckedChange={(playbook) => upd({ adaptive: { enabled: !!s.adaptive?.enabled, playbook } })} />
          <span><span className="font-medium">Usar o playbook aprovado</span><span className="block text-xs text-muted-foreground">O agente passa a consultar as perguntas e informações publicadas em CRM → Revenue Intelligence → Melhoria contínua, só do produto em conversa. As instruções do agente não são alteradas.</span></span>
        </label>
      </Card>
      <Card title="Agendamento de demonstrações" hint="O agente oferece três horários reais da agenda do vendedor designado pelo CRM (segunda a sexta, 08h30 às 17h30, 30 minutos), guarda a oferta, e quando o contato escolhe cria a reunião no negócio com Google Meet, igual ao agendamento manual. Sem horário aceito, envia o contato direto do vendedor e o grupo do produto. Não precisa de fluxo: as instruções do agente acionam a ferramenta." icon={CalendarClock}
        action={<Switch aria-label="Ativar agendamento de demonstrações" checked={!!s.scheduling?.enabled} onCheckedChange={(enabled) => upd({ scheduling: { enabled, blocked_dates: s.scheduling?.blocked_dates ?? [] } })} />}>
        {s.scheduling?.enabled ? <BlockedDates value={s.scheduling.blocked_dates ?? []} onChange={(blocked_dates) => upd({ scheduling: { enabled: true, blocked_dates } })} />
          : <p className="text-xs text-muted-foreground">Desligado. O agente não oferece horários nem cria reuniões.</p>}
      </Card>
      <Card title="Comportamento do modelo" hint="Ajusta como o agente formula respostas." icon={Sparkles}>
        <div className="divide-y">
          <Range label="Temperatura" hint="Controla a aleatoriedade das respostas. Valores mais altos (ex: 0.8) tornam a saída mais aleatória, enquanto valores mais baixos (ex: 0.2) a tornam mais determinística. Fica salva; o chat de teste ainda não a aplica."
            value={s.temperature} min={0} max={1} step={0.05} marks={["determinístico", "balanceado", "criativo"]} onChange={(temperature) => upd({ temperature })} />
          <Range label="Tempo de Espera (Debounce)" hint="Tempo em segundos que o assistente deve aguardar antes de responder, permitindo agrupar múltiplas mensagens recebidas em sequência."
            value={s.debounce_seconds} min={0} max={60} step={1} suffix="s" marks={["imediato", "médio", "longo"]} onChange={(debounce_seconds) => upd({ debounce_seconds })} />
          <div className="flex items-center gap-3 py-3">
            <div className="flex-1"><p className="text-sm font-medium">Aguardar Cadência</p><p className="mt-0.5 text-xs text-muted-foreground">Quando ativado, o assistente aguardará o primeiro disparo da cadência antes de responder às mensagens do contato.</p></div>
            <Switch aria-label="Aguardar Cadência" checked={s.wait_cadence} onCheckedChange={(wait_cadence) => upd({ wait_cadence })} />
          </div>
        </div>
      </Card>
      <Card title="Configurações de Segmentação" hint="Controla como as respostas longas do assistente são divididas em várias mensagens sequenciais no WhatsApp." icon={Scissors}>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs font-medium">Limite de caracteres por segmento
            <Input type="number" min={50} max={2000} className="mt-1" value={s.segment_limit} onChange={(e) => upd({ segment_limit: num(e.target.value, 50, 2000) })} /></label>
          <label className="text-xs font-medium">Tamanho mínimo do segmento
            <Input type="number" min={0} max={500} className="mt-1" value={s.segment_min} onChange={(e) => upd({ segment_min: num(e.target.value, 0, 500) })} /></label>
          <label className="text-xs font-medium">Histórico máximo de mensagens
            <Input type="number" min={1} max={200} className="mt-1" value={s.history_max} onChange={(e) => upd({ history_max: num(e.target.value, 1, 200) })} /></label>
        </div>
      </Card>
      <Card title="Horários de atendimento" hint="Dias e horários em que o agente responde." icon={Clock}
        action={<Switch aria-label="Ativar horários de atendimento" checked={s.hours.enabled} onCheckedChange={(enabled) => upd({ hours: { ...s.hours, enabled } })} />}>
        <ScheduleEditor label="Horários de atendimento" value={s.hours} timezones={meta.timezones} onChange={(hours) => upd({ hours })} />
      </Card>
    </div>
  );
}

function ToolDialog({ toolKey, label, tool, onSave, onClose }: { toolKey: AgentToolKey; label: string; tool: AgentTool; onSave: (t: AgentTool) => void; onClose: () => void }) {
  const [t, setT] = useState<AgentTool>(() => JSON.parse(JSON.stringify(tool)));
  const [kw, setKw] = useState((tool.stop_keywords ?? []).join(", "));
  const invalid = t.triggers.some((g) => !g.when.trim()) || t.examples.some((e) => !e.contact.trim());
  const save = () => onSave(toolKey === "stop_ai" ? { ...t, stop_keywords: kw.split(",").map((k) => k.trim()).filter(Boolean).slice(0, 30) } : t);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader><DialogTitle>{label}</DialogTitle><DialogDescription>{AGENT_TOOL_HELP[toolKey]}</DialogDescription></DialogHeader>
        <div className="space-y-5">
          <div>
            <div className="flex items-center"><h4 className="flex-1 text-sm font-semibold">Gatilhos <span className="font-normal text-muted-foreground">({t.triggers.length} de 30)</span></h4>
              <Button size="sm" variant="outline" disabled={t.triggers.length >= 30} onClick={() => setT({ ...t, triggers: [...t.triggers, { when: "", action: "" }] })}><Plus className="h-3.5 w-3.5" /> Adicionar gatilho</Button></div>
            <ul className="mt-2 space-y-2">
              {t.triggers.map((g, i) => (
                <li key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_12rem_auto]">
                  <Input aria-label={`Gatilho ${i + 1}: quando o contato`} maxLength={300} placeholder="Quando o contato…" value={g.when} onChange={(e) => setT({ ...t, triggers: t.triggers.map((x, j) => (j === i ? { ...x, when: e.target.value } : x)) })} />
                  <Input aria-label={`Gatilho ${i + 1}: ação`} maxLength={120} placeholder="Ação" value={g.action} onChange={(e) => setT({ ...t, triggers: t.triggers.map((x, j) => (j === i ? { ...x, action: e.target.value } : x)) })} />
                  <Button size="icon" variant="ghost" aria-label={`Remover gatilho ${i + 1}`} onClick={() => setT({ ...t, triggers: t.triggers.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
                </li>
              ))}
              {!t.triggers.length && <li className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">Nenhum gatilho configurado.</li>}
            </ul>
          </div>
          <div>
            <div className="flex items-center"><h4 className="flex-1 text-sm font-semibold">Exemplos <span className="font-normal text-muted-foreground">(opcional, {t.examples.length} de 10)</span></h4>
              <Button size="sm" variant="outline" disabled={t.examples.length >= 10} onClick={() => setT({ ...t, examples: [...t.examples, { contact: "", action: "" }] })}><Plus className="h-3.5 w-3.5" /> Adicionar exemplo</Button></div>
            <ul className="mt-2 space-y-2">
              {t.examples.map((ex, i) => (
                <li key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_12rem_auto]">
                  <Input aria-label={`Exemplo ${i + 1}: fala do contato`} maxLength={300} placeholder="Fala do contato" value={ex.contact} onChange={(e) => setT({ ...t, examples: t.examples.map((x, j) => (j === i ? { ...x, contact: e.target.value } : x)) })} />
                  <Input aria-label={`Exemplo ${i + 1}: ação`} maxLength={120} placeholder="Ação" value={ex.action} onChange={(e) => setT({ ...t, examples: t.examples.map((x, j) => (j === i ? { ...x, action: e.target.value } : x)) })} />
                  <Button size="icon" variant="ghost" aria-label={`Remover exemplo ${i + 1}`} onClick={() => setT({ ...t, examples: t.examples.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
                </li>
              ))}
            </ul>
          </div>
          {toolKey === "stop_ai" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-medium">Ao parar
                <Select value={t.stop_mode ?? "handoff"} onValueChange={(v) => setT({ ...t, stop_mode: v as AgentTool["stop_mode"] })}>
                  <SelectTrigger aria-label="Ao parar" className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="handoff">Transferir para atendimento humano</SelectItem><SelectItem value="pause">Apenas pausar em silêncio</SelectItem></SelectContent>
                </Select></label>
              <label className="text-xs font-medium">Palavras que param na hora (separadas por vírgula)
                <Input className="mt-1" aria-label="Palavras que param na hora" placeholder="atendente, humano, cancelar" value={kw} onChange={(e) => setKw(e.target.value)} /></label>
            </div>
          )}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancelar</Button><Button disabled={invalid} onClick={save}>Concluir</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ToolsTab({ draft, set, meta }: TabProps) {
  const [editing, setEditing] = useState<AgentToolKey | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const setTool = (k: AgentToolKey, t: AgentTool) => set({ tools: { ...draft.tools, [k]: t } });
  const load = useMutation({
    mutationFn: () => crmCall<{ prompt: string }>("agent_preview", { agent: draft }),
    onSuccess: (o) => setPreview(o.prompt), onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold">Ferramentas deste assistente</h3>
          <p className="text-xs text-muted-foreground">Personalize gatilhos e exemplos das ferramentas abaixo apenas neste assistente.</p>
        </div>
        <Button size="sm" variant="outline" disabled={load.isPending} onClick={() => load.mutate()}>{load.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />} Ver prévia do prompt</Button>
      </div>
      <ul aria-label="Ferramentas" className="divide-y rounded-xl border bg-card">
        {AGENT_TOOL_KEYS.map((k) => {
          const t = draft.tools[k];
          return (
            <li key={k} className="flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <h4 className="text-sm font-semibold">{meta.tool_labels[k]}</h4>
                <p className="text-xs text-muted-foreground">{AGENT_TOOL_HELP[k]}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">{t.triggers.length} {t.triggers.length === 1 ? "gatilho" : "gatilhos"} · {t.examples.length} {t.examples.length === 1 ? "exemplo" : "exemplos"}</p>
              </div>
              <Switch aria-label={`Ativar ${meta.tool_labels[k]}`} checked={t.enabled} onCheckedChange={(enabled) => setTool(k, { ...t, enabled })} />
              <Button size="sm" variant="outline" aria-label={`Personalizar ${meta.tool_labels[k]}`} onClick={() => setEditing(k)}><Sparkles className="h-3.5 w-3.5" /> Personalizar comportamento</Button>
            </li>
          );
        })}
      </ul>
      {editing && <ToolDialog toolKey={editing} label={meta.tool_labels[editing]} tool={draft.tools[editing]} onClose={() => setEditing(null)} onSave={(t) => { setTool(editing, t); setEditing(null); }} />}
      <Dialog open={preview !== null} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader><DialogTitle>Prévia do prompt</DialogTitle><DialogDescription>Texto completo que o agente recebe, com um contato de exemplo.</DialogDescription></DialogHeader>
          <pre className="max-h-[60vh] overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">{preview}</pre>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function FollowupTab({ draft, set, meta }: TabProps) {
  const f = draft.followup;
  const upd = (patch: Partial<AgentDraft["followup"]>) => set({ followup: { ...f, ...patch } });
  const available = meta.followup_statuses.filter((s) => !f.statuses.includes(s));
  const setStep = (i: number, patch: Partial<AgentDraft["followup"]["steps"][number]>) => upd({ steps: f.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const activeDays = f.schedule.days.filter((d) => d.enabled).length;
  return (
    <div className="space-y-3">
      <Card title="Ativar Follow-up" hint="Ative para enviar mensagens automáticas de follow-up quando contatos ficam inativos." icon={Repeat}
        action={<Switch aria-label="Ativar Follow-up" checked={f.enabled} onCheckedChange={(enabled) => upd({ enabled })} />} />
      <Card title="Status que Ativam Follow-up" hint="Selecione os status que devem ativar o follow-up quando um contato fica inativo." icon={Hash}>
        <div className="flex min-h-10 flex-wrap items-center gap-2 rounded-lg border p-2">
          {f.statuses.map((s) => (
            <span key={s} className="flex items-center gap-1 rounded border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{s}
              <button type="button" aria-label={`Remover status ${s}`} onClick={() => upd({ statuses: f.statuses.filter((x) => x !== s) })}><X className="h-3 w-3" /></button></span>
          ))}
          {!f.statuses.length && <span className="text-xs text-muted-foreground">Nenhum status selecionado</span>}
        </div>
        {available.length > 0 && (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">Disponíveis:
            {available.map((s) => <button key={s} type="button" aria-label={`Adicionar status ${s}`} onClick={() => upd({ statuses: [...f.statuses, s] })} className="flex items-center gap-1 rounded border border-dashed px-2 py-0.5 font-medium text-foreground hover:bg-muted"><Plus className="h-3 w-3" /> {s}</button>)}
          </p>
        )}
      </Card>
      <Card title={'Marcar como "Sem resultado" ao final'} hint={'Ao enviar o último follow-up sem resposta do contato, o status muda automaticamente para "Sem resultado".'}
        action={<Switch aria-label="Marcar como Sem resultado ao final" checked={f.mark_no_result} onCheckedChange={(mark_no_result) => upd({ mark_no_result })} />} />
      <Card title="Horários de Follow-up" hint={`Configure os dias e horários em que o agente deve enviar follow-ups programados · ${activeDays} dias ativos`} icon={Clock}
        action={<Switch aria-label="Ativar horários de follow-up" checked={f.schedule.enabled} onCheckedChange={(enabled) => upd({ schedule: { ...f.schedule, enabled } })} />}>
        <ScheduleEditor label="Horários de follow-up" value={f.schedule} timezones={meta.timezones} onChange={(schedule) => upd({ schedule })} />
      </Card>
      <Card title="Etapas do Follow-up" hint="Até 3 mensagens, cada uma enviada depois do tempo de espera sem resposta. Use {{TEMPO}} na mensagem para citar o tempo decorrido."
        action={<Button size="sm" variant="outline" disabled={f.steps.length >= 3} onClick={() => upd({ steps: [...f.steps, { wait_value: 60, wait_unit: "minutes", prompt: "" }] })}><Plus className="h-3.5 w-3.5" /> Adicionar etapa</Button>}>
        <ol className="space-y-3">
          {f.steps.map((s, i) => (
            <li key={i} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold">Etapa {i + 1}</span>
                <span className="ml-auto text-xs text-muted-foreground">Esperar</span>
                <Input type="number" min={1} aria-label={`Etapa ${i + 1}: tempo de espera`} className="h-8 w-20 text-xs" value={s.wait_value} onChange={(e) => setStep(i, { wait_value: num(e.target.value, 1, 10000) })} />
                <Select value={s.wait_unit} onValueChange={(v) => setStep(i, { wait_unit: v as "minutes" | "hours" })}>
                  <SelectTrigger aria-label={`Etapa ${i + 1}: unidade`} className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="minutes">minutos</SelectItem><SelectItem value="hours">horas</SelectItem></SelectContent>
                </Select>
                <Button size="icon" variant="ghost" aria-label={`Remover etapa ${i + 1}`} onClick={() => upd({ steps: f.steps.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
              </div>
              <Textarea aria-label={`Etapa ${i + 1}: mensagem`} rows={3} maxLength={2000} className={cn("mt-2 text-sm", !s.prompt.trim() && "border-destructive")} placeholder="Como o agente deve retomar a conversa nesta etapa" value={s.prompt} onChange={(e) => setStep(i, { prompt: e.target.value })} />
            </li>
          ))}
          {!f.steps.length && <li className="rounded-lg border border-dashed p-4 text-center text-xs text-muted-foreground">Nenhuma etapa. Adicione a primeira mensagem de follow-up.</li>}
        </ol>
      </Card>
    </div>
  );
}
