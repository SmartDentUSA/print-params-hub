import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, Check, CheckCircle2, Loader2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { crmCall } from "@/lib/crm/api";
import { formatDate } from "@/lib/crm/format";
import { findQuote, RI_REVIEW, RI_SOURCE, type RiEvidence, type RiLabels, type RiMeetingFull } from "@/lib/crm/revenueIntel";
import { cn } from "@/lib/utils";
import { label } from "./RiParts";

const Chip = ({ children, strong }: { children: ReactNode; strong?: boolean }) => <span className={cn("rounded-md px-2 py-0.5 text-xs", strong ? "bg-primary text-primary-foreground" : "border bg-muted/40")}>{children}</span>;
const Field = ({ k, children }: { k: string; children: ReactNode }) => children ? <div><dt className="text-xs font-semibold text-muted-foreground">{k}</dt><dd className="text-sm">{children}</dd></div> : null;
const List = ({ items }: { items: ReactNode[] }) => items.length ? <ul className="list-disc space-y-1 pl-4 text-sm">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="text-xs text-muted-foreground">Nada registrado.</p>;

/** Fala citada: clicar leva à transcrição original. */
function Ev({ e, onJump }: { e: RiEvidence; onJump: (fala: string) => void }) {
  if (!e?.fala) return null;
  return (
    <button type="button" onClick={() => onJump(e.fala)} className="mt-1 block w-full rounded-md border-l-2 border-primary/50 bg-muted/40 px-2 py-1 text-left text-xs hover:bg-muted">
      “{e.fala}” <span className="text-muted-foreground">{[e.timestamp, e.interlocutor].filter(Boolean).join(" ")}{e.verificada ? "" : " · não localizada na transcrição"}</span>
    </button>
  );
}
function Sec({ v, title, count, children }: { v: string; title: string; count?: number; children: ReactNode }) {
  return <AccordionItem value={v}><AccordionTrigger className="text-sm">{title}{count != null && <span className="ml-2 mr-auto text-xs font-normal text-muted-foreground">{count}</span>}</AccordionTrigger><AccordionContent className="space-y-3">{children}</AccordionContent></AccordionItem>;
}

/** Evidências de uma reunião: o que sustenta os indicadores, com acesso à fala original e ao negócio no CRM. A ficha do cliente continua no negócio. */
export function RiMeetingDialog({ id, isAdmin, onClose, onChanged, onOpenDeal }: { id: string; isAdmin: boolean; onClose: () => void; onChanged: () => void; onOpenDeal: (r: { deal_id: string | null; pipeline_id: number | null }) => void }) {
  const q = useQuery({ queryKey: ["crm-ri-meeting", id], queryFn: () => crmCall<{ meeting: RiMeetingFull; labels: RiLabels }>("ri_get", { id }) });
  const [open, setOpen] = useState<string[]>(["resumo"]);
  const [jump, setJump] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const mark = useRef<HTMLElement>(null);
  const m = q.data?.meeting, a = m?.analysis, L = q.data?.labels ?? {};
  const pos = m && jump ? findQuote(m.transcript, jump) : -1;
  useEffect(() => { if (pos >= 0) mark.current?.scrollIntoView({ block: "center" }); }, [pos, open]);
  const done = (msg: string) => { toast.success(msg); q.refetch(); onChanged(); };
  const review = useMutation({ mutationFn: (status: "aprovada" | "reprovada" | "pendente") => crmCall("ri_review", { id, status, note: note || null }), onSuccess: () => done("Revisão salva"), onError: (e: Error) => toast.error(e.message) });
  const analyze = useMutation({ mutationFn: () => crmCall("ri_analyze", { id }), onSuccess: () => done("Análise concluída"), onError: (e: Error) => { toast.error(e.message); q.refetch(); onChanged(); } });
  const goTo = (fala: string) => { setJump(fala); setOpen((o) => o.includes("transcricao") ? o : [...o, "transcricao"]); };
  const current = m && a && m.engine_version >= 2;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{m?.title ?? "Reunião"}</DialogTitle>
          <DialogDescription>{m ? [RI_SOURCE[m.source], m.happened_at ? formatDate(m.happened_at) : null, m.client_name, m.seller_name].filter(Boolean).join(" · ") : "Carregando…"}</DialogDescription>
        </DialogHeader>
        {q.isLoading ? <Loader2 className="mx-auto my-10 h-6 w-6 animate-spin text-muted-foreground" /> : q.isError || !m ? <p className="text-sm text-destructive">{(q.error as Error)?.message ?? "Não foi possível abrir a reunião."}</p> : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {current && <Chip strong>{label(L, "tipo", a.tipo)}</Chip>}
              {current && <Chip>{a.elegivel ? "Entra nos indicadores comerciais" : "Fora dos indicadores comerciais"}</Chip>}
              {current && a.lead && <Chip>{label(L, "classificacao", a.lead.classificacao)}{a.lead.score != null ? ` · ${a.lead.score}` : ""} · {a.lead.cobertura}% conhecido</Chip>}
              {current && <Chip>{RI_REVIEW[m.review_status]}</Chip>}
              {m.deal && <Button variant="outline" size="sm" className="ml-auto" onClick={() => onOpenDeal({ deal_id: m.deal!.id, pipeline_id: m.deal!.pipeline_id })}>Abrir negócio no CRM <ArrowUpRight className="h-3.5 w-3.5" /></Button>}
            </div>
            {m.status === "erro" && <p className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {m.error ?? "A análise falhou."}</p>}
            {a && !current && <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-900">Esta reunião foi analisada pelo motor anterior e não entra nos indicadores. O resultado antigo fica guardado para auditoria; refaça a análise para usá-la.</p>}
            {!a && <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">{m.transcript.length < 3000 ? "Este texto é um trecho curto, não uma reunião completa: não é analisado." : "Esta reunião ainda não foi analisada."}</p>}

            <Accordion type="multiple" value={open} onValueChange={setOpen}>
              {current && (
                <Sec v="resumo" title="Resumo e classificação">
                  <p className="whitespace-pre-line text-sm">{a.resumo}</p>
                  <dl className="grid gap-2 sm:grid-cols-2">
                    <Field k="Por que este tipo">{a.tipo_justificativa}{a.tipo_confianca != null ? ` (confiança ${a.tipo_confianca}%)` : ""}</Field>
                    <Field k="Participantes">{a.participantes.map((p) => p.nome).join(", ")}</Field>
                    <Field k="Interesse original">{a.interesse_original}</Field>
                    <Field k="Interesse ampliado na reunião">{a.interesse_ampliado.join(" · ")}</Field>
                  </dl>
                  <p className="text-xs text-muted-foreground">{a.evidencias.verificadas} de {a.evidencias.total} falas citadas foram localizadas na transcrição.</p>
                </Sec>
              )}
              {current && a.comprador && (
                <Sec v="comprador" title="Comprador">
                  <dl className="grid gap-2 sm:grid-cols-2">
                    <Field k="Contexto profissional">{a.comprador.contexto}</Field><Field k="Estrutura">{a.comprador.estrutura}</Field>
                    <Field k="Maturidade digital">{label(L, "maturidade", a.comprador.maturidade)}{a.comprador.maturidade_evidencia ? ` — ${a.comprador.maturidade_evidencia}` : ""}</Field>
                    <Field k="Comunicação observada (hipótese)">{label(L, "estilo", a.comprador.perfil.estilo)}{a.comprador.perfil.descricao ? ` — ${a.comprador.perfil.descricao}` : ""}</Field>
                    <Field k="Equipamentos que já possui">{a.comprador.equipamentos.map((e) => `${label(L, "equipamento", e.tipo)}: ${[e.marca, e.modelo].filter(Boolean).join(" ")}`).join(" · ")}</Field>
                    <Field k="Decisores">{a.comprador.decisores.map((x) => `${x.nome} (${x.papel})`).join(" · ")}</Field>
                    <Field k="Motivadores">{a.comprador.motivadores.map((x) => `${label(L, "motivador", x.motivador)}: ${x.texto}`).join(" · ")}</Field>
                    <Field k="Barreiras">{a.comprador.barreiras.join(" · ")}</Field>
                  </dl>
                  {[["Aplicações clínicas", a.comprador.aplicacoes.map((p) => ({ t: `${label(L, "aplicacao", p.aplicacao)}${p.volume ? ` — ${p.volume}` : ""}${p.realiza_hoje ? " (já realiza)" : ""}`, e: p.evidencia }))], ["Dores", a.comprador.dores.map((x) => ({ t: `${label(L, "dor", x.tipo)}: ${x.texto}`, e: x.evidencia }))], ["Custos declarados", a.comprador.custos.map((x) => ({ t: `${x.item}: ${x.valor}`, e: x.evidencia }))], ["Sinais de compra", a.comprador.sinais_compra.map((x) => ({ t: x.texto, e: x.evidencia }))], ["Sinais de risco", a.comprador.sinais_risco.map((x) => ({ t: x.texto, e: x.evidencia }))]].map(([title, items]) => !!(items as unknown[]).length && (
                    <div key={title as string}><p className="text-xs font-semibold text-muted-foreground">{title as string}</p>{(items as Array<{ t: string; e: RiEvidence }>).map((x, i) => <div key={i} className="mt-1 text-sm">{x.t}<Ev e={x.e} onJump={goTo} /></div>)}</div>
                  ))}
                  {a.financeiro && <dl className="grid gap-2 sm:grid-cols-2"><Field k="Investimento discutido">{a.financeiro.investimento_discutido}</Field><Field k="Forma de pagamento">{a.financeiro.forma_pagamento}</Field><Field k="Capacidade declarada">{a.financeiro.capacidade_declarada}</Field><Field k="Retorno (ROI)">{a.financeiro.roi_discutido ? a.financeiro.roi_resumo || "Discutido" : "Não discutido"}</Field></dl>}
                </Sec>
              )}
              {current && a.lead && (
                <Sec v="qualificacao" title="Qualificação pós-apresentação">
                  <p className="text-xs text-muted-foreground">Cada dimensão recebe nota só quando a reunião trouxe informação. A nota mede a força da dimensão, não a probabilidade de compra, e não altera os scores do cadastro no CRM.</p>
                  {a.lead.dimensoes.map((x) => (
                    <div key={x.dimensao} className="rounded-md border p-2">
                      <p className="flex items-center justify-between text-sm font-medium">{label(L, "dimensao", x.dimensao)}<span className={cn("tabular-nums", !x.conhecida && "text-xs font-normal text-muted-foreground")}>{x.conhecida ? x.nota : "Informação desconhecida"}</span></p>
                      {x.criterios && <p className="text-xs text-muted-foreground">{x.criterios}</p>}
                      {x.evidencias.map((e, i) => <Ev key={i} e={e} onJump={goTo} />)}
                      {!!x.desconhecido.length && <p className="mt-1 text-xs">Falta saber: {x.desconhecido.join(" · ")}</p>}
                    </div>
                  ))}
                </Sec>
              )}
              {current && a.vendedor && (
                <Sec v="vendedor" title="Vendedor" count={a.vendedor.avaliadas}>
                  <p className="text-xs text-muted-foreground">{a.vendedor.score != null ? `Nota da reunião: ${a.vendedor.score}, média das ${a.vendedor.avaliadas} competências observadas.` : `Só ${a.vendedor.avaliadas} competências puderam ser observadas: sem nota nesta reunião.`}{a.vendedor.fala_pct != null ? ` Fala do vendedor: ${a.vendedor.fala_pct}%.` : ""}</p>
                  <div className="grid gap-2 sm:grid-cols-2">{a.vendedor.competencias.map((c) => (
                    <div key={c.competencia} className="rounded-md border p-2">
                      <p className="flex items-center justify-between text-sm font-medium">{label(L, "competencia", c.competencia)}<span className={cn("tabular-nums", !c.avaliada && "text-xs font-normal text-muted-foreground")}>{c.avaliada ? c.nota : "Sem evidência"}</span></p>
                      {c.justificativa && <p className="text-xs text-muted-foreground">{c.justificativa}</p>}<Ev e={c.evidencia} onJump={goTo} />
                    </div>
                  ))}</div>
                  <div className="grid gap-3 sm:grid-cols-2"><div><p className="text-xs font-semibold text-muted-foreground">Pontos fortes</p><List items={a.vendedor.pontos_fortes} /></div><div><p className="text-xs font-semibold text-muted-foreground">Gargalos</p><List items={a.vendedor.gargalos} /></div></div>
                  <div><p className="text-xs font-semibold text-muted-foreground">Coaching</p><List items={a.vendedor.coaching.map((c) => <><span className="font-medium">{c.tema}:</span> {c.recomendacao}{c.exemplo ? <span className="italic"> — “{c.exemplo}”</span> : null}</>)} /></div>
                </Sec>
              )}
              {current && a.elegivel && (
                <Sec v="objecoes" title="Objeções" count={a.objecoes.length}>
                  {a.objecoes.length ? a.objecoes.map((o, i) => (
                    <div key={i} className="rounded-md border p-2 text-sm">
                      <p className="flex flex-wrap items-center gap-1.5"><Chip strong>{label(L, "objecao_sub", o.sub)}</Chip><Chip>{label(L, "objecao_tipo", o.tipo)}</Chip><Chip>{label(L, "objecao_situacao", o.situacao)}</Chip><Chip>{label(L, "momento", o.momento)}</Chip></p>
                      {o.especifica && <p className="mt-1 font-medium">{o.especifica}</p>}<Ev e={o.evidencia} onJump={goTo} />
                      {o.argumento_vendedor && <p className="mt-1 text-xs"><span className="font-semibold">Argumento usado:</span> {o.argumento_vendedor}</p>}
                      {o.reacao_cliente && <p className="text-xs"><span className="font-semibold">Reação do cliente:</span> {o.reacao_cliente}</p>}
                      {o.resposta_sugerida && <p className="text-xs"><span className="font-semibold">Resposta sugerida:</span> {o.resposta_sugerida}</p>}
                    </div>
                  )) : <p className="text-xs text-muted-foreground">Nenhuma objeção registrada.</p>}
                </Sec>
              )}
              {current && a.portfolio && (
                <Sec v="portfolio" title="Portfólio e base técnica" count={a.portfolio.produtos.length}>
                  <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-1 font-medium">Produto</th><th className="pb-1 font-medium">Situação</th><th className="pb-1 font-medium">Por quê</th></tr></thead>
                    <tbody>{a.portfolio.produtos.map((p, i) => <tr key={i} className="border-t align-top"><td className="py-1.5 pr-2"><span className="font-medium">{p.produto}</span><span className="block text-xs text-muted-foreground">{p.categoria}{p.ja_no_crm ? " · já é oportunidade no CRM" : ""}</span></td><td className="py-1.5 pr-2 whitespace-nowrap">{label(L, "produto_status", p.status)}</td><td className="py-1.5 text-xs">{p.justificativa}{p.fonte ? <span className="block text-muted-foreground">Fonte: {p.fonte}</span> : null}</td></tr>)}</tbody></table></div>
                  {a.tecnica && !!a.tecnica.afirmacoes.length && <div><p className="text-xs font-semibold text-muted-foreground">Afirmações técnicas do vendedor</p>{a.tecnica.afirmacoes.map((x, i) => <div key={i} className="mt-1 rounded-md border p-2 text-sm"><p className="flex items-start justify-between gap-2"><span>“{x.afirmacao}”</span><Chip strong={x.classificacao === "conflitante" || x.classificacao === "desatualizada"}>{label(L, "afirmacao", x.classificacao)}</Chip></p><p className="text-xs text-muted-foreground">{x.justificativa}{x.fonte ? ` · Fonte: ${x.fonte}` : ""}</p></div>)}</div>}
                  {m.rag_sources && (
                    <div className="rounded-md bg-muted/40 p-2 text-xs">
                      <p className="font-semibold">Consulta à Product RAG V3</p>
                      <p>{m.rag_sources.entidades.length} produtos identificados · {m.rag_sources.fatos} fatos ({m.rag_sources.fatos_revisados} revisados) · {m.rag_sources.regras} regras · {m.rag_sources.conflitos} conflitos · {m.rag_sources.fontes.length} trechos de documentos</p>
                      {!!m.rag_sources.entidades.length && <p>Produtos: {m.rag_sources.entidades.map((e) => e.nome).join(" · ")}</p>}
                      {!!m.rag_sources.produtos_sem_cadastro.length && <p>Citados e não encontrados na base: {m.rag_sources.produtos_sem_cadastro.join(" · ")}</p>}
                      {!!m.rag_sources.consultas_sem_resultado.length && <p>Buscas sem resultado: {m.rag_sources.consultas_sem_resultado.join(" · ")}</p>}
                      {a.tecnica && !!a.tecnica.lacunas.length && <p>Lacunas: {a.tecnica.lacunas.join(" · ")}</p>}
                    </div>
                  )}
                </Sec>
              )}
              {current && !!a.concorrentes.length && (
                <Sec v="concorrencia" title="Concorrência" count={a.concorrentes.length}>
                  {a.concorrentes.map((c, i) => <div key={i} className="rounded-md border p-2 text-sm"><p className="font-medium">{c.marca} {c.produto} <span className="text-xs font-normal text-muted-foreground">· {label(L, "cenario", c.cenario)} · citado pelo {c.mencionado_por}{c.espontanea ? " (espontâneo)" : ""}</span></p>{c.motivo_preferencia && <p className="text-xs">Motivo de preferência: {c.motivo_preferencia}</p>}{c.comparacao && <p className="text-xs">Comparação: {c.comparacao}</p>}<Ev e={c.evidencia} onJump={goTo} /></div>)}
                </Sec>
              )}
              {m.metadata?.qualificacao?.briefing_comercial && (
                <Sec v="prepos" title="Antes × depois da reunião (qualificação do SDR)">
                  <div>
                    <p className="text-xs font-semibold text-muted-foreground">Briefing registrado antes da reunião{m.metadata.qualificacao.capturado_em ? ` · ${formatDate(m.metadata.qualificacao.capturado_em)}` : ""}{m.metadata.identificacao?.agente_agendamento?.nome ? ` · ${m.metadata.identificacao.agente_agendamento.nome}` : ""}</p>
                    <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-line rounded-md border bg-muted/30 p-2 text-xs">{m.metadata.qualificacao.briefing_comercial}</p>
                    <p className="mt-1 text-xs text-muted-foreground">Este texto é a fotografia do agendamento e não muda depois da reunião.</p>
                  </div>
                  {current && a.pre_pos ? (
                    <>
                      <dl className="grid gap-2 sm:grid-cols-2">
                        <Field k="Nota do cadastro antes da reunião">{a.pre_pos.lead_score_pre != null ? String(a.pre_pos.lead_score_pre) : "Não registrada"}</Field>
                        <Field k="Qualificação depois da reunião">{a.lead ? `${label(L, "classificacao", a.lead.classificacao)}${a.lead.score != null ? ` · ${a.lead.score}` : ""} (escala própria da reunião)` : ""}</Field>
                        <Field k="Mudança de interesse">{a.pre_pos.mudanca_interesse}</Field>
                        <Field k="Produtos adicionais discutidos">{a.pre_pos.produtos_adicionais.join(" · ")}</Field>
                      </dl>
                      {([["Antecipado corretamente pelo SDR", a.pre_pos.antecipado], ["Objeções já identificadas antes", a.pre_pos.objecoes_ja_identificadas], ["Objeções novas na reunião", a.pre_pos.objecoes_novas.map((o) => `${o.objecao} (${o.momento === "inicio" ? "início" : o.momento})`)], ["Perguntas que cabiam antes", a.pre_pos.perguntas_que_cabiam.map((q) => `${q.pergunta}${q.motivo ? ` — ${q.motivo}` : ""}`)], ["Só dava para saber na reunião (não conta contra o SDR)", a.pre_pos.nao_identificavel_antes], ["Melhorias sugeridas para a qualificação", a.pre_pos.melhorias_qualificacao]] as Array<[string, string[]]>).map(([title, items]) => !!items.length && <div key={title}><p className="text-xs font-semibold text-muted-foreground">{title}</p><List items={items} /></div>)}
                    </>
                  ) : <p className="text-xs text-muted-foreground">A comparação aparece depois que a reunião for analisada.</p>}
                </Sec>
              )}
              {current && a.acoes && (
                <Sec v="acoes" title="Próximos passos">
                  {a.acoes.proximo_passo && <p className="text-sm"><span className="font-semibold">Combinado:</span> {a.acoes.proximo_passo}</p>}
                  <List items={a.acoes.proximas.map((x) => `${x.acao} — ${[x.responsavel, x.quando].filter(Boolean).join(", ")}`)} />
                  {!!a.acoes.materiais.length && <div><p className="text-xs font-semibold text-muted-foreground">Materiais recomendados</p><List items={a.acoes.materiais.map((x) => `${x.titulo}${x.motivo ? ` — ${x.motivo}` : ""}`)} /></div>}
                  {a.acoes.follow_up.mensagem && <div className="flex items-start justify-between gap-2 rounded-md bg-muted/50 p-2 text-xs"><p className="whitespace-pre-line">{a.acoes.follow_up.mensagem}</p><Button variant="ghost" size="sm" className="h-6 shrink-0 px-2 text-xs" onClick={() => navigator.clipboard.writeText(a.acoes!.follow_up.mensagem).then(() => toast.success("Mensagem copiada"), () => toast.error("Não foi possível copiar"))}>Copiar</Button></div>}
                </Sec>
              )}
              <Sec v="transcricao" title="Transcrição original">
                {jump && pos < 0 && <p className="text-xs text-muted-foreground">A fala selecionada não foi localizada literalmente na transcrição.</p>}
                <pre className="max-h-96 overflow-y-auto whitespace-pre-wrap rounded-md border bg-muted/30 p-3 text-xs">
                  {pos >= 0 ? <>{m.transcript.slice(0, pos)}<mark ref={mark} className="rounded bg-primary/25 px-0.5 text-foreground">{m.transcript.slice(pos, pos + Math.min(jump!.length, 200))}</mark>{m.transcript.slice(pos + Math.min(jump!.length, 200))}</> : m.transcript}
                </pre>
              </Sec>
            </Accordion>

            {isAdmin && (
              <div className="space-y-2 rounded-lg border p-3">
                <p className="text-sm font-semibold">Controle de qualidade</p>
                {current ? (
                  <>
                    <p className="text-xs text-muted-foreground">Confira tipo da reunião, identidade, necessidades, objeções, produtos, consultas à base técnica, notas e falas citadas. {m.reviewed_by ? `Revisada por ${m.reviewed_by}.` : ""}{m.review_note ? ` Observação: ${m.review_note}` : ""}</p>
                    <Textarea aria-label="Observação da revisão" rows={2} placeholder="Observação (opcional)" value={note} onChange={(e) => setNote(e.target.value)} />
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" disabled={review.isPending} onClick={() => review.mutate("aprovada")}><Check className="h-4 w-4" /> Aprovar análise</Button>
                      <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate("reprovada")}><X className="h-4 w-4" /> Reprovar</Button>
                      <Button size="sm" variant="ghost" disabled={analyze.isPending} onClick={() => analyze.mutate()}>{analyze.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Refazer análise</Button>
                      {m.review_status === "aprovada" && <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"><CheckCircle2 className="h-4 w-4" /> Aprovada</span>}
                    </div>
                  </>
                ) : m.transcript.length >= 3000 ? (
                  <Button size="sm" disabled={analyze.isPending} onClick={() => analyze.mutate()}>{analyze.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {a ? "Refazer com o motor atual" : "Analisar"}</Button>
                ) : <p className="text-xs text-muted-foreground">Trechos curtos não são analisados.</p>}
                {!!m.history.length && <p className="text-xs text-muted-foreground">Análises anteriores guardadas: {m.history.map((h) => `motor v${h.versao}${h.analyzed_at ? ` em ${formatDate(h.analyzed_at)}` : ""}`).join(" · ")}</p>}
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
