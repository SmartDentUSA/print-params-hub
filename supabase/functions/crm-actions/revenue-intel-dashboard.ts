// Revenue Intelligence do CRM — consolidação gerencial (regras puras).
// Só reuniões comerciais elegíveis, analisadas pelo motor atual, entram nos indicadores. Todo número carrega os ids das reuniões que o compõem.
import { APPLICATIONS, ELIGIBLE_STATUS, EXPLORED_STATUS, LEAD_DIMS, PORTFOLIO_CATEGORIES, RI_ENGINE_VERSION, RI_FRAGMENT_CHARS, RI_MIN_SAMPLE, SELLER_SKILLS, normName, subCategory, type RiAnalysis } from "./revenue-intel.ts";

export type Outcome = "ganho" | "perdido" | "aberto" | "sem_vinculo";
export type RiRow = {
  id: string; title: string; happened_at: string | null; source: string; status: string; link_status: string; engine_version: number; eligible: boolean | null; meeting_type: string | null; review_status: string;
  team_member_id: string | null; seller_name: string | null; client_name: string | null; lead_id: string | null; deal_id: string | null; pipeline_id: number | null; content_hash: string | null; chars: number; error: string | null;
  analysis: RiAnalysis | null; outcome: Outcome; loss_reason: string | null; perfil: string | null;
  /** Ficha da reunião e dados do cadastro para filtros (especialidade, região e origem). */
  // deno-lint-ignore no-explicit-any
  metadata?: any; especialidade?: string | null; uf?: string | null; origem?: string | null;
};

const avg = (xs: number[]) => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;
const pct = (a: number, b: number) => b ? Math.round((a / b) * 100) : null;
const month = (d: string | null) => d ? d.slice(0, 7) : "sem data";
type Bucket = { k: string; n: number; ids: string[]; ganhos: number; perdidos: number };
/** Conta por chave, uma vez por reunião, guardando os ids e o resultado comercial. */
class Tally {
  m = new Map<string, Bucket & { seen: Set<string> }>();
  add(k: string, r: RiRow) {
    if (!k) return;
    const b = this.m.get(k) ?? { k, n: 0, ids: [], ganhos: 0, perdidos: 0, seen: new Set<string>() };
    if (!b.seen.has(r.id)) { b.seen.add(r.id); b.n++; b.ids.push(r.id); if (r.outcome === "ganho") b.ganhos++; else if (r.outcome === "perdido") b.perdidos++; }
    this.m.set(k, b);
  }
  list(max = 50): Bucket[] { return [...this.m.values()].map(({ seen: _s, ...b }) => b).sort((a, b) => b.n - a.n).slice(0, max); }
}
const sellerKey = (r: RiRow) => r.team_member_id ?? (normName(r.seller_name || r.analysis?.vendedor_nome) || "sem_vendedor");
const sellerName = (r: RiRow) => r.seller_name || r.analysis?.vendedor_nome || "Vendedor não identificado";
const clientName = (r: RiRow) => r.client_name || r.analysis?.cliente_nome || "Cliente não identificado";

/** Linha compacta de cada reunião, para abrir os registros de um indicador. */
export function record(r: RiRow) {
  const a = r.analysis;
  return {
    id: r.id, title: r.title, happened_at: r.happened_at, cliente: r.client_name || a?.cliente_nome || null, vendedor: r.seller_name || a?.vendedor_nome || null, tipo: r.meeting_type, elegivel: r.eligible,
    status: r.status, link_status: r.link_status, source: r.source, chars: r.chars, fragmento: r.chars < RI_FRAGMENT_CHARS, engine_version: r.engine_version, review_status: r.review_status,
    classificacao: a?.lead?.classificacao ?? null, score: a?.lead?.score ?? null, cobertura: a?.lead?.cobertura ?? null, seller_score: a?.vendedor?.score ?? null, outcome: r.outcome, deal_id: r.deal_id, pipeline_id: r.pipeline_id, lead_id: r.lead_id, error: r.error,
    resumo: a?.resumo?.slice(0, 400) ?? null, proximo_passo: a?.acoes?.proximo_passo ?? null,
  };
}

export function riAggregate(all: RiRow[]) {
  const v2 = all.filter((r) => r.status === "analisada" && r.engine_version >= RI_ENGINE_VERSION && r.analysis);
  const rows = v2.filter((r) => r.eligible === true && r.analysis!.lead);
  const N = rows.length;
  const completas = all.filter((r) => r.chars >= RI_FRAGMENT_CHARS);
  const porTipo = new Tally(); for (const r of v2) porTipo.add(r.meeting_type ?? "nao_identificada", r);
  const processamento = {
    transcricoes: all.length, unicas: new Set(all.map((r) => r.content_hash ?? r.id)).size, fragmentos: all.length - completas.length, completas: completas.length,
    analisadas: v2.length, elegiveis: N, nao_comerciais: v2.length - N, pendentes: completas.filter((r) => r.status === "importada" || (r.status === "analisada" && r.engine_version < RI_ENGINE_VERSION)).length,
    erros: all.filter((r) => r.status === "erro").length, motor_anterior: all.filter((r) => r.status === "analisada" && r.engine_version < RI_ENGINE_VERSION).length,
    vinculadas: all.filter((r) => r.link_status === "confirmado").length, cobertura_pct: pct(v2.length, completas.length), por_tipo: porTipo.list(),
    evidencias: { total: v2.reduce((s, r) => s + (r.analysis!.evidencias?.total ?? 0), 0), verificadas: v2.reduce((s, r) => s + (r.analysis!.evidencias?.verificadas ?? 0), 0) },
  };
  const won = rows.filter((r) => r.outcome === "ganho"), lost = rows.filter((r) => r.outcome === "perdido");
  const conv = (xs: RiRow[]) => { const g = xs.filter((r) => r.outcome === "ganho").length, p = xs.filter((r) => r.outcome === "perdido").length; return { ganhos: g, perdidos: p, taxa: pct(g, g + p) }; };

  // ---------- objeções ----------
  type Obj = { sub: string; categoria: string; n: number; ids: Set<string>; resolvidas: number; parciais: number; abertas: number; momentos: Record<string, number>; tipos: Record<string, number>; argumentos: Array<{ texto: string; situacao: string; outcome: Outcome; id: string }>; evidencias: Array<{ fala: string; interlocutor: string; timestamp: string; id: string; cliente: string }>; especificas: Map<string, number>; rows: Set<RiRow>; leads: Set<string>; sdr: Record<string, number>; intensidade: Record<string, number>; produtos: Map<string, number>; registros: Array<Record<string, unknown>> };
  const objs = new Map<string, Obj>(), objMes = new Map<string, number>(), heat: Record<string, Record<string, number>> = {};
  let objTotal = 0; const comObj = new Set<string>(), naoResolvidas = new Set<string>();
  for (const r of rows) for (const o of r.analysis!.objecoes) {
    if (o.tipo === "pergunta") continue; // pergunta simples não é barreira
    objTotal++; comObj.add(r.id);
    const x = objs.get(o.sub) ?? { sub: o.sub, categoria: o.categoria || subCategory(o.sub) || "", n: 0, ids: new Set<string>(), resolvidas: 0, parciais: 0, abertas: 0, momentos: { inicio: 0, meio: 0, fim: 0 }, tipos: {}, argumentos: [], evidencias: [], especificas: new Map<string, number>(), rows: new Set<RiRow>(), leads: new Set<string>(), sdr: {}, intensidade: {}, produtos: new Map<string, number>(), registros: [] };
    x.n++; x.ids.add(r.id); x.rows.add(r);
    // A mesma objeção repetida pelo mesmo cliente (na reunião ou em outra) conta um cliente só.
    x.leads.add(r.lead_id ?? `reuniao:${r.id}`);
    // Campos novos da análise: reuniões analisadas antes deles ficam como "não avaliado", nunca como zero.
    // deno-lint-ignore no-explicit-any
    const ox = o as any, prodName = String(ox.produto || r.metadata?.produto?.principal || "").trim();
    if (ox.sdr) x.sdr[ox.sdr] = (x.sdr[ox.sdr] ?? 0) + 1;
    if (ox.intensidade) x.intensidade[ox.intensidade] = (x.intensidade[ox.intensidade] ?? 0) + 1;
    if (prodName) x.produtos.set(prodName, (x.produtos.get(prodName) ?? 0) + 1);
    if (x.registros.length < 40) x.registros.push({ id: r.id, lead_id: r.lead_id, cliente: clientName(r), vendedor: sellerName(r), perfil: r.perfil, produto: prodName || null, descricao: o.especifica, tipo: o.tipo, etapa: r.meeting_type, fala: o.evidencia.fala, verificada: o.evidencia.verificada, horario: o.evidencia.timestamp || null, momento: o.momento, momento_origem: ox.momento_origem ?? null, intensidade: ox.intensidade ?? null, resposta_vendedor: o.argumento_vendedor, resultado: o.situacao, sdr: ox.sdr ?? null });
    if (o.situacao === "resolvida") x.resolvidas++; else if (o.situacao === "parcial") x.parciais++; else { x.abertas++; naoResolvidas.add(r.id); }
    x.momentos[o.momento] = (x.momentos[o.momento] ?? 0) + 1; x.tipos[o.tipo] = (x.tipos[o.tipo] ?? 0) + 1;
    if (o.argumento_vendedor && x.argumentos.length < 12) x.argumentos.push({ texto: o.argumento_vendedor, situacao: o.situacao, outcome: r.outcome, id: r.id });
    if (o.evidencia.verificada && x.evidencias.length < 2) x.evidencias.push({ fala: o.evidencia.fala, interlocutor: o.evidencia.interlocutor, timestamp: o.evidencia.timestamp, id: r.id, cliente: clientName(r) });
    if (o.especifica) x.especificas.set(o.especifica, (x.especificas.get(o.especifica) ?? 0) + 1);
    objs.set(o.sub, x); objMes.set(month(r.happened_at), (objMes.get(month(r.happened_at)) ?? 0) + 1);
    (heat[x.categoria] ??= { inicio: 0, meio: 0, fim: 0 })[o.momento]++;
  }
  const pareto = [...objs.values()].sort((a, b) => b.ids.size - a.ids.size || b.n - a.n).map((x) => ({
    sub: x.sub, categoria: x.categoria, n: x.n, reunioes: x.ids.size, clientes: x.leads.size, sdr: x.sdr, intensidade: x.intensidade, produtos: [...x.produtos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k), registros: x.registros, incidencia_pct: pct(x.ids.size, N), resolvidas: x.resolvidas, parciais: x.parciais, abertas: x.abertas, taxa_resolucao: pct(x.resolvidas, x.n),
    ...conv([...x.rows]), momentos: x.momentos, tipos: x.tipos, especificas: [...x.especificas.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k),
    // Argumento "eficaz" só quando o cliente confirmou a resolução; o resultado do negócio vai junto para o gestor julgar.
    // Recomendações por regra fixa sobre os números desta objeção.
    recomendacoes: [
      ...(x.n >= 2 && x.resolvidas / x.n < 0.5 ? [`Comercial: padronizar a resposta — só ${x.resolvidas} de ${x.n} ocorrências tiveram resolução confirmada pelo cliente.`] : []),
      ...(x.n >= 2 && x.momentos.inicio / x.n >= 0.5 ? ["Marketing: tratar o tema antes da reunião (material, anúncio ou página), pois ele surge logo no início da conversa."] : []),
      ...(x.n >= 2 && x.momentos.fim / x.n >= 0.5 ? ["Comercial: antecipar o tema durante a apresentação, pois ele aparece só no fechamento."] : []),
    ],
    argumentos: x.argumentos.sort((a, b) => Number(b.situacao === "resolvida") - Number(a.situacao === "resolvida")).slice(0, 4), evidencias: x.evidencias, ids: [...x.ids],
  }));

  // ---------- portfólio ----------
  type Cell = { elegiveis: number; explorados: number; ids: Set<string> };
  const cell = (): Cell => ({ elegiveis: 0, explorados: 0, ids: new Set<string>() });
  const cat = new Map<string, Cell>(), matriz = new Map<string, Cell>(), prod = new Map<string, { produto: string; categoria: string; elegiveis: number; explorados: number; nao_explorados: number; base: number; fonte: number; ja_no_crm: number; solicitado: number; ids: Set<string>; cross: Set<string> }>();
  const porVend = new Map<string, { nome: string; cats: Record<string, { elegiveis: number; explorados: number }> }>();
  const cross = new Set<string>(); let crossN = 0, crossFund = 0;
  const afirm: Record<string, number> = {}, lacunas: Array<{ texto: string; id: string }> = [], conflitos: Array<{ afirmacao: string; justificativa: string; fonte: string; id: string; vendedor: string }> = [];
  for (const r of rows) {
    const a = r.analysis!;
    for (const x of a.tecnica?.afirmacoes ?? []) { afirm[x.classificacao] = (afirm[x.classificacao] ?? 0) + 1; if ((x.classificacao === "conflitante" || x.classificacao === "desatualizada") && conflitos.length < 30) conflitos.push({ afirmacao: x.afirmacao, justificativa: x.justificativa, fonte: x.fonte, id: r.id, vendedor: sellerName(r) }); }
    for (const l of a.tecnica?.lacunas ?? []) if (lacunas.length < 40 && !lacunas.some((x) => normName(x.texto) === normName(l))) lacunas.push({ texto: l, id: r.id });
    for (const p of a.portfolio?.produtos ?? []) {
      if (!ELIGIBLE_STATUS.includes(p.status)) continue;
      const explored = EXPLORED_STATUS.includes(p.status), unexplored = p.status === "elegivel_nao_explorado";
      const c = cat.get(p.categoria) ?? cell(); c.elegiveis++; if (explored) c.explorados++; c.ids.add(r.id); cat.set(p.categoria, c);
      for (const ap of p.aplicacoes) { const k = `${ap}|${p.categoria}`, m = matriz.get(k) ?? cell(); m.elegiveis++; if (explored) m.explorados++; m.ids.add(r.id); matriz.set(k, m); }
      const k = normName(p.produto), x = prod.get(k) ?? { produto: p.produto, categoria: p.categoria, elegiveis: 0, explorados: 0, nao_explorados: 0, base: 0, fonte: 0, ja_no_crm: 0, solicitado: 0, ids: new Set<string>(), cross: new Set<string>() };
      x.elegiveis++; x.ids.add(r.id); if (explored) x.explorados++; if (p.status === "interesse_confirmado") x.solicitado++;
      if (unexplored) { x.nao_explorados++; x.cross.add(r.id); cross.add(r.id); crossN++; if (p.fonte) { x.fonte++; crossFund++; } if (p.base_instalada) x.base++; if (p.ja_no_crm) x.ja_no_crm++; }
      prod.set(k, x);
      const v = porVend.get(sellerKey(r)) ?? { nome: sellerName(r), cats: {} }; const vc = (v.cats[p.categoria] ??= { elegiveis: 0, explorados: 0 }); vc.elegiveis++; if (explored) vc.explorados++; porVend.set(sellerKey(r), v);
    }
  }
  const prods = [...prod.values()];
  const cobertura = [...PORTFOLIO_CATEGORIES, "Outra"].map((c) => { const x = cat.get(c); return { categoria: c, elegiveis: x?.elegiveis ?? 0, explorados: x?.explorados ?? 0, pct: x ? pct(x.explorados, x.elegiveis) : null, ids: x ? [...x.ids] : [] }; }).filter((c) => c.elegiveis > 0);

  // ---------- compradores ----------
  const t = { perfis: new Tally(), motivadores: new Tally(), dores: new Tally(), aplicacoes: new Tally(), maturidade: new Tally(), equip: new Tally(), interesse: new Tally(), perfilCrm: new Tally(), classe: new Tally(), marcas: new Tally(), instalados: new Tally(), cenarios: new Tally(), perdas: new Tally() };
  const doresEx: Array<{ texto: string; tipo: string; id: string; cliente: string }> = [], sinaisC: typeof doresEx = [], sinaisR: typeof doresEx = [];
  const marcaInfo = new Map<string, { produtos: Set<string>; cenarios: Record<string, number>; espontaneas: number; motivos: string[]; comparacoes: Array<{ texto: string; id: string }> }>();
  const negociacao: Array<{ marca: string; produto: string; cliente: string; vendedor: string; id: string }> = [], objComp = new Set<string>();
  for (const r of rows) {
    const a = r.analysis!, c = a.comprador!;
    t.classe.add(a.lead!.classificacao, r); t.perfis.add(c.perfil.estilo, r); t.maturidade.add(c.maturidade, r);
    if (a.interesse_original) t.interesse.add(a.interesse_original.slice(0, 60), r);
    if (r.perfil) t.perfilCrm.add(r.perfil, r);
    for (const m of c.motivadores) t.motivadores.add(m.motivador, r);
    for (const d of c.dores) { t.dores.add(d.tipo, r); if (doresEx.length < 30 && d.evidencia.verificada) doresEx.push({ texto: d.texto, tipo: d.tipo, id: r.id, cliente: clientName(r) }); }
    for (const p of c.aplicacoes) t.aplicacoes.add(p.aplicacao, r);
    for (const e of c.equipamentos) { t.equip.add(e.tipo, r); if (e.concorrente) t.instalados.add([e.marca, e.modelo].filter(Boolean).join(" ") || e.tipo, r); }
    for (const s of c.sinais_compra) if (sinaisC.length < 30) sinaisC.push({ texto: s.texto, tipo: "", id: r.id, cliente: clientName(r) });
    for (const s of c.sinais_risco) if (sinaisR.length < 30) sinaisR.push({ texto: s.texto, tipo: "", id: r.id, cliente: clientName(r) });
    t.cenarios.add(a.concorrentes.length ? (a.concorrentes.some((x) => x.cenario === "negociacao_ativa") ? "negociacao_ativa" : a.concorrentes.some((x) => x.cenario === "equipamento_instalado") ? "equipamento_instalado" : "comparacao") : "sem_concorrente", r);
    for (const x of a.concorrentes) {
      const k = x.marca.trim(); t.marcas.add(k, r);
      const i = marcaInfo.get(k) ?? { produtos: new Set<string>(), cenarios: {}, espontaneas: 0, motivos: [], comparacoes: [] };
      if (x.produto) i.produtos.add(x.produto); i.cenarios[x.cenario] = (i.cenarios[x.cenario] ?? 0) + 1; if (x.espontanea) i.espontaneas++;
      if (x.motivo_preferencia && i.motivos.length < 4) i.motivos.push(x.motivo_preferencia); if (x.comparacao && i.comparacoes.length < 4) i.comparacoes.push({ texto: x.comparacao, id: r.id });
      marcaInfo.set(k, i);
      if (x.cenario === "negociacao_ativa" && negociacao.length < 20) negociacao.push({ marca: k, produto: x.produto, cliente: clientName(r), vendedor: sellerName(r), id: r.id });
    }
    if (a.objecoes.some((o) => o.categoria === "marca_concorrencia")) objComp.add(r.id);
    if (r.outcome === "perdido" && a.concorrentes.length && r.loss_reason) t.perdas.add(r.loss_reason, r);
  }
  const grupo = (xs: RiRow[]) => ({
    n: xs.length, score_medio: avg(xs.map((r) => r.analysis!.lead!.score).filter((x): x is number => x != null)), cobertura_media: avg(xs.map((r) => r.analysis!.lead!.cobertura)),
    objecoes_media: xs.length ? Math.round((xs.reduce((s, r) => s + r.analysis!.objecoes.filter((o) => o.tipo !== "pergunta").length, 0) / xs.length) * 10) / 10 : null,
    com_objecao_aberta: xs.filter((r) => naoResolvidas.has(r.id)).length, roi_discutido: xs.filter((r) => r.analysis!.financeiro?.roi_discutido).length, sinais_compra_media: xs.length ? Math.round((xs.reduce((s, r) => s + r.analysis!.comprador!.sinais_compra.length, 0) / xs.length) * 10) / 10 : null,
  });
  const dimsDesconhecidas = LEAD_DIMS.map((k) => ({ dimensao: k, n: rows.filter((r) => !r.analysis!.lead!.dimensoes.find((d) => d.dimensao === k)?.conhecida).length })).sort((a, b) => b.n - a.n);

  // ---------- vendedores ----------
  const bySeller = new Map<string, RiRow[]>(); for (const r of rows) bySeller.set(sellerKey(r), [...(bySeller.get(sellerKey(r)) ?? []), r]);
  const vendedores = [...bySeller.entries()].map(([key, xs]) => {
    const competencias = Object.fromEntries(SELLER_SKILLS.map((k) => { const ns = xs.map((r) => r.analysis!.vendedor!.competencias.find((c) => c.competencia === k)).filter((c) => c?.avaliada && c.nota != null).map((c) => c!.nota as number); return [k, { media: avg(ns), n: ns.length }]; }));
    const scores = xs.map((r) => r.analysis!.vendedor!.score).filter((x): x is number => x != null), falas = xs.map((r) => r.analysis!.vendedor!.fala_pct).filter((x): x is number => x != null);
    const meses = new Map<string, number[]>(); for (const r of xs) { const s = r.analysis!.vendedor!.score; if (s != null) meses.set(month(r.happened_at), [...(meses.get(month(r.happened_at)) ?? []), s]); }
    const tipos = new Map<string, number[]>(); for (const r of xs) { const s = r.analysis!.vendedor!.score; if (s != null) tipos.set(r.meeting_type ?? "", [...(tipos.get(r.meeting_type ?? "") ?? []), s]); }
    const ordenadas = Object.entries(competencias).filter(([, v]) => v.media != null && v.n >= 2).sort((a, b) => (b[1].media as number) - (a[1].media as number)).map(([k]) => k);
    const fortes = ordenadas.slice(0, 3), fracas = ordenadas.filter((k) => !fortes.includes(k)).slice(-3).reverse();
    const recentes = [...xs].sort((a, b) => String(b.happened_at).localeCompare(String(a.happened_at)));
    return {
      key, nome: sellerName(xs[0]), reunioes: xs.length, amostra_ok: xs.length >= RI_MIN_SAMPLE, score: avg(scores), fala_pct: avg(falas), ...conv(xs), abertos: xs.filter((r) => r.outcome === "aberto").length, competencias,
      forcas: fortes, gargalos: fracas,
      coaching: [...new Map(recentes.flatMap((r) => r.analysis!.vendedor!.coaching.map((c) => ({ ...c, id: r.id }))).map((c) => [normName(c.tema + " " + c.recomendacao), c])).values()].slice(0, 3),
      evolucao: [...meses.entries()].sort().map(([mes, s]) => ({ mes, score: avg(s), n: s.length })), por_tipo: [...tipos.entries()].map(([tipo, s]) => ({ tipo, score: avg(s), n: s.length })), ids: xs.map((r) => r.id),
    };
  }).sort((a, b) => b.reunioes - a.reunioes);

  // ---------- visão executiva ----------
  const meses = new Map<string, { mes: string; reunioes: number; ganhos: number; perdidos: number; objecoes: number; qualificadas: number }>();
  for (const r of rows) { const m = month(r.happened_at), x = meses.get(m) ?? { mes: m, reunioes: 0, ganhos: 0, perdidos: 0, objecoes: 0, qualificadas: 0 }; x.reunioes++; if (r.outcome === "ganho") x.ganhos++; if (r.outcome === "perdido") x.perdidos++; if (["quente", "morno"].includes(r.analysis!.lead!.classificacao)) x.qualificadas++; x.objecoes = objMes.get(m) ?? 0; meses.set(m, x); }
  const prioritarias = rows.filter((r) => (r.outcome === "aberto" || r.outcome === "sem_vinculo") && ["quente", "morno"].includes(r.analysis!.lead!.classificacao))
    .sort((a, b) => (b.analysis!.lead!.score ?? 0) - (a.analysis!.lead!.score ?? 0)).slice(0, 10)
    .map((r) => ({ id: r.id, cliente: clientName(r), vendedor: sellerName(r), classificacao: r.analysis!.lead!.classificacao, score: r.analysis!.lead!.score, proximo_passo: r.analysis!.acoes?.proximo_passo ?? "", objecao_aberta: naoResolvidas.has(r.id), deal_id: r.deal_id, pipeline_id: r.pipeline_id }));
  const barreiras = pareto.filter((p) => p.abertas > 0).sort((a, b) => b.abertas - a.abertas).slice(0, 5).map((p) => ({ sub: p.sub, categoria: p.categoria, abertas: p.abertas, reunioes: p.reunioes, ids: p.ids }));
  const receita = rows.filter((r) => r.analysis!.financeiro?.receita_potencial_brl && (r.outcome === "aberto" || r.outcome === "sem_vinculo"));

  // Recomendações: regras fixas sobre os números acima; só aparecem com amostra mínima e sempre citam a base.
  const recomendacoes: Array<{ titulo: string; texto: string; base: string; ids: string[] }> = [];
  if (N >= RI_MIN_SAMPLE) {
    const b = barreiras[0];
    if (b && b.reunioes >= 2) recomendacoes.push({ titulo: "Atacar a principal barreira", texto: `Esta objeção ficou sem resolução confirmada em ${b.abertas} ocorrência(s). Preparar argumento padrão e material de apoio para o time.`, base: `objecao:${b.sub}`, ids: b.ids });
    const menos = cobertura.filter((c) => c.elegiveis >= 3 && c.pct != null).sort((a, b2) => (a.pct as number) - (b2.pct as number))[0];
    if (menos && (menos.pct as number) < 60) recomendacoes.push({ titulo: "Categoria elegível pouco explorada", texto: `Só ${menos.pct}% dos produtos elegíveis desta categoria foram trabalhados nas reuniões (${menos.explorados} de ${menos.elegiveis}).`, base: `categoria:${menos.categoria}`, ids: menos.ids });
    const d = dimsDesconhecidas[0];
    if (d && d.n / N >= 0.4) recomendacoes.push({ titulo: "Qualificação incompleta", texto: `Em ${d.n} de ${N} apresentações esta dimensão ficou sem informação. Incluir a pergunta no roteiro de diagnóstico.`, base: `dimensao:${d.dimensao}`, ids: rows.filter((r) => !r.analysis!.lead!.dimensoes.find((x) => x.dimensao === d.dimensao)?.conhecida).map((r) => r.id) });
    const skill = SELLER_SKILLS.map((k) => { const ns = rows.map((r) => r.analysis!.vendedor!.competencias.find((c) => c.competencia === k)).filter((c) => c?.avaliada && c.nota != null).map((c) => c!.nota as number); return { k, media: avg(ns), n: ns.length }; }).filter((s) => s.n >= RI_MIN_SAMPLE && s.media != null).sort((a, b2) => (a.media as number) - (b2.media as number))[0];
    if (skill && (skill.media as number) < 60) recomendacoes.push({ titulo: "Competência a treinar no time", texto: `Média ${skill.media} em ${skill.n} reuniões avaliadas. Priorizar no coaching coletivo.`, base: `competencia:${skill.k}`, ids: rows.map((r) => r.id) });
    const neg = t.marcas.list(1)[0];
    if (neg && neg.n >= 2) recomendacoes.push({ titulo: "Concorrente mais presente", texto: `Citado em ${neg.n} de ${N} apresentações. Revisar a argumentação competitiva e os comparativos.`, base: `marca:${neg.k}`, ids: neg.ids });
  }

  // Qualificação do SDR (antes × depois): só reuniões com briefing pré-reunião guardado na ficha.
  const sdr = rows.filter((r) => r.analysis!.pre_pos);
  const sdrList = (pickFn: (p: NonNullable<RiAnalysis["pre_pos"]>) => string[]) => sdr.flatMap((r) => pickFn(r.analysis!.pre_pos!).map((texto) => ({ texto, id: r.id }))).slice(0, 12);
  const qualificacao_sdr = {
    n: sdr.length, ids: sdr.map((r) => r.id),
    objecoes_antecipadas: sdr.reduce((s, r) => s + r.analysis!.pre_pos!.objecoes_ja_identificadas.length, 0), objecoes_novas: sdr.reduce((s, r) => s + r.analysis!.pre_pos!.objecoes_novas.length, 0),
    perguntas: sdrList((p) => p.perguntas_que_cabiam.map((q) => q.pergunta)), melhorias: sdrList((p) => p.melhorias_qualificacao),
  };

  return {
    min_amostra: RI_MIN_SAMPLE, amostra_ok: N >= RI_MIN_SAMPLE, processamento,
    executiva: {
      qualificacao_sdr,
      apresentacoes: { n: N, ids: rows.map((r) => r.id) },
      conversao: { ...conv(rows), abertos: rows.filter((r) => r.outcome === "aberto").length, sem_vinculo: rows.filter((r) => r.outcome === "sem_vinculo").length, ids_ganhos: won.map((r) => r.id), ids_perdidos: lost.map((r) => r.id) },
      prioritarias, cross_sell: { oportunidades: crossN, fundamentadas: crossFund, reunioes: cross.size, ids: [...cross] }, barreiras,
      qualificacao: ["quente", "morno", "frio", "incompleta"].map((k) => { const b = t.classe.m.get(k); return { k, n: b?.n ?? 0, ids: b?.ids ?? [] }; }),
      evolucao: [...meses.values()].sort((a, b) => a.mes.localeCompare(b.mes)), recomendacoes,
      receita_potencial: { total: receita.reduce((s, r) => s + (r.analysis!.financeiro!.receita_potencial_brl ?? 0), 0), n: receita.length, ids: receita.map((r) => r.id) },
    },
    compradores: {
      n: N, perfis: t.perfis.list(), motivadores: t.motivadores.list(), dores_tipo: t.dores.list(), dores: doresEx.slice(0, 12), aplicacoes: t.aplicacoes.list(), sinais_compra: sinaisC.slice(0, 12), sinais_risco: sinaisR.slice(0, 12),
      maturidade: t.maturidade.list(), equipamentos: t.equip.list(), dimensoes_desconhecidas: dimsDesconhecidas, comparacao: { ganhos: grupo(won), perdidos: grupo(lost) },
      conversao_interesse: t.interesse.list(12), conversao_perfil: t.perfilCrm.list(12),
    },
    vendedores,
    objecoes: { total: objTotal, reunioes_com: comObj.size, n_reunioes: N, pareto, evolucao: [...objMes.entries()].sort().map(([mes, total]) => ({ mes, total })), heat },
    portfolio: {
      matriz: { aplicacoes: APPLICATIONS.filter((ap) => [...matriz.keys()].some((k) => k.startsWith(ap + "|"))), categorias: cobertura.map((c) => c.categoria), cells: Object.fromEntries([...matriz.entries()].map(([k, v]) => [k, { elegiveis: v.elegiveis, explorados: v.explorados, ids: [...v.ids] }])) },
      cobertura, por_vendedor: [...porVend.values()],
      cross_sell: prods.filter((p) => p.nao_explorados > 0).sort((a, b) => b.nao_explorados - a.nao_explorados).slice(0, 15).map((p) => ({ produto: p.produto, categoria: p.categoria, n: p.nao_explorados, fundamentadas: p.fonte, base_instalada: p.base, ja_no_crm: p.ja_no_crm, ids: [...p.cross] })),
      solicitados: prods.filter((p) => p.solicitado > 0).sort((a, b) => b.solicitado - a.solicitado).slice(0, 10).map((p) => ({ produto: p.produto, categoria: p.categoria, n: p.solicitado, ids: [...p.ids] })),
      menos_explorados: prods.filter((p) => p.elegiveis >= 2 && p.explorados < p.elegiveis).sort((a, b) => a.explorados / a.elegiveis - b.explorados / b.elegiveis).slice(0, 10).map((p) => ({ produto: p.produto, categoria: p.categoria, elegiveis: p.elegiveis, explorados: p.explorados, ids: [...p.ids] })),
      base_instalada: prods.filter((p) => p.base > 0).sort((a, b) => b.base - a.base).slice(0, 10).map((p) => ({ produto: p.produto, categoria: p.categoria, n: p.base, ids: [...p.cross] })),
      tecnica: { afirmacoes: afirm, conflitos, lacunas },
    },
    concorrencia: {
      marcas: t.marcas.list(20).map((b) => { const i = marcaInfo.get(b.k)!; return { ...b, produtos: [...i.produtos].slice(0, 6), cenarios: i.cenarios, espontaneas: i.espontaneas, motivos: i.motivos, comparacoes: i.comparacoes }; }),
      instalados: t.instalados.list(15), negociacao, objecoes_competitivas: { n: objComp.size, ids: [...objComp] }, perdas: t.perdas.list(10), cenarios: t.cenarios.list(),
    },
  };
}
