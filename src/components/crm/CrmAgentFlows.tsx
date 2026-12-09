import { GitBranch, Link2, Tag, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PLAYBOOK_ACTION_LABELS, emptyResources, type AgentPlaybook, type AgentResources, type PlaybookStep } from "@/lib/crm/agents";
import { Card, type TabProps } from "./CrmAgentTabs";

function stepText(s: PlaybookStep): string {
  if (s.type === "ask") return `Pergunta: "${s.text ?? ""}"`;
  if (s.type === "say") return `Diz: "${s.text ?? ""}"`;
  if (s.type === "end") return "Fim do fluxo";
  return `${PLAYBOOK_ACTION_LABELS[s.action ?? ""] ?? "Ação"}${s.resource ? ` (${s.resource})` : ""}${s.delay_seconds ? `, ${s.delay_seconds}s depois` : ""}`;
}

/** Fluxos e recursos do agente. Os fluxos são montados no Construtor; aqui o administrador confere, completa cupons, links e grupos, ou remove. */
export function FlowsTab({ draft, set }: TabProps) {
  const flows: AgentPlaybook[] = draft.settings.playbooks ?? [];
  const res: AgentResources = { ...emptyResources(), ...(draft.settings.resources ?? {}) };
  const save = (patch: Partial<AgentResources>) => set({ settings: { ...draft.settings, resources: { ...res, ...patch } } });
  const upd = <K extends keyof AgentResources>(k: K, i: number, patch: Partial<AgentResources[K][number]>) =>
    save({ [k]: res[k].map((x, j) => (j === i ? { ...x, ...patch } : x)) } as Partial<AgentResources>);
  const none = !res.coupons.length && !res.store_links.length && !res.wa_groups.length;
  return (
    <div className="space-y-4">
      <Card title="Fluxos" icon={GitBranch} hint='Roteiros do tipo "quando o contato pedir X, faça A; se escolher B, faça C". Peça ao Construtor para criar ou mudar um fluxo.'>
        {flows.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Nenhum fluxo ainda. Descreva no Construtor o que o agente deve fazer em cada caso.</p> : (
          <ul aria-label="Fluxos do agente" className="space-y-3">
            {flows.map((f) => (
              <li key={f.id} className="rounded-lg border p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <h4 className="text-sm font-semibold">{f.name}</h4>
                    <p className="text-xs text-muted-foreground">Quando: {f.trigger.intent}</p>
                    {f.qualification_fields.length > 0 && <p className="text-xs text-muted-foreground">Antes de começar, só pergunta o que falta sobre: {f.qualification_fields.join(", ")}</p>}
                  </div>
                  <Button size="icon" variant="ghost" aria-label={`Remover fluxo ${f.name}`} className="text-destructive"
                    onClick={() => set({ settings: { ...draft.settings, playbooks: flows.filter((x) => x.id !== f.id) } })}><Trash2 className="h-4 w-4" /></Button>
                </div>
                <ol className="mt-2 space-y-1 text-xs">
                  {f.steps.map((s) => (
                    <li key={s.id} className="rounded bg-muted/50 px-2 py-1">
                      <span className="font-mono text-[11px] text-muted-foreground">{s.id}</span> · {stepText(s)}{s.next ? ` → ${s.next}` : ""}
                      {!!s.options?.length && <ul className="ml-4 list-disc">{s.options.map((o) => <li key={o.value + o.next}>{o.label} → {o.next}</li>)}</ul>}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Cupons, links e grupos" icon={Tag} hint="O que os fluxos enviam. Cupom sem código ou vencido e grupo sem convite não são enviados: o agente pula o passo.">
        {none ? <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">Nenhum recurso cadastrado. Cite o cupom, o link da loja ou o grupo ao Construtor.</p> : (
          <div className="space-y-3 text-sm">
            {res.coupons.map((c, i) => (
              <div key={c.key} className="grid items-end gap-2 sm:grid-cols-[1fr_10rem_10rem_auto]">
                <p className="flex items-center gap-2 text-xs"><Tag className="h-3.5 w-3.5" /> Cupom <span className="font-mono">{c.key}</span></p>
                <label className="text-xs">Código<Input aria-label={`Código do cupom ${c.key}`} value={c.code} onChange={(e) => upd("coupons", i, { code: e.target.value.trim() })} /></label>
                <label className="text-xs">Vale até<Input type="date" aria-label={`Validade do cupom ${c.key}`} value={c.valid_until ?? ""} onChange={(e) => upd("coupons", i, { valid_until: e.target.value || null })} /></label>
                <Button size="icon" variant="ghost" aria-label={`Remover cupom ${c.key}`} className="text-destructive" onClick={() => save({ coupons: res.coupons.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            {res.store_links.map((l, i) => (
              <div key={l.key} className="grid items-end gap-2 sm:grid-cols-[1fr_20rem_auto]">
                <p className="flex items-center gap-2 text-xs"><Link2 className="h-3.5 w-3.5" /> Link da loja <span className="font-mono">{l.key}</span></p>
                <label className="text-xs">Endereço (loja.smartdent.com.br)<Input aria-label={`Link da loja ${l.key}`} value={l.url} onChange={(e) => upd("store_links", i, { url: e.target.value.trim() })} /></label>
                <Button size="icon" variant="ghost" aria-label={`Remover link ${l.key}`} className="text-destructive" onClick={() => save({ store_links: res.store_links.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            {res.wa_groups.map((g, i) => (
              <div key={g.key} className="grid items-end gap-2 sm:grid-cols-[1fr_20rem_auto]">
                <p className="flex items-center gap-2 text-xs"><Users className="h-3.5 w-3.5" /> Grupo <span className="font-mono">{g.key}</span></p>
                <label className="text-xs">Convite (chat.whatsapp.com)<Input aria-label={`Convite do grupo ${g.key}`} value={g.invite_link ?? ""} onChange={(e) => upd("wa_groups", i, { invite_link: e.target.value.trim() || null })} /></label>
                <Button size="icon" variant="ghost" aria-label={`Remover grupo ${g.key}`} className="text-destructive" onClick={() => save({ wa_groups: res.wa_groups.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
