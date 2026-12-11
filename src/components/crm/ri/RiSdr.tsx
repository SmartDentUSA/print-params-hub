import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { crmCall } from "@/lib/crm/api";
import { ATTENDANCE_LABEL, type RiIndicator, type RiSdr } from "@/lib/crm/revenueIntel";
import { Empty, label, useRi } from "./RiParts";

const show = (v: number | null, suffix = "") => (v == null ? "Sem dados" : `${v}${suffix}`);

/** Um indicador com o denominador sempre visível. Sem dados não vira zero. */
function Ind({ title, value, base, ids, note }: { title: string; value: string; base: string; ids?: string[]; note?: string }) {
  const { drill } = useRi();
  return (
    <section aria-label={title} className="rounded-xl border bg-card p-4">
      <h3 className="text-xs text-muted-foreground">{title}</h3>
      <button type="button" disabled={!ids?.length} onClick={() => ids?.length && drill(title, ids)} className="mt-1 block text-left text-2xl font-bold tracking-tight tabular-nums enabled:hover:text-primary disabled:cursor-default">{value}</button>
      <p className="mt-1 text-xs text-muted-foreground">Base: {base}</p>
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}
const count = (i: RiIndicator, what: string) => <Ind key={what} title={what} value={show(i.valor)} base={`${i.n} ${i.n === 1 ? "reunião com briefing" : "reuniões com briefing"}`} ids={i.ids} />;

/** Eficiência do SDR: o que a qualificação antecipou e o que só apareceu na reunião. Só administradores. */
export function SdrView() {
  const { labels } = useRi();
  const q = useQuery({ queryKey: ["crm-ri-sdr"], queryFn: () => crmCall<{ sdr: RiSdr }>("ri_sdr") });
  if (q.isLoading) return <div className="flex h-40 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  if (q.isError || !q.data) return <Empty>{(q.error as Error)?.message ?? "Não foi possível carregar os indicadores do SDR."}</Empty>;
  const s = q.data.sdr;
  return (
    <div className="space-y-4">
      <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">Estes números não usam os filtros da tela. Cada um mostra a base usada; “Sem dados” significa que ainda não há reuniões para medir, não desempenho zero.</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Ind title="Reuniões analisadas" value={show(s.reunioes_analisadas.valor)} base={`${s.reunioes_analisadas.n} transcrições no sistema`} ids={s.reunioes_analisadas.ids} />
        <Ind title="Com briefing do SDR" value={show(s.com_briefing.valor)} base={`${s.com_briefing.n} reuniões comerciais analisadas`} ids={s.com_briefing.ids} />
        <Ind title="Cobertura dos formulários" value={show(s.cobertura_formulario.valor, "%")} base={`${s.cobertura_formulario.n} reuniões com respostas guardadas no agendamento`} ids={s.cobertura_formulario.ids} note="Média dos campos respondidos entre os que se aplicavam ao contato." />
        <Ind title="Conversão posterior" value={show(s.conversao.valor, "%")} base={`${s.conversao.n} negócios fechados (${s.conversao.ganhos} ganhos, ${s.conversao.perdidos} perdidos)`} ids={s.conversao.ids} note={`${s.conversao.em_aberto} ainda em aberto, fora da conta.`} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {count(s.objecoes_antecipadas, "Objeções antecipadas")}
        {count(s.objecoes_novas, "Objeções novas na reunião")}
        {count(s.lacunas_evitaveis, "Lacunas de qualificação evitáveis")}
        {count(s.nao_antecipaveis, "Informações não antecipáveis")}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Ind title="Nota antes da reunião" value={show(s.score_pre.valor)} base={`${s.score_pre.n} reuniões com nota no cadastro`} ids={s.score_pre.ids} note="Nota do cadastro no dia do agendamento." />
        <Ind title="Nota depois da reunião" value={show(s.score_pos.valor)} base={`${s.score_pos.n} reuniões com qualificação completa`} ids={s.score_pos.ids} note="Escala diferente da nota do cadastro: comparar lado a lado, sem subtrair." />
        <Ind title="Taxa de agendamento" value={show(s.agendamento.valor, "%")} base={`${s.agendamento.n} conversas com horários oferecidos (${s.agendamento.agendadas} agendadas)`} />
        <Ind title="Encaminhamentos sem reunião" value={show(s.encaminhamentos_sem_reuniao.valor)} base={`${s.encaminhamentos_sem_reuniao.n} conversas com horários oferecidos`} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <section aria-label="Comparecimento às reuniões" className="rounded-xl border bg-card p-4">
          <h3 className="text-xs text-muted-foreground">Comparecimento às reuniões</h3>
          <p className="mt-1 text-2xl font-bold tracking-tight tabular-nums">{show(s.comparecimento.valor, "%")}</p>
          <p className="mt-1 text-xs text-muted-foreground">Base: {s.comparecimento.n} de {s.comparecimento.vencidas} reuniões vencidas com situação confirmada (cobertura {show(s.comparecimento.cobertura, "%")}). Ausência confirmada: {show(s.comparecimento.ausencia, "%")}.</p>
          <ul className="mt-2 space-y-1 text-sm">{Object.entries(s.comparecimento.por).map(([k, n]) => <li key={k} className="flex justify-between gap-3"><span>{ATTENDANCE_LABEL[k] ?? k}</span><span className="tabular-nums font-medium">{n}</span></li>)}</ul>
          <p className="mt-2 text-xs text-muted-foreground">Transcrição prova que a reunião aconteceu. Falta de transcrição não prova ausência: essas reuniões ficam “não verificadas” e fora da taxa até alguém confirmar, na aba Homologação.</p>
        </section>
        <section aria-label="Contexto pré-reunião das transcrições" className="rounded-xl border bg-card p-4">
          <h3 className="text-xs text-muted-foreground">Contexto pré-reunião das transcrições</h3>
          <ul className="mt-2 space-y-1 text-sm">{Object.entries(s.contexto).map(([k, n]) => <li key={k} className="flex justify-between gap-3"><span>{label(labels, "contexto", k)}</span><span className="tabular-nums font-medium">{n}</span></li>)}</ul>
          <p className="mt-2 text-xs text-muted-foreground">Briefing que não foi registrado antes da reunião nunca é criado depois.</p>
        </section>
      </div>
    </div>
  );
}
