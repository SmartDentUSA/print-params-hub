import { useState } from "react";
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { monthLabel, type RiBucket, type RiOverview } from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";
import { Bars, convText, Empty, Figure, Heat, label, Quote, rate, SmallSample, useRi, Viz } from "./RiParts";

const POP = "Reuniões comerciais (apresentação, demonstração, negociação e follow-up) analisadas pelo motor atual, dentro dos filtros da tela. Reuniões internas, treinamentos, pós-venda e trechos curtos ficam fora.";
const CONV = "Ganhos ÷ (ganhos + perdidos) dos negócios do CRM ligados à reunião. Negócios em aberto e reuniões sem negócio não entram na conta.";
const chartTip = { contentStyle: { background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 8, fontSize: 12, color: "hsl(var(--popover-foreground))" } };
const axis = { tick: { fontSize: 11, fill: "hsl(var(--muted-foreground))" }, tickLine: false, axisLine: false } as const;
const buckets = (xs: RiBucket[], group: string, labels: RiOverview["labels"], total: number, withConv = false) =>
  xs.map((b) => ({ key: b.k, label: label(labels, group, b.k), value: b.n, right: `${b.n} de ${total}`, ids: b.ids, hint: withConv ? `Conversão: ${convText(b.ganhos, b.perdidos)}` : undefined }));

type P = { d: RiOverview };

export function ExecutiveView({ d }: P) {
  const { labels, drill, open, openDeal } = useRi();
  const e = d.executiva, n = e.apresentacoes.n, p = d.processamento;
  const qual = e.qualificacao.filter((q) => q.k === "quente" || q.k === "morno").reduce((s, q) => s + q.n, 0);
  const shade: Record<string, string> = { quente: "bg-primary", morno: "bg-primary/60", frio: "bg-primary/30", incompleta: "bg-muted-foreground/30" };
  return (
    <div className="space-y-4">
      <SmallSample n={n} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Figure title="Apresentações comerciais analisadas" value={String(n)} sub={p.nao_comerciais === 1 ? "1 reunião não comercial ficou fora" : `${p.nao_comerciais} reuniões não comerciais ficaram fora`} ids={e.apresentacoes.ids} method={{ calculo: "Contagem das reuniões classificadas como comerciais na triagem.", populacao: POP }} />
        <Figure title="Conversão após apresentação" value={e.conversao.taxa != null ? `${e.conversao.taxa}%` : "—"} sub={`${e.conversao.ganhos} ganhos · ${e.conversao.perdidos} perdidos · ${e.conversao.abertos} em aberto · ${e.conversao.sem_vinculo} sem negócio`} ids={[...e.conversao.ids_ganhos, ...e.conversao.ids_perdidos]} method={{ calculo: CONV, populacao: POP }} />
        <Figure title="Cross-sell fundamentado" value={String(e.cross_sell.fundamentadas)} sub={`de ${e.cross_sell.oportunidades} produtos elegíveis não explorados, em ${e.cross_sell.reunioes} reuniões`} ids={e.cross_sell.ids} method={{ calculo: "Produtos que a base técnica confirma servir ao que o cliente faz e que o vendedor não tratou. “Fundamentado” = com fonte da base técnica registrada.", populacao: POP }} />
        <Figure title="Clientes qualificados" value={n ? `${qual} de ${n}` : "—"} sub="quentes ou mornos, com qualificação suficiente" ids={e.qualificacao.filter((q) => q.k === "quente" || q.k === "morno").flatMap((q) => q.ids)} method={{ calculo: "Média ponderada das seis dimensões conhecidas (necessidade 20, aderência 20, financeiro 15, autoridade 15, urgência 15, engajamento 15). Com menos de 60% do peso conhecido a qualificação é “incompleta”. Não é probabilidade de compra.", populacao: POP }} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Viz title="Distribuição da qualificação" decision="Onde concentrar o esforço do time: quem está pronto, quem precisa de mais diagnóstico." method={{ calculo: "Quente ≥ 70, morno 45–69, frio < 45. “Incompleta” = faltou informação para qualificar (não é nota baixa).", populacao: POP }}>
          {n ? (
            <>
              <div className="flex h-8 overflow-hidden rounded-md">{e.qualificacao.filter((q) => q.n).map((q) => <button key={q.k} type="button" title={`${label(labels, "classificacao", q.k)}: ${q.n}`} onClick={() => drill(`Qualificação: ${label(labels, "classificacao", q.k)}`, q.ids)} className={cn("h-full", shade[q.k])} style={{ width: `${(q.n / n) * 100}%` }} />)}</div>
              <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">{e.qualificacao.map((q) => <li key={q.k} className="flex items-center gap-2"><span className={cn("h-3 w-3 rounded-sm", shade[q.k])} />{label(labels, "classificacao", q.k)}<span className="ml-auto tabular-nums text-muted-foreground">{q.n}</span></li>)}</ul>
              {d.compradores.dimensoes_desconhecidas[0]?.n > 0 && <p className="mt-3 text-xs text-muted-foreground">Informação que mais falta: {d.compradores.dimensoes_desconhecidas.filter((x) => x.n).slice(0, 3).map((x) => `${label(labels, "dimensao", x.dimensao)} (${x.n} de ${n})`).join(" · ")}.</p>}
            </>
          ) : <Empty>Nenhuma apresentação comercial analisada neste recorte.</Empty>}
        </Viz>
        <Viz title="Evolução mensal" decision="Se o volume de apresentações e os fechamentos estão subindo ou caindo." method={{ calculo: "Por mês da reunião: apresentações analisadas, clientes qualificados e negócios ganhos ligados a elas.", populacao: POP }}>
          {e.evolucao.length ? (
            <div className="h-56"><ResponsiveContainer><ComposedChart data={e.evolucao.map((m) => ({ ...m, mes: monthLabel(m.mes) }))}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" /><XAxis dataKey="mes" {...axis} /><YAxis allowDecimals={false} width={24} {...axis} /><Tooltip {...chartTip} />
              <Bar dataKey="reunioes" name="Apresentações" fill="hsl(var(--primary) / 0.35)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              <Line dataKey="qualificadas" name="Qualificados" stroke="hsl(var(--primary))" strokeWidth={2} dot isAnimationActive={false} />
              <Line dataKey="ganhos" name="Ganhos" stroke="hsl(var(--accent-foreground))" strokeDasharray="4 3" strokeWidth={2} dot isAnimationActive={false} />
            </ComposedChart></ResponsiveContainer></div>
          ) : <Empty>Sem reuniões com data neste recorte.</Empty>}
        </Viz>
        {!!e.qualificacao_sdr?.n && (
          <Viz title="Qualificação do SDR: antes × depois" decision="O que a qualificação pelo WhatsApp antecipou e quais perguntas e conteúdos melhorar. Mudanças no agente só com aprovação." ids={e.qualificacao_sdr.ids} method={{ calculo: "Compara o briefing guardado no agendamento com o que apareceu na reunião. O que só dava para descobrir na demonstração não conta contra o SDR.", populacao: "Apresentações analisadas que foram agendadas com briefing pré-reunião." }}>
            <p className="text-sm">{e.qualificacao_sdr.n} reunião(ões) com briefing · {e.qualificacao_sdr.objecoes_antecipadas} objeção(ões) antecipada(s) · {e.qualificacao_sdr.objecoes_novas} nova(s) na reunião</p>
            {([["Perguntas que cabiam antes", e.qualificacao_sdr.perguntas], ["Melhorias sugeridas", e.qualificacao_sdr.melhorias]] as const).map(([title, items]) => !!items.length && (
              <div key={title} className="mt-3"><p className="text-xs font-semibold text-muted-foreground">{title}</p><ul className="mt-1 space-y-1 text-sm">{items.map((x, i) => <li key={i}><button type="button" className="text-left hover:text-primary" onClick={() => open(x.id)}>{x.texto}</button></li>)}</ul></div>
            ))}
          </Viz>
        )}
        <Viz title="Principais barreiras comerciais" decision="Quais objeções estão travando negócios e pedem argumento ou material." method={{ calculo: "Objeções sem resolução confirmada pelo cliente (não resolvida, não respondida ou sem confirmação). Resposta do vendedor sozinha não conta como resolução.", populacao: POP }}>
          <Bars title="Barreira" items={e.barreiras.map((b) => ({ key: b.sub, label: label(labels, "objecao_sub", b.sub), value: b.abertas, right: `${b.abertas} em aberto · ${b.reunioes} reuniões`, ids: b.ids, hint: label(labels, "objecao_categoria", b.categoria) }))} />
        </Viz>
        <Viz title="Oportunidades prioritárias" decision="Quais negócios abertos merecem ação do gestor esta semana." method={{ calculo: "Clientes quentes ou mornos cujo negócio ainda não foi ganho nem perdido, do mais forte para o mais fraco.", populacao: POP }}>
          {e.prioritarias.length ? (
            <ul className="divide-y text-sm">{e.prioritarias.map((o) => (
              <li key={o.id} className="flex items-center gap-3 py-2">
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => open(o.id)}>
                  <span className="block truncate font-medium hover:text-primary">{o.cliente} <span className="font-normal text-muted-foreground">· {o.vendedor}</span></span>
                  <span className="block truncate text-xs text-muted-foreground">{label(labels, "classificacao", o.classificacao)}{o.objecao_aberta ? " · objeção em aberto" : ""}{o.proximo_passo ? ` · ${o.proximo_passo}` : ""}</span>
                </button>
                {o.deal_id && <Button variant="outline" size="sm" onClick={() => openDeal(o)}>Negócio <ArrowUpRight className="h-3.5 w-3.5" /></Button>}
              </li>
            ))}</ul>
          ) : <Empty>Nenhum negócio aberto com cliente qualificado.</Empty>}
        </Viz>
      </div>
      <Viz title="Recomendações para a gestão" decision="O que mudar no time, no roteiro e no material com base nas reuniões." method={{ calculo: `Regras fixas sobre os indicadores desta tela (principal barreira, categoria menos explorada, informação que mais falta, competência mais fraca, concorrente mais presente). Só aparecem com pelo menos ${d.min_amostra} apresentações.`, populacao: POP }}>
        {e.recomendacoes.length ? (
          <ol className="grid gap-3 md:grid-cols-2">{e.recomendacoes.map((r, i) => {
            const [kind, key] = r.base.split(":"), group = { objecao: "objecao_sub", dimensao: "dimensao", competencia: "competencia" }[kind];
            return (
              <li key={i} className="rounded-lg border p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">{r.titulo}</p>
                <p className="mt-1 text-sm font-medium">{group ? label(labels, group, key) : key}</p>
                <p className="mt-1 text-sm text-muted-foreground">{r.texto}</p>
                <button type="button" className="mt-2 text-xs font-medium text-primary hover:underline" onClick={() => drill(r.titulo, r.ids)}>Ver as {r.ids.length} reuniões</button>
              </li>
            );
          })}</ol>
        ) : <Empty>{d.amostra_ok ? "Nenhum ponto de atenção passou dos limites definidos." : `As recomendações aparecem a partir de ${d.min_amostra} apresentações comerciais analisadas.`}</Empty>}
      </Viz>
      <p className="text-xs text-muted-foreground">
        Cobertura: {p.analisadas} de {p.completas} reuniões completas analisadas{p.cobertura_pct != null ? ` (${p.cobertura_pct}%)` : ""} · {p.fragmentos} {p.fragmentos === 1 ? "trecho curto" : "trechos curtos"} fora da análise · {p.evidencias.verificadas} de {p.evidencias.total} falas citadas conferidas na transcrição
        {e.receita_potencial.n > 0 && <> · <button type="button" className="underline" onClick={() => drill("Valores ditos em reunião (negócios abertos)", e.receita_potencial.ids)}>{e.receita_potencial.total.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 })} em valores ditos em {e.receita_potencial.n} reuniões abertas</button></>}
      </p>
    </div>
  );
}

export function BuyersView({ d }: P) {
  const { labels } = useRi();
  const c = d.compradores, n = c.n;
  const m = (calculo: string) => ({ calculo, populacao: POP });
  const cmp: Array<[string, (g: typeof c.comparacao.ganhos) => string]> = [
    ["Reuniões", (g) => String(g.n)], ["Qualificação média", (g) => g.score_medio != null ? String(g.score_medio) : "—"], ["Informação conhecida", (g) => g.cobertura_media != null ? `${g.cobertura_media}%` : "—"],
    ["Objeções por reunião", (g) => g.objecoes_media != null ? String(g.objecoes_media).replace(".", ",") : "—"], ["Com objeção em aberto", (g) => g.n ? `${g.com_objecao_aberta} de ${g.n}` : "—"], ["Retorno (ROI) discutido", (g) => g.n ? `${g.roi_discutido} de ${g.n}` : "—"], ["Sinais de compra por reunião", (g) => g.sinais_compra_media != null ? String(g.sinais_compra_media).replace(".", ",") : "—"],
  ];
  const convTable = (rows: RiBucket[], group?: string) => rows.length ? (
    <table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-1 font-medium">Recorte</th><th className="pb-1 text-right font-medium">Reuniões</th><th className="pb-1 text-right font-medium">Ganhos</th><th className="pb-1 text-right font-medium">Perdidos</th><th className="pb-1 text-right font-medium">Conversão</th></tr></thead>
      <tbody>{rows.map((b) => <tr key={b.k} className="border-t"><td className="py-1.5">{group ? label(labels, group, b.k) : b.k}</td><td className="py-1.5 text-right tabular-nums">{b.n}</td><td className="py-1.5 text-right tabular-nums">{b.ganhos}</td><td className="py-1.5 text-right tabular-nums">{b.perdidos}</td><td className="py-1.5 text-right tabular-nums">{rate(b.ganhos, b.perdidos)}</td></tr>)}</tbody></table>
  ) : <Empty>Sem registros neste recorte.</Empty>;
  return (
    <div className="space-y-4">
      <SmallSample n={n} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Viz title="Motivadores de compra" decision="Qual promessa colocar na frente em campanhas e apresentações." method={m("Reuniões em que o cliente declarou cada motivador; a conversão usa os negócios fechados dessas reuniões.")}><Bars title="Motivador" items={buckets(c.motivadores, "motivador", labels, n, true)} /></Viz>
        <Viz title="Aplicações clínicas desejadas" decision="Quais procedimentos puxam a demanda e devem guiar a demonstração." method={m("Reuniões em que o cliente disse realizar ou querer realizar cada aplicação.")}><Bars title="Aplicação" items={buckets(c.aplicacoes, "aplicacao", labels, n, true)} /></Viz>
        <Viz title="Dores operacionais e financeiras" decision="Que problema o cliente quer resolver — base do discurso de valor." method={m("Reuniões com ao menos uma dor declarada de cada tipo. As falas abaixo foram conferidas na transcrição.")}>
          <Bars title="Dor" items={buckets(c.dores_tipo, "dor", labels, n)} />
          {!!c.dores.length && <div className="mt-3 space-y-2">{c.dores.slice(0, 4).map((x, i) => <Quote key={i} text={x.texto} who={label(labels, "dor", x.tipo)} client={x.cliente} id={x.id} />)}</div>}
        </Viz>
        <Viz title="Convertidos × não convertidos" decision="O que diferencia as reuniões que viraram venda das que foram perdidas." method={{ calculo: "Médias das reuniões cujo negócio foi ganho e das que foi perdido. Negócios em aberto ficam fora.", populacao: POP }}>
          {c.comparacao.ganhos.n + c.comparacao.perdidos.n ? (
            <table className="w-full text-sm"><thead><tr className="text-xs text-muted-foreground"><th className="pb-1 text-left font-medium">Indicador</th><th className="pb-1 text-right font-medium">Convertidos</th><th className="pb-1 text-right font-medium">Não convertidos</th></tr></thead>
              <tbody>{cmp.map(([k, f]) => <tr key={k} className="border-t"><td className="py-1.5">{k}</td><td className="py-1.5 text-right font-medium tabular-nums">{f(c.comparacao.ganhos)}</td><td className="py-1.5 text-right font-medium tabular-nums">{f(c.comparacao.perdidos)}</td></tr>)}</tbody></table>
          ) : <Empty>Ainda não há negócio fechado ligado às reuniões analisadas.</Empty>}
        </Viz>
        <Viz title="Maturidade digital" decision="Se o discurso deve ser de entrada no digital ou de expansão." method={m("Nível declarado ou observado na reunião; “não informada” quando a conversa não permitiu saber.")}><Bars title="Maturidade" items={buckets(c.maturidade, "maturidade", labels, n, true)} /></Viz>
        <Viz title="Equipamentos instalados" decision="O que os clientes já têm — base para compatibilidade e complemento." method={m("Reuniões em que o cliente disse possuir cada tipo de equipamento.")}><Bars title="Equipamento" items={buckets(c.equipamentos, "equipamento", labels, n)} /></Viz>
        <Viz title="Perfil de comunicação observado" decision="Como adaptar a abordagem. É uma hipótese de comunicação, não um diagnóstico psicológico." method={m("Estilo observado na conversa; “sem evidência suficiente” quando a reunião não permite inferir.")}><Bars title="Perfil" items={buckets(c.perfis, "estilo", labels, n, true)} /></Viz>
        <Viz title="Sinais de compra e de risco" decision="Quais falas indicam avanço ou perigo — para treinar o time a reconhecê-las." method={m("Falas dos clientes registradas como sinal positivo ou de risco nas reuniões mais recentes.")}>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-2"><p className="text-xs font-semibold">Sinais positivos</p>{c.sinais_compra.length ? c.sinais_compra.slice(0, 4).map((x, i) => <Quote key={i} text={x.texto} client={x.cliente} id={x.id} />) : <p className="text-xs text-muted-foreground">Nenhum registrado.</p>}</div>
            <div className="space-y-2"><p className="text-xs font-semibold">Sinais de risco</p>{c.sinais_risco.length ? c.sinais_risco.slice(0, 4).map((x, i) => <Quote key={i} text={x.texto} client={x.cliente} id={x.id} />) : <p className="text-xs text-muted-foreground">Nenhum registrado.</p>}</div>
          </div>
        </Viz>
        <Viz title="Conversão por produto de interesse" decision="Quais interesses de entrada viram venda." method={{ calculo: CONV, populacao: POP }}>{convTable(c.conversao_interesse)}</Viz>
        <Viz title="Conversão por perfil do cliente" decision="Quais perfis profissionais convertem mais." method={{ calculo: CONV + " O perfil é a área de atuação do cadastro do CRM.", populacao: POP }}>{convTable(c.conversao_perfil)}</Viz>
      </div>
    </div>
  );
}

export function SellersView({ d }: P) {
  const { labels, drill, open } = useRi();
  const [sel, setSel] = useState<string | null>(null);
  const skills = Object.keys(labels.competencia ?? {});
  const s = d.vendedores.find((v) => v.key === sel) ?? d.vendedores[0];
  if (!d.vendedores.length) return <Empty>Nenhuma reunião comercial analisada neste recorte.</Empty>;
  return (
    <div className="space-y-4">
      {d.vendedores.some((v) => !v.amostra_ok) && <p role="note" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900">Vendedores com menos de {d.min_amostra} reuniões analisadas aparecem sem nota geral e sem ordem de classificação: a amostra não permite comparar.</p>}
      <Viz title="Matriz de competências" decision="Onde cada vendedor precisa de treino e onde é referência para o time." method={{ calculo: "Média (0 a 100) de cada competência nas reuniões em que ela pôde ser observada. Célula vazia = sem evidência, não é nota baixa. O número pequeno é a quantidade de reuniões avaliadas.", populacao: POP }}>
        <Heat caption="Competências por vendedor" corner="Vendedor" rows={d.vendedores.map((v) => ({ key: v.key, label: v.nome, sub: `${v.reunioes} ${v.reunioes === 1 ? "reunião" : "reuniões"}` }))} cols={skills.map((k) => ({ key: k, label: labels.competencia[k] }))}
          cell={(row, col) => { const v = d.vendedores.find((x) => x.key === row)!, c = v.competencias[col]; return c?.media == null ? null : { text: String(c.media), strength: c.media / 100, ids: v.ids, title: `${c.n} ${c.n === 1 ? "reunião avaliada" : "reuniões avaliadas"}` }; }} />
      </Viz>
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Vendedor">{d.vendedores.map((v) => <button key={v.key} type="button" role="tab" aria-selected={v.key === s.key} onClick={() => setSel(v.key)} className={cn("rounded-full border px-3 py-1 text-sm", v.key === s.key ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted")}>{v.nome}</button>)}</div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Viz title={`${s.nome}: resultado e escuta`} decision="Se o desempenho na reunião aparece no resultado real do CRM." ids={s.ids} method={{ calculo: `${CONV} A nota geral é a média das competências observadas e só aparece com ${d.min_amostra} reuniões ou mais. Fala = parcela estimada de fala do vendedor.`, populacao: POP }}>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-xs text-muted-foreground">Nota geral</dt><dd className="text-2xl font-bold tabular-nums">{s.amostra_ok && s.score != null ? s.score : "—"}</dd>{!s.amostra_ok && <dd className="text-xs text-muted-foreground">amostra insuficiente</dd>}</div>
            <div><dt className="text-xs text-muted-foreground">Conversão no CRM</dt><dd className="text-2xl font-bold tabular-nums">{rate(s.ganhos, s.perdidos)}</dd><dd className="text-xs text-muted-foreground">{s.ganhos} ganhos · {s.perdidos} perdidos · {s.abertos} abertos</dd></div>
          </dl>
          {s.fala_pct != null ? (
            <div className="mt-4"><div className="flex justify-between text-xs"><span>Vendedor fala {s.fala_pct}%</span><span>Cliente fala {100 - s.fala_pct}%</span></div><div className="mt-1 flex h-2.5 overflow-hidden rounded-full bg-muted"><div className="bg-primary" style={{ width: `${s.fala_pct}%` }} /></div></div>
          ) : <p className="mt-4 text-xs text-muted-foreground">Proporção de fala não estimada nestas transcrições.</p>}
          {s.por_tipo.length > 1 && <p className="mt-3 text-xs text-muted-foreground">Por tipo de reunião: {s.por_tipo.map((t) => `${label(labels, "tipo", t.tipo)} ${t.score ?? "—"} (${t.n})`).join(" · ")}</p>}
          {s.evolucao.length > 1 && <p className="mt-1 text-xs text-muted-foreground">Evolução mensal: {s.evolucao.map((m) => `${monthLabel(m.mes)} ${m.score ?? "—"} (${m.n})`).join(" → ")}</p>}
        </Viz>
        <Viz title="Forças e gargalos" decision="O que reforçar e o que corrigir primeiro." method={{ calculo: "As três competências com maior e menor média, entre as observadas em pelo menos duas reuniões.", populacao: POP }}>
          <p className="text-xs font-semibold">Principais forças</p>
          <ul className="mb-3 mt-1 list-disc pl-4 text-sm">{s.forcas.length ? s.forcas.map((k) => <li key={k}>{labels.competencia[k]} <span className="text-muted-foreground">({s.competencias[k].media})</span></li>) : <li className="list-none text-xs text-muted-foreground">Ainda sem competência observada em duas reuniões.</li>}</ul>
          <p className="text-xs font-semibold">Gargalos recorrentes</p>
          <ul className="mt-1 list-disc pl-4 text-sm">{s.gargalos.length ? s.gargalos.map((k) => <li key={k}>{labels.competencia[k]} <span className="text-muted-foreground">({s.competencias[k].media})</span></li>) : <li className="list-none text-xs text-muted-foreground">Ainda sem competência observada em duas reuniões.</li>}</ul>
        </Viz>
        <Viz title="Coaching individual" decision="Três ações práticas para a próxima conversa com este vendedor." method={{ calculo: "Recomendações geradas a partir das reuniões mais recentes do vendedor, cada uma ligada à reunião de origem.", populacao: POP }}>
          {s.coaching.length ? <ol className="space-y-2 text-sm">{s.coaching.map((c, i) => <li key={i} className="rounded-md border p-2"><p className="font-medium">{c.tema}</p><p className="text-muted-foreground">{c.recomendacao}</p>{c.exemplo && <p className="mt-1 text-xs italic">“{c.exemplo}”</p>}<button type="button" className="mt-1 text-xs text-primary hover:underline" onClick={() => open(c.id)}>Ver a reunião</button></li>)}</ol> : <Empty>Sem recomendações registradas.</Empty>}
          <button type="button" className="mt-2 text-xs text-primary hover:underline" onClick={() => drill(`Reuniões de ${s.nome}`, s.ids)}>Ver as {s.ids.length} reuniões</button>
        </Viz>
      </div>
    </div>
  );
}

export function ObjectionsView({ d }: P) {
  const { labels, drill } = useRi();
  const o = d.objecoes, top = o.pareto.slice(0, 10);
  const [sel, setSel] = useState<string | null>(null);
  const cur = top.find((x) => x.sub === sel) ?? top[0];
  if (!top.length) return <Empty>Nenhuma objeção registrada nas reuniões comerciais deste recorte.</Empty>;
  const total = top.reduce((s, x) => s + x.reunioes, 0);
  let acc = 0;
  const data = top.map((x) => { acc += x.reunioes; return { sub: x.sub, nome: label(labels, "objecao_sub", x.sub), reunioes: x.reunioes, acumulado: Math.round((acc / total) * 100) }; });
  const cats = Object.keys(o.heat), maxHeat = Math.max(1, ...cats.flatMap((c) => Object.values(o.heat[c])));
  return (
    <div className="space-y-4">
      <SmallSample n={o.n_reunioes} />
      <Viz title="Pareto das objeções" decision="Quais poucas objeções concentram a maior parte da resistência — onde um bom argumento rende mais." method={{ calculo: "As dez objeções específicas presentes em mais reuniões (perguntas simples não contam) e o percentual acumulado entre elas.", populacao: POP }}>
        <p className="mb-2 text-xs text-muted-foreground">{o.reunioes_com} de {o.n_reunioes} reuniões tiveram ao menos uma objeção · {o.total} ocorrências</p>
        <div className="h-72"><ResponsiveContainer><ComposedChart data={data} margin={{ bottom: 80, left: 48 }} onClick={(e) => { const sub = (e?.activePayload?.[0]?.payload as { sub?: string } | undefined)?.sub; if (sub) setSel(sub); }}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" /><XAxis dataKey="nome" interval={0} angle={-30} textAnchor="end" height={10} tickFormatter={(v: string) => v.length > 26 ? `${v.slice(0, 25)}…` : v} {...axis} /><YAxis yAxisId="l" allowDecimals={false} width={24} {...axis} /><YAxis yAxisId="r" orientation="right" domain={[0, 100]} unit="%" width={36} {...axis} /><Tooltip {...chartTip} />
          <Bar yAxisId="l" dataKey="reunioes" name="Reuniões" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} cursor="pointer" isAnimationActive={false} />
          <Line yAxisId="r" dataKey="acumulado" name="Acumulado" unit="%" stroke="hsl(var(--muted-foreground))" strokeWidth={2} dot isAnimationActive={false} />
        </ComposedChart></ResponsiveContainer></div>
      </Viz>
      <div className="grid gap-4 xl:grid-cols-5">
        <Viz className="xl:col-span-3" title="Resolução e conversão por objeção" decision="Quais objeções o time resolve de fato e quais custam negócios." method={{ calculo: `Incidência = reuniões com a objeção ÷ reuniões analisadas. Resolução confirmada = ocorrências em que o cliente confirmou estar satisfeito ÷ ocorrências. ${CONV}`, populacao: POP }}>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-1 font-medium">Objeção</th><th className="pb-1 text-right font-medium">Incidência</th><th className="pb-1 text-right font-medium">Resolução confirmada</th><th className="pb-1 text-right font-medium">Conversão</th><th className="pb-1 font-medium">Surge mais no</th></tr></thead>
            <tbody>{top.map((x) => {
              const mom = Object.entries(x.momentos).sort((a, b) => b[1] - a[1])[0];
              return (
                <tr key={x.sub} className={cn("cursor-pointer border-t hover:bg-muted/50", cur.sub === x.sub && "bg-muted/60")} onClick={() => setSel(x.sub)}>
                  <td className="py-1.5"><span className="font-medium">{label(labels, "objecao_sub", x.sub)}</span><span className="block text-xs text-muted-foreground">{label(labels, "objecao_categoria", x.categoria)}</span></td>
                  <td className="py-1.5 text-right tabular-nums">{x.incidencia_pct ?? "—"}% <span className="text-xs text-muted-foreground">({x.reunioes}{x.clientes != null && x.clientes !== x.reunioes ? ` · ${x.clientes} ${x.clientes === 1 ? "cliente" : "clientes"}` : ""})</span>{!!x.sdr?.antecipavel && <span className="block text-xs text-muted-foreground">{x.sdr.antecipavel} podiam ser antecipadas pelo SDR</span>}</td>
                  <td className="py-1.5 text-right tabular-nums">{x.resolvidas} de {x.n}</td>
                  <td className="py-1.5 text-right tabular-nums">{rate(x.ganhos, x.perdidos)} <span className="text-xs text-muted-foreground">({x.ganhos}/{x.ganhos + x.perdidos})</span></td>
                  <td className="py-1.5">{mom?.[1] ? label(labels, "momento", mom[0]) : "—"}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        </Viz>
        <Viz className="xl:col-span-2" title="Momento em que as objeções surgem" decision="Se o tema deve ser antecipado no material, tratado na apresentação ou preparado para o fechamento." method={{ calculo: "Posição da fala do cliente dentro da transcrição, dividida em três terços, por categoria.", populacao: POP }}>
          <Heat caption="Categoria de objeção por momento da reunião" corner="Categoria" rows={cats.map((c) => ({ key: c, label: label(labels, "objecao_categoria", c) }))} cols={["inicio", "meio", "fim"].map((k) => ({ key: k, label: label(labels, "momento", k) }))}
            cell={(r, c) => { const v = o.heat[r]?.[c] ?? 0; return v ? { text: String(v), strength: v / maxHeat } : null; }} />
          {o.evolucao.length > 1 && <p className="mt-3 text-xs text-muted-foreground">Evolução mensal: {o.evolucao.map((m) => `${monthLabel(m.mes)} ${m.total}`).join(" → ")}</p>}
        </Viz>
      </div>
      <Viz title={`Em detalhe: ${label(labels, "objecao_sub", cur.sub)}`} decision="Como o time respondeu, o que funcionou e o que comercial e marketing devem fazer." ids={cur.ids} method={{ calculo: "Argumentos usados pelos vendedores com a situação da objeção e o resultado do negócio; um argumento só é tratado como eficaz quando o cliente confirmou a resolução. Evidências são falas conferidas na transcrição.", populacao: POP }}>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-2"><p className="text-xs font-semibold">Evidências reais</p>{cur.evidencias.length ? cur.evidencias.map((e, i) => <Quote key={i} text={e.fala} who={[e.timestamp, e.interlocutor].filter(Boolean).join(" ")} client={e.cliente} id={e.id} />) : <p className="text-xs text-muted-foreground">Nenhuma fala conferida na transcrição.</p>}
            {!!cur.especificas.length && <p className="text-xs text-muted-foreground">Pontos exatos: {cur.especificas.join(" · ")}</p>}</div>
          <div className="space-y-2"><p className="text-xs font-semibold">Argumentos utilizados</p>
            {cur.argumentos.length ? cur.argumentos.map((a, i) => <div key={i} className="rounded-md border p-2 text-sm"><p>{a.texto}</p><p className="mt-1 text-xs text-muted-foreground">{label(labels, "objecao_situacao", a.situacao)} · negócio: {label(labels, "resultado", a.outcome).toLowerCase()}</p></div>) : <p className="text-xs text-muted-foreground">Nenhum argumento registrado.</p>}</div>
          <div className="space-y-2"><p className="text-xs font-semibold">Recomendações</p>
            {cur.recomendacoes.length ? <ul className="list-disc space-y-1 pl-4 text-sm">{cur.recomendacoes.map((r, i) => <li key={i}>{r}</li>)}</ul> : <p className="text-xs text-muted-foreground">Sem recomendação: poucas ocorrências ou objeção bem resolvida.</p>}
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => drill(label(labels, "objecao_sub", cur.sub), cur.ids)}>Ver as {cur.ids.length} reuniões</button></div>
        </div>
      </Viz>
    </div>
  );
}

export function PortfolioView({ d }: P) {
  const { labels, open } = useRi();
  const p = d.portfolio, t = p.tecnica, claims = Object.entries(t.afirmacoes).sort((a, b) => b[1] - a[1]), claimTotal = claims.reduce((s, [, n]) => s + n, 0);
  const ELIG = "Produto “elegível” = a base técnica (Product RAG V3) ou a fala do cliente sustenta que ele serve ao que o cliente faz. Produto apenas não citado não entra.";
  const sellers = p.por_vendedor;
  return (
    <div className="space-y-4">
      <SmallSample n={d.executiva.apresentacoes.n} />
      <Viz title="Aplicações clínicas × categorias" decision="Para cada procedimento do cliente, quais categorias o time está deixando de apresentar." method={{ calculo: `Em cada célula: produtos trabalhados na reunião ÷ produtos elegíveis daquela categoria para clientes com aquela aplicação. ${ELIG}`, populacao: POP }}>
        <Heat caption="Exploração do portfólio por aplicação clínica e categoria" corner="Aplicação" rows={p.matriz.aplicacoes.map((a) => ({ key: a, label: label(labels, "aplicacao", a) }))} cols={p.matriz.categorias.map((c) => ({ key: c, label: c }))}
          cell={(r, c) => { const x = p.matriz.cells[`${r}|${c}`]; return x ? { text: `${x.explorados}/${x.elegiveis}`, strength: x.explorados / x.elegiveis, ids: x.ids, title: `${x.explorados} trabalhados de ${x.elegiveis} elegíveis` } : null; }} />
      </Viz>
      <div className="grid gap-4 xl:grid-cols-2">
        <Viz title="Cobertura real do portfólio" decision="Quais categorias elegíveis estão sendo de fato trabalhadas nas reuniões." method={{ calculo: `Produtos trabalhados (mencionados, demonstrados, ofertados, em proposta, adquiridos ou recusados) ÷ produtos elegíveis, por categoria. ${ELIG}`, populacao: POP }}>
          <Bars title="Categoria" max={100} items={p.cobertura.map((c) => ({ key: c.categoria, label: c.categoria, value: c.pct ?? 0, right: `${c.pct ?? 0}% · ${c.explorados} de ${c.elegiveis}`, ids: c.ids }))} />
        </Viz>
        <Viz title="Oportunidades de cross-sell" decision="Quais produtos oferecer agora a clientes que já passaram por apresentação." method={{ calculo: `Produtos elegíveis que o vendedor não tratou. “Com fonte” = elegibilidade apoiada na base técnica. “Já no CRM” = o cliente já tem oportunidade aberta para o produto (não é duplicada).`, populacao: POP }}>
          <Bars title="Cross-sell" items={p.cross_sell.map((c) => ({ key: c.produto, label: c.produto, value: c.n, right: `${c.n} ${c.n === 1 ? "cliente" : "clientes"}`, ids: c.ids, hint: [c.categoria, `${c.fundamentadas} com fonte`, c.base_instalada ? `${c.base_instalada} pela base instalada` : "", c.ja_no_crm ? `${c.ja_no_crm} já no CRM` : ""].filter(Boolean).join(" · ") }))} />
        </Viz>
        <Viz title="Exploração de categorias por vendedor" decision="Quem apresenta o portfólio inteiro e quem fica em uma só linha." method={{ calculo: `Produtos trabalhados ÷ elegíveis, por vendedor e categoria. ${ELIG}`, populacao: POP }}>
          <Heat caption="Exploração de categorias por vendedor" corner="Vendedor" rows={sellers.map((s) => ({ key: s.nome, label: s.nome }))} cols={p.matriz.categorias.map((c) => ({ key: c, label: c }))}
            cell={(r, c) => { const x = sellers.find((s) => s.nome === r)?.cats[c]; return x ? { text: `${x.explorados}/${x.elegiveis}`, strength: x.explorados / x.elegiveis } : null; }} />
        </Viz>
        <Viz title="Elegíveis menos explorados" decision="Quais produtos merecem entrar no roteiro padrão de apresentação." method={{ calculo: `Produtos elegíveis em pelo menos duas reuniões, do menos para o mais trabalhado. ${ELIG}`, populacao: POP }}>
          <Bars title="Pouco explorado" items={p.menos_explorados.map((x) => ({ key: x.produto, label: x.produto, value: x.elegiveis - x.explorados, right: `${x.explorados} de ${x.elegiveis} trabalhados`, ids: x.ids, hint: x.categoria }))} />
        </Viz>
        <Viz title="Produtos mais solicitados" decision="O que o cliente pede espontaneamente — sinal de demanda para estoque e campanha." method={{ calculo: "Reuniões em que o cliente confirmou interesse no produto.", populacao: POP }}>
          <Bars title="Solicitado" items={p.solicitados.map((x) => ({ key: x.produto, label: x.produto, value: x.n, right: `${x.n} ${x.n === 1 ? "reunião" : "reuniões"}`, ids: x.ids, hint: x.categoria }))} />
        </Viz>
        <Viz title="Oportunidades pela base instalada" decision="O que vender a quem já tem equipamento (próprio ou de concorrente)." method={{ calculo: "Produtos elegíveis não explorados cuja oportunidade vem de um equipamento que o cliente já possui.", populacao: POP }}>
          <Bars title="Base instalada" items={p.base_instalada.map((x) => ({ key: x.produto, label: x.produto, value: x.n, right: `${x.n} ${x.n === 1 ? "cliente" : "clientes"}`, ids: x.ids, hint: x.categoria }))} />
        </Viz>
      </div>
      <Viz title="Conferência com a base técnica" decision="Se o time está afirmando o que a base oficial sustenta, e o que falta cadastrar na base." method={{ calculo: "Cada afirmação técnica do vendedor é comparada com a Product RAG V3: validada (item revisado confirma), condicional (vale sob condições ou só há item não revisado), conflitante, desatualizada ou não verificada (a base não cobre).", populacao: POP }}>
        {claimTotal ? (
          <div className="grid gap-4 lg:grid-cols-3">
            <Bars title="Afirmações" items={claims.map(([k, n]) => ({ key: k, label: label(labels, "afirmacao", k), value: n, right: `${n} de ${claimTotal}` }))} />
            <div className="space-y-2"><p className="text-xs font-semibold">Afirmações em conflito com a base</p>{t.conflitos.length ? t.conflitos.slice(0, 4).map((c, i) => <button key={i} type="button" onClick={() => open(c.id)} className="block w-full rounded-md border p-2 text-left text-sm hover:bg-muted"><span className="block">“{c.afirmacao}”</span><span className="mt-1 block text-xs text-muted-foreground">{c.vendedor} · {c.justificativa}{c.fonte ? ` · Fonte: ${c.fonte}` : ""}</span></button>) : <p className="text-xs text-muted-foreground">Nenhuma afirmação contrária à base.</p>}</div>
            <div className="space-y-2"><p className="text-xs font-semibold">O que a base técnica não soube responder</p>{t.lacunas.length ? <ul className="list-disc space-y-1 pl-4 text-sm">{t.lacunas.slice(0, 6).map((l, i) => <li key={i}><button type="button" className="text-left hover:text-primary" onClick={() => open(l.id)}>{l.texto}</button></li>)}</ul> : <p className="text-xs text-muted-foreground">Nenhuma lacuna registrada.</p>}</div>
          </div>
        ) : <Empty>Nenhuma afirmação técnica registrada neste recorte.</Empty>}
      </Viz>
    </div>
  );
}

export function CompetitionView({ d }: P) {
  const { labels, open, drill } = useRi();
  const c = d.concorrencia, n = d.executiva.apresentacoes.n;
  const [sel, setSel] = useState<string | null>(null);
  const cur = c.marcas.find((m) => m.k === sel) ?? c.marcas[0];
  const scen: Record<string, string> = { ...labels.cenario, sem_concorrente: "Sem concorrente citado" };
  if (!c.marcas.length) return <Empty>Nenhum concorrente citado nas reuniões comerciais deste recorte.</Empty>;
  return (
    <div className="space-y-4">
      <SmallSample n={n} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Viz title="Marcas concorrentes" decision="Contra quem o time mais disputa — onde investir em comparativos." method={{ calculo: "Reuniões em que cada marca foi citada (uma vez por reunião).", populacao: POP }}>
          <ul className="space-y-2.5">{c.marcas.map((m) => (
            <li key={m.k}><button type="button" onClick={() => setSel(m.k)} className={cn("block w-full rounded-md px-2 py-1 text-left", cur.k === m.k && "bg-muted/60")}>
              <span className="flex items-baseline justify-between gap-2 text-sm"><span className="truncate font-medium">{m.k}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{m.n} de {n} · {m.espontaneas} citações espontâneas do cliente</span></span>
              <span className="mt-1 block h-2 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (m.n / c.marcas[0].n) * 100)}%` }} /></span>
            </button></li>
          ))}</ul>
        </Viz>
        <Viz title={`Em detalhe: ${cur.k}`} decision="Por que o cliente considera esta marca e como ela é comparada." ids={cur.ids} method={{ calculo: `${CONV} Motivos e comparações são os registrados nas reuniões em que a marca apareceu.`, populacao: POP }}>
          <dl className="space-y-2 text-sm">
            <div><dt className="text-xs font-semibold">Produtos citados</dt><dd>{cur.produtos.join(" · ") || "—"}</dd></div>
            <div><dt className="text-xs font-semibold">Cenário</dt><dd>{Object.entries(cur.cenarios).map(([k, v]) => `${label(labels, "cenario", k)} (${v})`).join(" · ")}</dd></div>
            <div><dt className="text-xs font-semibold">Conversão quando aparece</dt><dd>{convText(cur.ganhos, cur.perdidos)}</dd></div>
            <div><dt className="text-xs font-semibold">Motivos de preferência</dt><dd>{cur.motivos.length ? <ul className="list-disc pl-4">{cur.motivos.map((x, i) => <li key={i}>{x}</li>)}</ul> : "Nenhum declarado."}</dd></div>
            <div><dt className="text-xs font-semibold">Comparações técnicas e comerciais</dt><dd>{cur.comparacoes.length ? <ul className="list-disc pl-4">{cur.comparacoes.map((x, i) => <li key={i}><button type="button" className="text-left hover:text-primary" onClick={() => open(x.id)}>{x.texto}</button></li>)}</ul> : "Nenhuma registrada."}</dd></div>
          </dl>
        </Viz>
        <Viz title="Conversão por cenário competitivo" decision="Em que situação de concorrência o time ganha ou perde mais." method={{ calculo: `Cada reunião entra no cenário mais forte que apresentou (negociação ativa > equipamento instalado > comparação). ${CONV}`, populacao: POP }}>
          <table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-1 font-medium">Cenário</th><th className="pb-1 text-right font-medium">Reuniões</th><th className="pb-1 text-right font-medium">Ganhos</th><th className="pb-1 text-right font-medium">Perdidos</th><th className="pb-1 text-right font-medium">Conversão</th></tr></thead>
            <tbody>{c.cenarios.map((b) => <tr key={b.k} className="cursor-pointer border-t hover:bg-muted/50" onClick={() => drill(scen[b.k] ?? b.k, b.ids)}><td className="py-1.5">{scen[b.k] ?? b.k}</td><td className="py-1.5 text-right tabular-nums">{b.n}</td><td className="py-1.5 text-right tabular-nums">{b.ganhos}</td><td className="py-1.5 text-right tabular-nums">{b.perdidos}</td><td className="py-1.5 text-right tabular-nums">{rate(b.ganhos, b.perdidos)}</td></tr>)}</tbody></table>
        </Viz>
        <Viz title="Concorrentes em negociação ativa" decision="Quais negócios têm proposta concorrente na mesa e pedem ação imediata." method={{ calculo: "Reuniões em que o cliente disse ter proposta ou negociação em andamento com outra marca.", populacao: POP }}>
          {c.negociacao.length ? <ul className="divide-y text-sm">{c.negociacao.map((x, i) => <li key={i}><button type="button" className="block w-full py-2 text-left hover:text-primary" onClick={() => open(x.id)}><span className="font-medium">{x.cliente}</span> <span className="text-muted-foreground">· {x.marca}{x.produto ? ` ${x.produto}` : ""} · {x.vendedor}</span></button></li>)}</ul> : <Empty>Nenhuma negociação concorrente declarada.</Empty>}
        </Viz>
        <Viz title="Equipamentos concorrentes instalados" decision="Qual base instalada de terceiros existe para compatibilidade e troca." method={{ calculo: "Reuniões em que o cliente disse possuir equipamento de outra marca.", populacao: POP }}>
          <Bars title="Instalado" items={c.instalados.map((b) => ({ key: b.k, label: b.k, value: b.n, right: `${b.n} ${b.n === 1 ? "cliente" : "clientes"}`, ids: b.ids }))} />
        </Viz>
        <Viz title="Objeções competitivas e perdas confirmadas" decision="Se a concorrência está aparecendo como objeção e como motivo real de perda." ids={c.objecoes_competitivas.ids} method={{ calculo: "Objeções da categoria “Marca e concorrência” e motivos de perda registrados no CRM nos negócios perdidos em que havia concorrente citado.", populacao: POP }}>
          <p className="text-sm"><span className="text-2xl font-bold tabular-nums">{c.objecoes_competitivas.n}</span> de {n} reuniões tiveram objeção de marca ou concorrência.</p>
          <p className="mt-3 text-xs font-semibold">Motivos de perda no CRM (com concorrente citado)</p>
          {c.perdas.length ? <Bars title="Motivo de perda" items={c.perdas.map((b) => ({ key: b.k, label: b.k, value: b.n, right: String(b.n), ids: b.ids }))} /> : <p className="mt-1 text-xs text-muted-foreground">Nenhuma perda registrada no CRM para essas reuniões.</p>}
        </Viz>
      </div>
    </div>
  );
}
