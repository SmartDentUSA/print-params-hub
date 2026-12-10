// Revenue Intelligence do CRM — regras puras (sem banco e sem IA).
// Scores, formato da análise, painel consolidado e leitura da Product RAG V3.
/** Mesma lista do relatório de reunião (`blueprint-meeting-analyzer/rules.ts`); copiada porque uma função não importa a pasta de outra. */
export const PORTFOLIO_CATEGORIES = ["Soluções", "Resinas 3D", "Softwares", "Impressoras 3D", "Limpeza", "Pós impressão", "Finalização", "Cimentos", "Resinas diretas", "Fresagem", "Adesivos"] as const;

export const RI_MODEL = "openai/gpt-6-astra";
export const RI_MIN_CHARS = 200;
export const RI_MAX_CHARS = 400_000;
/** Limite enviado à IA: transcrições maiores são cortadas no fim (o começo traz a descoberta). */
export const RI_MODEL_CHARS = 120_000;

export const LEAD_CRITERIA = ["aderencia", "necessidade", "autoridade", "orcamento", "prazo", "engajamento"] as const;
/** Pesos do score do lead pós-apresentação (somam 100). */
export const LEAD_WEIGHTS: Record<(typeof LEAD_CRITERIA)[number], number> = { aderencia: 20, necessidade: 20, autoridade: 15, orcamento: 15, prazo: 15, engajamento: 15 };
export const LEAD_CRITERIA_LABEL: Record<(typeof LEAD_CRITERIA)[number], string> = { aderencia: "Aderência à solução", necessidade: "Necessidade", autoridade: "Poder de decisão", orcamento: "Orçamento", prazo: "Prazo de compra", engajamento: "Engajamento" };
export const OBJECTION_CATEGORIES = ["preco", "prazo", "confianca", "tecnica", "concorrencia", "necessidade", "decisor", "outro"] as const;
export const OBJECTION_LABEL: Record<string, string> = { preco: "Preço", prazo: "Prazo", confianca: "Confiança", tecnica: "Técnica", concorrencia: "Concorrência", necessidade: "Necessidade", decisor: "Decisor", outro: "Outra" };
export const BEHAVIOR_AXES = ["escuta", "descoberta", "objecoes", "fechamento"] as const;

const clamp = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0; };
const list = (v: unknown, max: number) => (Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, max);
const text = (v: unknown, max = 2000) => String(v ?? "").trim().slice(0, max);
const pick = <T extends string>(v: unknown, opts: readonly T[], fallback: T): T => (opts as readonly string[]).includes(String(v)) ? (v as T) : fallback;
export const normName = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Score do lead: média ponderada dos seis critérios, calculada no servidor (a IA só dá as notas por critério). */
export function leadScore(criterios: Record<string, unknown> | null | undefined): number {
  let total = 0;
  for (const k of LEAD_CRITERIA) total += clamp(criterios?.[k]) * LEAD_WEIGHTS[k];
  return Math.round(total / 100);
}
/** Temperatura pelo score: 70+ quente, 45–69 morno, abaixo disso frio. */
export const leadTemperature = (score: number): "quente" | "morno" | "frio" => score >= 70 ? "quente" : score >= 45 ? "morno" : "frio";
/** Score do vendedor: metade técnica (confrontada com a Product RAG V3), metade comportamento. */
export const sellerScore = (tecnica: unknown, comportamento: unknown) => Math.round((clamp(tecnica) + clamp(comportamento)) / 2);

export type RiAnalysis = ReturnType<typeof normalizeAnalysis>;

/** Valida e limita o que a IA devolveu; os scores finais nunca vêm prontos do modelo. */
// deno-lint-ignore no-explicit-any
export function normalizeAnalysis(raw: any) {
  const criterios = Object.fromEntries(LEAD_CRITERIA.map((k) => [k, clamp(raw?.lead?.criterios?.[k])])) as Record<(typeof LEAD_CRITERIA)[number], number>;
  const lscore = leadScore(criterios);
  const tec = clamp(raw?.vendedor?.tecnica?.score), comp = clamp(raw?.vendedor?.comportamento?.score);
  const cob = Array.isArray(raw?.portfolio?.cobertura) ? raw.portfolio.cobertura : [];
  return {
    resumo: text(raw?.resumo, 3000),
    tipo_reuniao: pick(raw?.tipo_reuniao, ["apresentacao", "demonstracao", "negociacao", "pos_venda", "outro"] as const, "outro"),
    cliente_nome: text(raw?.cliente_nome, 160),
    vendedor_nome: text(raw?.vendedor_nome, 160),
    lead: {
      score: lscore, temperatura: leadTemperature(lscore), criterios,
      sinais_compra: list(raw?.lead?.sinais_compra, 10), riscos: list(raw?.lead?.riscos, 10),
      estagio_decisao: text(raw?.lead?.estagio_decisao, 300), justificativa: text(raw?.lead?.justificativa, 1500),
    },
    portfolio: {
      cobertura: PORTFOLIO_CATEGORIES.map((categoria) => {
        // deno-lint-ignore no-explicit-any
        const x = cob.find((r: any) => normName(r?.categoria) === normName(categoria));
        const citou = x?.citou === true;
        return { categoria, citou, produtos: citou ? list(x?.produtos, 8) : [], evidencia: citou ? text(x?.evidencia, 400) : "" };
      }),
      produtos_interesse: list(raw?.portfolio?.produtos_interesse, 12),
      // deno-lint-ignore no-explicit-any
      cross_sell: (Array.isArray(raw?.portfolio?.cross_sell) ? raw.portfolio.cross_sell : []).slice(0, 8).map((c: any) => ({
        produto: text(c?.produto, 200), motivo: text(c?.motivo, 500), prioridade: pick(c?.prioridade, ["alta", "media", "baixa"] as const, "media"),
        // deno-lint-ignore no-explicit-any
      })).filter((c: any) => c.produto),
    },
    vendedor: {
      score: sellerScore(tec, comp),
      tecnica: {
        score: tec, acertos: list(raw?.vendedor?.tecnica?.acertos, 8),
        // deno-lint-ignore no-explicit-any
        erros: (Array.isArray(raw?.vendedor?.tecnica?.erros) ? raw.vendedor.tecnica.erros : []).slice(0, 8).map((e: any) => ({ afirmacao: text(e?.afirmacao, 500), correcao: text(e?.correcao, 600), fonte: text(e?.fonte, 200) })).filter((e: any) => e.afirmacao),
      },
      comportamento: {
        score: comp, fala_pct: clamp(raw?.vendedor?.comportamento?.fala_pct),
        ...(Object.fromEntries(BEHAVIOR_AXES.map((k) => [k, clamp(raw?.vendedor?.comportamento?.[k])])) as Record<(typeof BEHAVIOR_AXES)[number], number>),
        pontos_fortes: list(raw?.vendedor?.comportamento?.pontos_fortes, 8), melhorias: list(raw?.vendedor?.comportamento?.melhorias, 8),
      },
    },
    // deno-lint-ignore no-explicit-any
    objecoes: (Array.isArray(raw?.objecoes) ? raw.objecoes : []).slice(0, 12).map((o: any) => ({
      categoria: pick(o?.categoria, OBJECTION_CATEGORIES, "outro"), fala: text(o?.fala, 500), tratada: pick(o?.tratada, ["sim", "parcial", "nao"] as const, "nao"),
      resposta_vendedor: text(o?.resposta_vendedor, 600), resposta_sugerida: text(o?.resposta_sugerida, 800),
      // deno-lint-ignore no-explicit-any
    })).filter((o: any) => o.fala),
    // deno-lint-ignore no-explicit-any
    follow_up: (Array.isArray(raw?.follow_up) ? raw.follow_up : []).slice(0, 8).map((f: any) => ({
      acao: text(f?.acao, 300), quando: text(f?.quando, 120), canal: pick(f?.canal, ["whatsapp", "email", "ligacao", "reuniao", "outro"] as const, "outro"), mensagem: text(f?.mensagem, 1200),
      // deno-lint-ignore no-explicit-any
    })).filter((f: any) => f.acao),
    proximo_passo: text(raw?.proximo_passo, 500),
  };
}

const str = { type: "string" }, int = { type: "integer" }, arr = (items: unknown) => ({ type: "array", items });
const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

/** 1ª chamada: o que procurar na Product RAG V3 e quem falou. */
export const RI_TOPICS_SCHEMA = obj({ cliente_nome: str, vendedor_nome: str, consultas: arr(str) });
export const RI_TOPICS_PROMPT = `Você lê a transcrição de uma apresentação comercial da Smart Dent (odontologia digital, impressão 3D).
Devolva: o nome do cliente, o nome do vendedor da Smart Dent e até 8 consultas curtas (2 a 6 palavras) para buscar na base técnica oficial os produtos, resinas, equipamentos, softwares e afirmações técnicas discutidos (ex.: "Smart Print Bio Vitality indicações", "RayShape Edge Mini comprimento de onda"). Se um nome não aparecer, devolva texto vazio. Falas da conta "Oraculo SmartDent" são do vendedor.`;

/** 2ª chamada: análise completa, confrontada com os trechos da RAG. */
export const RI_ANALYSIS_SCHEMA = obj({
  resumo: str, tipo_reuniao: { type: "string", enum: ["apresentacao", "demonstracao", "negociacao", "pos_venda", "outro"] }, cliente_nome: str, vendedor_nome: str,
  lead: obj({ criterios: obj(Object.fromEntries(LEAD_CRITERIA.map((k) => [k, int]))), sinais_compra: arr(str), riscos: arr(str), estagio_decisao: str, justificativa: str }),
  portfolio: obj({
    cobertura: arr(obj({ categoria: { type: "string", enum: [...PORTFOLIO_CATEGORIES] }, citou: { type: "boolean" }, produtos: arr(str), evidencia: str })),
    produtos_interesse: arr(str),
    cross_sell: arr(obj({ produto: str, motivo: str, prioridade: { type: "string", enum: ["alta", "media", "baixa"] } })),
  }),
  vendedor: obj({
    tecnica: obj({ score: int, acertos: arr(str), erros: arr(obj({ afirmacao: str, correcao: str, fonte: str })) }),
    comportamento: obj({ score: int, fala_pct: int, escuta: int, descoberta: int, objecoes: int, fechamento: int, pontos_fortes: arr(str), melhorias: arr(str) }),
  }),
  objecoes: arr(obj({ categoria: { type: "string", enum: [...OBJECTION_CATEGORIES] }, fala: str, tratada: { type: "string", enum: ["sim", "parcial", "nao"] }, resposta_vendedor: str, resposta_sugerida: str })),
  follow_up: arr(obj({ acao: str, quando: str, canal: { type: "string", enum: ["whatsapp", "email", "ligacao", "reuniao", "outro"] }, mensagem: str })),
  proximo_passo: str,
});

export function analysisPrompt(ctx: { cliente: string; vendedor: string; rag: string; contexto: string }): string {
  return `Você é o analista de Revenue Intelligence da Smart Dent (odontologia digital: resinas 3D, impressoras, scanners, softwares e insumos).
Analise a transcrição de uma apresentação comercial e devolva o JSON pedido, em português do Brasil.

REGRAS
- Use somente o que está na transcrição e na BASE TÉCNICA OFICIAL abaixo. Não invente falas, números, preços ou produtos.
- Nunca escreva "lead" nem "Oraculo SmartDent": chame o cliente pelo nome (${ctx.cliente || "nome dito na reunião"}) e o vendedor pelo nome (${ctx.vendedor || "nome dito na reunião"}). Falas da conta "Oraculo SmartDent" são do vendedor.
- Notas de 0 a 100. Sem evidência na transcrição para um critério, dê nota baixa (até 30) e diga isso na justificativa.
- lead.criterios: aderencia (a solução serve ao que o cliente faz), necessidade (dor declarada), autoridade (quem decide), orcamento (capacidade/abertura para investir), prazo (quando pretende comprar), engajamento (perguntas, atenção, próximos passos aceitos).
- portfolio.cobertura: uma linha para CADA categoria (${PORTFOLIO_CATEGORIES.join(", ")}); citou=true só se o VENDEDOR falou dela na reunião.
- portfolio.cross_sell: produtos Smart Dent que fazem sentido oferecer além do interesse principal, com o motivo ligado ao que o cliente disse; só produtos que apareçam na BASE TÉCNICA ou na transcrição.
- vendedor.tecnica: compare cada afirmação técnica do vendedor com a BASE TÉCNICA OFICIAL. Em "erros" liste o que contradiz a base ou as regras ("fonte" = título do trecho usado). Se a base não cobre a afirmação, não a classifique como erro.
- vendedor.comportamento: fala_pct é a parcela aproximada de fala do vendedor; escuta, descoberta (perguntas de diagnóstico), objecoes (tratamento) e fechamento (próximo passo combinado).
- objecoes: cada objeção do cliente, com a fala resumida, se foi tratada e uma resposta sugerida apoiada na base técnica.
- follow_up: ações concretas para o vendedor, com quando, canal e uma mensagem pronta (sem preços).

CONTEXTO DO CRM
${ctx.contexto || "Sem vínculo com lead ou negócio."}

BASE TÉCNICA OFICIAL (Product RAG V3)
${ctx.rag || "Nenhum trecho encontrado para os assuntos desta reunião."}`;
}

export type RagHit = { title: string; source_type: string; text: string; authority: number; query: string };
/** Tipos de fonte da RAG V3 que servem de referência técnica (transcrições antigas e respostas aprendidas ficam fora). */
export const RAG_TECH_TYPES = ["product_master", "catalog_product", "catalog_document", "resin", "resin_document", "resin_doc", "method_doc", "validated_parameter", "parameter", "faq", "article", "governance_rule", "official_regulatory", "playbook_vendas", "company_kb"];

/** Junta os trechos por consulta, sem repetir, priorizando maior autoridade. */
export function ragContext(hits: RagHit[], rules: string[], maxChars = 14_000): { text: string; sources: Array<{ title: string; type: string; query: string }> } {
  const seen = new Set<string>(), sources: Array<{ title: string; type: string; query: string }> = [];
  let out = "";
  for (const h of [...hits].sort((a, b) => b.authority - a.authority)) {
    const key = h.title + "|" + h.text.slice(0, 80);
    if (seen.has(key) || !RAG_TECH_TYPES.includes(h.source_type)) continue;
    const block = `[${h.title}] (${h.source_type})\n${h.text.slice(0, 900)}\n\n`;
    if (out.length + block.length > maxChars) break;
    seen.add(key); out += block; sources.push({ title: h.title, type: h.source_type, query: h.query });
  }
  const r = [...new Set(rules.map((x) => x.trim()).filter(Boolean))].slice(0, 25);
  if (r.length) out += "REGRAS DE GOVERNANÇA\n" + r.map((x) => "- " + x).join("\n");
  return { text: out.trim(), sources };
}

/** Membro da equipe cujo nome bate com o nome dito na reunião (primeiro + último, ou nome completo); só quando é único. */
export function matchSeller<T extends { id: string; nome_completo: string }>(name: string, team: T[]): T | null {
  const n = normName(name);
  if (n.length < 3) return null;
  const parts = n.split(" ");
  const hits = team.filter((t) => {
    const full = normName(t.nome_completo), fp = full.split(" ");
    return full === n || (parts.length >= 2 && fp[0] === parts[0] && fp[fp.length - 1] === parts[parts.length - 1]) || (parts.length === 1 && fp[0] === parts[0]);
  });
  return hits.length === 1 ? hits[0] : null;
}

export type RiRow = { id: string; title: string; happened_at: string | null; team_member_id: string | null; seller_name: string | null; client_name: string | null; lead_score: number | null; seller_score: number | null; interest: string | null; analysis: RiAnalysis | null };
const avg = (xs: number[]) => xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;

/** Painel gerencial consolidado a partir das reuniões analisadas. */
export function riDashboard(rows: RiRow[]) {
  const done = rows.filter((r) => r.analysis);
  const temps = { quente: 0, morno: 0, frio: 0 } as Record<string, number>;
  const sellers = new Map<string, { name: string; n: number; s: number[]; l: number[]; t: number[]; c: number[] }>();
  const obj = new Map<string, { n: number; sim: number; parcial: number }>();
  const cross = new Map<string, { produto: string; n: number; alta: number }>();
  const cov = new Map<string, number>(PORTFOLIO_CATEGORIES.map((c) => [c, 0]));
  const follow: Array<{ meeting_id: string; title: string; cliente: string; vendedor: string; acao: string; quando: string; canal: string }> = [];
  for (const r of done) {
    const a = r.analysis!;
    temps[a.lead.temperatura] = (temps[a.lead.temperatura] ?? 0) + 1;
    const key = r.team_member_id ?? normName(r.seller_name || a.vendedor_nome) ?? "";
    const s = sellers.get(key) ?? { name: r.seller_name || a.vendedor_nome || "Vendedor não identificado", n: 0, s: [], l: [], t: [], c: [] };
    s.n++; s.s.push(a.vendedor.score); s.l.push(a.lead.score); s.t.push(a.vendedor.tecnica.score); s.c.push(a.vendedor.comportamento.score);
    sellers.set(key, s);
    for (const o of a.objecoes) { const x = obj.get(o.categoria) ?? { n: 0, sim: 0, parcial: 0 }; x.n++; if (o.tratada === "sim") x.sim++; else if (o.tratada === "parcial") x.parcial++; obj.set(o.categoria, x); }
    for (const c of a.portfolio.cross_sell) { const k = normName(c.produto); const x = cross.get(k) ?? { produto: c.produto, n: 0, alta: 0 }; x.n++; if (c.prioridade === "alta") x.alta++; cross.set(k, x); }
    for (const c of a.portfolio.cobertura) if (c.citou) cov.set(c.categoria, (cov.get(c.categoria) ?? 0) + 1);
    for (const f of a.follow_up.slice(0, 2)) follow.push({ meeting_id: r.id, title: r.title, cliente: r.client_name || a.cliente_nome, vendedor: s.name, acao: f.acao, quando: f.quando, canal: f.canal });
  }
  return {
    total: rows.length, analisadas: done.length,
    lead_score_medio: avg(done.map((r) => r.analysis!.lead.score)), vendedor_score_medio: avg(done.map((r) => r.analysis!.vendedor.score)),
    temperaturas: temps,
    vendedores: [...sellers.values()].map((s) => ({ nome: s.name, reunioes: s.n, score: avg(s.s), tecnica: avg(s.t), comportamento: avg(s.c), lead_score: avg(s.l) })).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)),
    objecoes: [...obj.entries()].map(([categoria, x]) => ({ categoria, total: x.n, tratadas: x.sim, parciais: x.parcial, taxa_tratamento: Math.round((x.sim / x.n) * 100) })).sort((a, b) => b.total - a.total),
    cross_sell: [...cross.values()].sort((a, b) => b.n - a.n || b.alta - a.alta).slice(0, 10),
    cobertura: [...cov.entries()].map(([categoria, n]) => ({ categoria, reunioes: n, pct: done.length ? Math.round((n / done.length) * 100) : 0 })),
    follow_ups: follow.slice(0, 30),
  };
}
