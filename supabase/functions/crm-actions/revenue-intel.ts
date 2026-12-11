// Revenue Intelligence do CRM — regras puras do motor v2 (sem banco e sem IA).
// Classificação da reunião, formato da análise, scores, verificação de evidências e leitura da Product RAG V3.
/** Mesma lista do relatório de reunião (`blueprint-meeting-analyzer/rules.ts`); copiada porque uma função não importa a pasta de outra. */
export const PORTFOLIO_CATEGORIES = ["Soluções", "Resinas 3D", "Softwares", "Impressoras 3D", "Limpeza", "Pós impressão", "Finalização", "Cimentos", "Resinas diretas", "Fresagem", "Adesivos"] as const;

export const RI_ENGINE_VERSION = 2;
export const RI_MODEL = "openai/gpt-6-astra";
export const RI_MIN_CHARS = 200;
export const RI_MAX_CHARS = 400_000;
/** Limite enviado à IA: transcrições maiores são cortadas no fim. */
export const RI_MODEL_CHARS = 120_000;
/** Abaixo disso o texto é um trecho, não uma reunião: não é analisado nem entra em indicador. */
export const RI_FRAGMENT_CHARS = 3_000;
/** Amostra mínima de reuniões para comparar vendedores ou afirmar tendência. */
export const RI_MIN_SAMPLE = 5;
/** Controle de qualidade: reuniões comerciais e de exclusão aprovadas antes de liberar o processamento em lote. */
export const RI_QA_COMMERCIAL = 5;
export const RI_QA_EXCLUSION = 1;
/** Enquanto o lote não é liberado, no máximo estas análises ficam sem revisão. */
export const RI_QA_MAX_OPEN = 12;

export const MEETING_TYPES = ["apresentacao_comercial", "demonstracao_tecnica", "negociacao", "follow_up", "treinamento", "pos_venda", "reuniao_interna", "fornecedor", "recrutamento", "outra", "nao_identificada"] as const;
/** Só estes tipos alimentam indicadores comerciais e avaliação de vendedor. */
export const ELIGIBLE_TYPES: readonly string[] = ["apresentacao_comercial", "demonstracao_tecnica", "negociacao", "follow_up"];
export const LEAD_DIMS = ["necessidade", "aderencia", "financeiro", "autoridade", "urgencia", "engajamento"] as const;
/** Pesos da qualificação pós-apresentação (somam 100). */
export const LEAD_WEIGHTS: Record<(typeof LEAD_DIMS)[number], number> = { necessidade: 20, aderencia: 20, financeiro: 15, autoridade: 15, urgencia: 15, engajamento: 15 };
/** Com menos que isto do peso conhecido, a qualificação é "incompleta" e não recebe score. */
export const LEAD_COVERAGE_MIN = 60;
export const SELLER_SKILLS = ["conhecimento_tecnico", "diagnostico_antes_preco", "escuta_ativa", "comunicacao", "empatia", "adaptacao_comportamental", "construcao_roi", "tratamento_objecoes", "exploracao_portfolio", "argumentacao_competitiva", "fechamento"] as const;
/** Menos competências observadas que isto: a reunião não gera nota do vendedor. */
export const SELLER_MIN_SKILLS = 5;
export const APPLICATIONS = ["coroas_sobre_implante", "coroas_sobre_dente", "inlay_onlay", "facetas", "provisorios", "proteses_totais", "placas_miorrelaxantes", "placas_clareamento", "alinhadores", "guias_cirurgicos", "modelos", "outra"] as const;
export const MOTIVATORS = ["produtividade", "reducao_custos", "internalizar_producao", "qualidade_clinica", "rapidez_entrega", "novas_receitas", "diferenciacao", "modernizacao", "experiencia_paciente", "outro"] as const;
export const PAIN_TYPES = ["operacional", "financeira", "clinica", "tecnica"] as const;
export const MATURITY = ["nao_digital", "iniciante", "intermediario", "avancado", "desconhecida"] as const;
export const EQUIP_TYPES = ["scanner_intraoral", "scanner_bancada", "impressora_3d", "fresadora", "forno", "software_cad", "pos_cura_lavagem", "outro"] as const;
export const BUYER_STYLES = ["dominante", "influente", "estavel", "analitico", "indeterminado"] as const;
export const COMP_SCENARIOS = ["equipamento_instalado", "negociacao_ativa", "comparacao", "mencao"] as const;
export const OBJECTION_KINDS = ["pergunta", "duvida", "objecao", "condicao", "recusa"] as const;
/** Intensidade só quando a fala sustenta; sem base fica "indeterminada". */
export const OBJECTION_INTENSITY = ["baixa", "media", "alta", "indeterminada"] as const;
/** Relação da objeção com a qualificação feita antes da reunião (só existe quando há briefing pré-reunião). */
export const OBJECTION_SDR = ["ja_identificada", "antecipavel", "nao_antecipavel", "sem_briefing"] as const;
export const OBJECTION_STATUS = ["resolvida", "parcial", "nao_resolvida", "nao_respondida", "indeterminada"] as const;
export const CLAIM_STATUS = ["validada", "condicional", "nao_verificada", "conflitante", "desatualizada"] as const;
export const PRODUCT_STATUS = ["nao_aplicavel", "elegibilidade_desconhecida", "potencial_investigar", "elegivel", "mencionado", "demonstrado", "interesse_confirmado", "ofertado", "incluido_proposta", "adquirido", "recusado", "elegivel_nao_explorado"] as const;
/** Estados em que o produto foi de fato trabalhado na reunião ou no CRM. */
export const EXPLORED_STATUS: readonly string[] = ["mencionado", "demonstrado", "interesse_confirmado", "ofertado", "incluido_proposta", "adquirido", "recusado"];
/** Estados com elegibilidade confirmada (trabalhados ou não). */
export const ELIGIBLE_STATUS: readonly string[] = [...EXPLORED_STATUS, "elegivel", "elegivel_nao_explorado"];

/** Objeções: categoria → subcategorias específicas (não existe "Outra"). */
export const OBJECTION_TAXONOMY: Record<string, { label: string; subs: Record<string, string> }> = {
  financeiro_credito: { label: "Financeiro e crédito", subs: { preco_acima_orcamento: "Preço acima do orçamento", aprovacao_credito: "Aprovação de crédito ou financiamento", parcelamento_entrada: "Parcelamento e entrada", fluxo_caixa: "Fluxo de caixa no momento", pedido_desconto: "Pedido de desconto" } },
  roi: { label: "ROI", subs: { tempo_retorno: "Tempo de retorno do investimento", volume_insuficiente: "Volume de casos insuficiente", custo_por_peca: "Custo por peça e insumos", comparacao_terceirizar: "Comparação com terceirizar no laboratório" } },
  equipamentos: { label: "Equipamentos e aplicações", subs: { precisao_qualidade: "Precisão e qualidade do resultado", velocidade_capacidade: "Velocidade e capacidade", indicacao_equipamento: "Serve para a aplicação desejada", durabilidade_manutencao: "Durabilidade e manutenção" } },
  software: { label: "Software e aplicações", subs: { aprender_software: "Dificuldade de aprender o software", licenca_mensalidade: "Licença e mensalidade", recursos_software: "Recursos e módulos do software" } },
  materiais: { label: "Materiais e indicações clínicas", subs: { indicacao_clinica: "Indicação clínica do material", resistencia_longevidade: "Resistência e longevidade", estetica: "Estética do resultado", registro_biosseguranca: "Registro e biossegurança" } },
  implementacao: { label: "Implementação e operação", subs: { tempo_equipe: "Falta de tempo ou de equipe", curva_aprendizado: "Curva de aprendizado do fluxo digital", espaco_infraestrutura: "Espaço e infraestrutura", treinamento: "Treinamento da equipe" } },
  compatibilidade: { label: "Compatibilidade", subs: { equipamento_existente: "Compatível com o que já possui", sistema_aberto: "Sistema aberto e arquivos", insumos_terceiros: "Uso com insumos ou equipamentos de terceiros" } },
  suporte: { label: "Suporte técnico", subs: { assistencia_garantia: "Assistência técnica e garantia", suporte_dia_a_dia: "Suporte no dia a dia", reposicao_pecas: "Reposição de peças" } },
  marca_concorrencia: { label: "Marca e concorrência", subs: { preferencia_concorrente: "Preferência por concorrente", proposta_concorrente: "Proposta concorrente mais barata", confianca_marca: "Confiança na marca", experiencia_negativa: "Experiência negativa anterior" } },
  decisao: { label: "Decisão", subs: { consultar_socio: "Precisa consultar sócio ou família", momento_inadequado: "Não é o momento", pesquisando_opcoes: "Ainda pesquisando opções", sem_urgencia: "Sem urgência" } },
  logistica: { label: "Logística", subs: { prazo_entrega: "Prazo de entrega", frete_instalacao: "Frete e instalação", disponibilidade: "Disponibilidade em estoque" } },
  configuracao: { label: "Configuração da solução", subs: { itens_kit: "Itens do kit ou combo", modelo_versao: "Qual modelo ou versão escolher", acessorios: "Acessórios e complementos" } },
};
export const OBJECTION_SUBS = Object.values(OBJECTION_TAXONOMY).flatMap((c) => Object.keys(c.subs));
export const subCategory = (sub: string) => Object.keys(OBJECTION_TAXONOMY).find((c) => sub in OBJECTION_TAXONOMY[c].subs) ?? null;
export const subLabel = (sub: string) => { const c = subCategory(sub); return c ? OBJECTION_TAXONOMY[c].subs[sub] : sub; };

/** Rótulos de tela: o navegador recebe daqui para não manter uma segunda lista. */
export const RI_LABELS = {
  tipo: { apresentacao_comercial: "Apresentação comercial", demonstracao_tecnica: "Demonstração técnica", negociacao: "Negociação", follow_up: "Follow-up", treinamento: "Treinamento", pos_venda: "Pós-venda", reuniao_interna: "Reunião interna", fornecedor: "Reunião com fornecedor", recrutamento: "Recrutamento", outra: "Outra", nao_identificada: "Não identificada" },
  dimensao: { necessidade: "Necessidade e dor", aderencia: "Aderência da solução", financeiro: "Viabilidade financeira", autoridade: "Autoridade de decisão", urgencia: "Urgência", engajamento: "Engajamento" },
  competencia: { conhecimento_tecnico: "Conhecimento técnico", diagnostico_antes_preco: "Diagnóstico antes do preço", escuta_ativa: "Escuta ativa", comunicacao: "Comunicação", empatia: "Empatia", adaptacao_comportamental: "Adaptação comportamental", construcao_roi: "Construção de ROI", tratamento_objecoes: "Tratamento de objeções", exploracao_portfolio: "Exploração do portfólio", argumentacao_competitiva: "Argumentação competitiva", fechamento: "Fechamento" },
  aplicacao: { coroas_sobre_implante: "Coroas sobre implante", coroas_sobre_dente: "Coroas sobre dente", inlay_onlay: "Inlay/Onlay", facetas: "Facetas", provisorios: "Provisórios", proteses_totais: "Próteses totais", placas_miorrelaxantes: "Placas miorrelaxantes", placas_clareamento: "Placas de clareamento", alinhadores: "Alinhadores invisíveis", guias_cirurgicos: "Guias cirúrgicos", modelos: "Modelos", outra: "Outra aplicação" },
  motivador: { produtividade: "Produtividade", reducao_custos: "Reduzir custos", internalizar_producao: "Trazer a produção para dentro", qualidade_clinica: "Qualidade clínica", rapidez_entrega: "Entregar mais rápido", novas_receitas: "Novas receitas", diferenciacao: "Diferenciação", modernizacao: "Modernização", experiencia_paciente: "Experiência do paciente", outro: "Outro motivador" },
  dor: { operacional: "Operacional", financeira: "Financeira", clinica: "Clínica", tecnica: "Técnica" },
  maturidade: { nao_digital: "Ainda não digital", iniciante: "Iniciante", intermediario: "Intermediário", avancado: "Avançado", desconhecida: "Não informada" },
  equipamento: { scanner_intraoral: "Scanner intraoral", scanner_bancada: "Scanner de bancada", impressora_3d: "Impressora 3D", fresadora: "Fresadora", forno: "Forno", software_cad: "Software CAD", pos_cura_lavagem: "Lavagem e pós-cura", outro: "Outro equipamento" },
  estilo: { dominante: "Direto e decidido", influente: "Expansivo e relacional", estavel: "Cauteloso e estável", analitico: "Analítico e detalhista", indeterminado: "Sem evidência suficiente" },
  cenario: { equipamento_instalado: "Equipamento instalado", negociacao_ativa: "Negociação ativa", comparacao: "Comparação", mencao: "Menção" },
  objecao_tipo: { pergunta: "Pergunta", duvida: "Dúvida", objecao: "Objeção", condicao: "Condição", recusa: "Recusa" },
  objecao_situacao: { resolvida: "Resolução confirmada", parcial: "Resolvida em parte", nao_resolvida: "Não resolvida", nao_respondida: "Não respondida", indeterminada: "Sem confirmação do cliente" },
  afirmacao: { validada: "Validada", condicional: "Condicional", nao_verificada: "Não verificada", conflitante: "Conflitante", desatualizada: "Informação desatualizada" },
  produto_status: { nao_aplicavel: "Não aplicável", elegibilidade_desconhecida: "Elegibilidade desconhecida", potencial_investigar: "Potencial a investigar", elegivel: "Elegível", mencionado: "Mencionado", demonstrado: "Demonstrado", interesse_confirmado: "Interesse confirmado", ofertado: "Ofertado", incluido_proposta: "Incluído em proposta", adquirido: "Adquirido", recusado: "Recusado", elegivel_nao_explorado: "Elegível e não explorado" },
  classificacao: { quente: "Quente", morno: "Morno", frio: "Frio", incompleta: "Qualificação incompleta" },
  resultado: { ganho: "Ganho", perdido: "Perdido", aberto: "Em aberto", sem_vinculo: "Sem negócio vinculado" },
  momento: { inicio: "Início", meio: "Meio", fim: "Fim" },
  momento_origem: { horario_registrado: "Horário registrado na transcrição", posicao_estimada: "Posição estimada no texto", indicado_pela_analise: "Indicado pela análise" },
  intensidade: { baixa: "Baixa", media: "Média", alta: "Alta", indeterminada: "Sem evidência de intensidade" },
  objecao_sdr: { ja_identificada: "Já identificada pelo SDR", antecipavel: "Podia ter sido antecipada", nao_antecipavel: "Só aparecia na reunião", sem_briefing: "Sem briefing para comparar" },
  contexto: { briefing_original: "Briefing original preservado", ficha_sem_briefing: "Ficha original sem briefing do SDR", contexto_reconstruido: "Contexto histórico reconstruído", metadados_incompletos: "Metadados incompletos", sem_vinculo: "Sem vínculo confirmado" },
  objecao_categoria: Object.fromEntries(Object.entries(OBJECTION_TAXONOMY).map(([k, v]) => [k, v.label])),
  objecao_sub: Object.fromEntries(OBJECTION_SUBS.map((s) => [s, subLabel(s)])),
} as const;

const list = (v: unknown, max: number, len = 400) => (Array.isArray(v) ? v : []).map((x) => String(x ?? "").trim().slice(0, len)).filter(Boolean).slice(0, max);
const text = (v: unknown, max = 2000) => String(v ?? "").trim().slice(0, max);
const pick = <T extends string>(v: unknown, opts: readonly T[], fallback: T): T => (opts as readonly string[]).includes(String(v)) ? (v as T) : fallback;
// deno-lint-ignore no-explicit-any
const rows = (v: unknown, max: number): any[] => (Array.isArray(v) ? v : []).slice(0, max);
/** Nota de 0 a 100 ou nula: ausência de evidência nunca vira zero. */
export const grade = (v: unknown): number | null => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : null; };
export const normName = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

/** Posição (0–1) de uma fala dentro da transcrição, ou nulo quando a fala não está lá. Compara os primeiros 50 caracteres normalizados. */
export function quotePosition(transcriptNorm: string, quote: unknown): number | null {
  const q = normName(quote).slice(0, 50);
  if (q.length < 12 || !transcriptNorm.length) return null;
  const i = transcriptNorm.indexOf(q);
  return i < 0 ? null : i / transcriptNorm.length;
}
export const moment = (pos: number | null): "inicio" | "meio" | "fim" | null => pos == null ? null : pos < 1 / 3 ? "inicio" : pos < 2 / 3 ? "meio" : "fim";

export type LeadDim = { dimensao: (typeof LEAD_DIMS)[number]; conhecida: boolean; nota: number | null; criterios: string; evidencias: Evidence[]; desconhecido: string[] };
export type Evidence = { fala: string; interlocutor: string; timestamp: string; verificada: boolean };

/** Qualificação do lead: média ponderada só das dimensões conhecidas; cobertura = peso conhecido. Abaixo da cobertura mínima não há score. */
export function leadScoring(dims: Array<{ dimensao: string; conhecida: boolean; nota: number | null }>) {
  let known = 0, total = 0;
  for (const k of LEAD_DIMS) {
    const d = dims.find((x) => x.dimensao === k);
    if (!d || !d.conhecida || d.nota == null) continue;
    known += LEAD_WEIGHTS[k]; total += d.nota * LEAD_WEIGHTS[k];
  }
  const parcial = known ? Math.round(total / known) : null;
  const completa = known >= LEAD_COVERAGE_MIN;
  const classificacao: "quente" | "morno" | "frio" | "incompleta" = !completa || parcial == null ? "incompleta" : parcial >= 70 ? "quente" : parcial >= 45 ? "morno" : "frio";
  return { score: completa ? parcial : null, score_parcial: parcial, cobertura: known, classificacao };
}
/** Nota do vendedor: média das competências observadas; com menos de 5 observadas não há nota. */
export function sellerScoring(skills: Array<{ avaliada: boolean; nota: number | null }>) {
  const xs = skills.filter((s) => s.avaliada && s.nota != null).map((s) => s.nota as number);
  return { score: xs.length >= SELLER_MIN_SKILLS ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null, avaliadas: xs.length };
}

export type RiAnalysis = ReturnType<typeof buildAnalysis>;

/** Junta a triagem e as duas análises num único registro, valida os valores e confere cada fala na transcrição. Scores nunca vêm prontos do modelo. */
// deno-lint-ignore no-explicit-any
export function buildAnalysis(triage: any, a: any, b: any, transcript: string, opts: { openOpportunities?: string[]; preBriefing?: { lead_score_pre: number | null } | null } = {}) {
  const tn = normName(transcript);
  let evTotal = 0, evOk = 0;
  const ev = (e: unknown): Evidence => {
    // deno-lint-ignore no-explicit-any
    const x = (e ?? {}) as any, fala = text(x.fala, 500);
    const verificada = fala ? quotePosition(tn, fala) != null : false;
    if (fala) { evTotal++; if (verificada) evOk++; }
    return { fala, interlocutor: text(x.interlocutor, 120), timestamp: text(x.timestamp, 20), verificada };
  };
  const tipo = pick(triage?.tipo, MEETING_TYPES, "nao_identificada");
  const elegivel = ELIGIBLE_TYPES.includes(tipo);
  const base = {
    versao: RI_ENGINE_VERSION, tipo, tipo_confianca: grade(triage?.confianca), tipo_justificativa: text(triage?.justificativa, 600), elegivel,
    resumo: text(a?.resumo_executivo || triage?.resumo, 3000), cliente_nome: text(triage?.cliente_nome, 160), vendedor_nome: text(triage?.vendedor_nome, 160),
    participantes: rows(triage?.participantes, 12).map((p) => ({ nome: text(p?.nome, 120), papel: pick(p?.papel, ["vendedor", "cliente", "equipe_smartdent", "fornecedor", "outro"] as const, "outro") })).filter((p) => p.nome),
  };
  if (!elegivel || !a || !b) return { ...base, comprador: null, lead: null, objecoes: [], concorrentes: [], financeiro: null, marketing: null, vendedor: null, tecnica: null, portfolio: null, acoes: null, interesse_original: "", interesse_ampliado: [] as string[], evidencias: { total: 0, verificadas: 0 }, pre_pos: null as PrePos | null };

  const dimensoes: LeadDim[] = LEAD_DIMS.map((k) => {
    const d = rows(a.lead_dimensoes, 12).find((x) => x?.dimensao === k);
    const nota = grade(d?.nota), conhecida = d?.conhecida === true && nota != null;
    return { dimensao: k, conhecida, nota: conhecida ? nota : null, criterios: text(d?.criterios, 500), evidencias: rows(d?.evidencias, 3).map(ev).filter((e) => e.fala), desconhecido: list(d?.desconhecido, 5) };
  });
  const competencias = SELLER_SKILLS.map((k) => {
    const c = rows(b.competencias, 20).find((x) => x?.competencia === k);
    const nota = grade(c?.nota), avaliada = c?.avaliada === true && nota != null;
    return { competencia: k, avaliada, nota: avaliada ? nota : null, justificativa: text(c?.justificativa, 600), evidencia: ev({ fala: c?.fala, interlocutor: base.vendedor_nome, timestamp: c?.timestamp }) };
  });
  const open = (opts.openOpportunities ?? []).map(normName).filter((x) => x.length >= 4);
  const fala = grade(b.fala_vendedor_pct);
  return {
    ...base,
    interesse_original: text(a.interesse_original, 300), interesse_ampliado: list(a.interesse_ampliado, 10, 200),
    comprador: {
      perfil: { estilo: pick(a.perfil?.estilo, BUYER_STYLES, "indeterminado"), descricao: text(a.perfil?.descricao, 800) },
      contexto: text(a.contexto_profissional, 800), estrutura: text(a.estrutura, 800),
      maturidade: pick(a.maturidade_digital, MATURITY, "desconhecida"), maturidade_evidencia: text(a.maturidade_evidencia, 400),
      equipamentos: rows(a.equipamentos, 12).map((e) => ({ tipo: pick(e?.tipo, EQUIP_TYPES, "outro"), marca: text(e?.marca, 80), modelo: text(e?.modelo, 120), concorrente: e?.concorrente === true })).filter((e) => e.marca || e.modelo),
      aplicacoes: rows(a.aplicacoes, 14).map((p) => ({ aplicacao: pick(p?.aplicacao, APPLICATIONS, "outra"), descricao: text(p?.descricao, 160), realiza_hoje: p?.realiza_hoje === true, volume: text(p?.volume, 120), evidencia: ev(p?.evidencia) })),
      custos: rows(a.custos_declarados, 8).map((c) => ({ item: text(c?.item, 160), valor: text(c?.valor, 80), evidencia: ev(c?.evidencia) })).filter((c) => c.item),
      dores: rows(a.dores, 12).map((d) => ({ tipo: pick(d?.tipo, PAIN_TYPES, "operacional"), texto: text(d?.texto, 300), evidencia: ev(d?.evidencia) })).filter((d) => d.texto),
      motivadores: rows(a.motivadores, 8).map((m) => ({ motivador: pick(m?.motivador, MOTIVATORS, "outro"), texto: text(m?.texto, 300) })).filter((m) => m.texto),
      barreiras: list(a.barreiras, 8), decisores: rows(a.decisores, 6).map((d) => ({ nome: text(d?.nome, 120), papel: pick(d?.papel, ["decisor", "influenciador", "usuario", "desconhecido"] as const, "desconhecido") })).filter((d) => d.nome),
      sinais_compra: rows(a.sinais_compra, 10).map((s) => ({ texto: text(s?.texto, 300), evidencia: ev(s?.evidencia) })).filter((s) => s.texto),
      sinais_risco: rows(a.sinais_risco, 10).map((s) => ({ texto: text(s?.texto, 300), evidencia: ev(s?.evidencia) })).filter((s) => s.texto),
    },
    lead: { ...leadScoring(dimensoes), dimensoes },
    objecoes: rows(a.objecoes, 15).map((o) => {
      const sub = pick(o?.subcategoria, OBJECTION_SUBS, ""), e = ev({ fala: o?.fala, interlocutor: o?.interlocutor, timestamp: o?.timestamp });
      return {
        categoria: subCategory(sub) ?? "", sub, especifica: text(o?.especifica, 120), tipo: pick(o?.tipo, OBJECTION_KINDS, "duvida"), evidencia: e,
        momento: moment(quotePosition(tn, e.fala)) ?? pick(o?.momento, ["inicio", "meio", "fim"] as const, "meio"),
        // Horário só quando a transcrição traz a marcação; senão vale a posição do trecho no texto (estimativa), nunca um horário inventado.
        momento_origem: (e.timestamp ? "horario_registrado" : quotePosition(tn, e.fala) != null ? "posicao_estimada" : "indicado_pela_analise") as "horario_registrado" | "posicao_estimada" | "indicado_pela_analise",
        produto: text(o?.produto, 160), intensidade: pick(o?.intensidade, OBJECTION_INTENSITY, "indeterminada"),
        sdr: opts.preBriefing ? pick(o?.sdr, OBJECTION_SDR, "sem_briefing") : ("sem_briefing" as (typeof OBJECTION_SDR)[number]),
        argumento_vendedor: text(o?.argumento_vendedor, 600), reacao_cliente: text(o?.reacao_cliente, 400), situacao: pick(o?.situacao, OBJECTION_STATUS, "indeterminada"), resposta_sugerida: text(o?.resposta_sugerida, 800),
      };
    }).filter((o) => o.sub && o.evidencia.fala),
    concorrentes: rows(a.concorrentes, 10).map((c) => ({
      marca: text(c?.marca, 80), produto: text(c?.produto, 120), cenario: pick(c?.cenario, COMP_SCENARIOS, "mencao"), mencionado_por: pick(c?.mencionado_por, ["cliente", "vendedor"] as const, "cliente"), espontanea: c?.espontanea === true,
      motivo_preferencia: text(c?.motivo_preferencia, 400), comparacao: text(c?.comparacao, 500), evidencia: ev(c?.evidencia),
    })).filter((c) => c.marca),
    financeiro: {
      investimento_discutido: text(a.financeiro?.investimento_discutido, 400), forma_pagamento: text(a.financeiro?.forma_pagamento, 300), capacidade_declarada: text(a.financeiro?.capacidade_declarada, 400),
      roi_discutido: a.financeiro?.roi_discutido === true, roi_resumo: text(a.financeiro?.roi_resumo, 500),
      // Receita potencial só vale quando o valor foi dito na reunião (com a base registrada).
      receita_potencial_brl: Number(a.financeiro?.receita_potencial_brl) > 0 && text(a.financeiro?.receita_base, 400) ? Math.round(Number(a.financeiro.receita_potencial_brl)) : null, receita_base: text(a.financeiro?.receita_base, 400),
    },
    marketing: Object.fromEntries(["duvidas", "linguagem_cliente", "demandas_nao_atendidas", "materiais_cientificos", "videos", "demonstracoes", "oportunidades_campanha", "problemas_campanha"].map((k) => [k, list(a.marketing?.[k], 6, 300)])) as Record<string, string[]>,
    vendedor: { ...sellerScoring(competencias), fala_pct: fala, competencias, pontos_fortes: list(b.pontos_fortes, 6), gargalos: list(b.gargalos, 6), coaching: rows(b.coaching, 3).map((c) => ({ tema: text(c?.tema, 120), recomendacao: text(c?.recomendacao, 500), exemplo: text(c?.exemplo, 400) })).filter((c) => c.recomendacao) },
    tecnica: {
      afirmacoes: rows(b.afirmacoes, 15).map((x) => ({ afirmacao: text(x?.afirmacao, 500), classificacao: pick(x?.classificacao, CLAIM_STATUS, "nao_verificada"), justificativa: text(x?.justificativa, 600), fonte: text(x?.fonte, 200), evidencia: ev({ fala: x?.afirmacao, interlocutor: x?.interlocutor, timestamp: x?.timestamp }) })).filter((x) => x.afirmacao)
        // Sem fonte da base técnica não existe "validada": vira "não verificada".
        .map((x) => x.classificacao === "validada" && !x.fonte ? { ...x, classificacao: "nao_verificada" as const } : x),
      argumentos: rows(b.argumentos, 8).map((x) => ({ argumento: text(x?.argumento, 400), produto: text(x?.produto, 160), efeito: text(x?.efeito, 300) })).filter((x) => x.argumento),
      lacunas: list(b.lacunas_conhecimento, 8, 300),
    },
    portfolio: {
      produtos: rows(b.produtos, 25).map((p) => {
        const produto = text(p?.produto, 200), n = normName(produto);
        return {
          produto, categoria: pick(p?.categoria, [...PORTFOLIO_CATEGORIES, "Outra"] as const, "Outra"), status: pick(p?.status, PRODUCT_STATUS, "elegibilidade_desconhecida"),
          aplicacoes: list(p?.aplicacoes, 6).filter((x) => (APPLICATIONS as readonly string[]).includes(x)), base_instalada: p?.base_instalada === true,
          justificativa: text(p?.justificativa, 500), evidencia: text(p?.evidencia, 400), fonte: text(p?.fonte, 200),
          ja_no_crm: n.length >= 4 && open.some((o) => o.includes(n) || n.includes(o)),
        };
      }).filter((p) => p.produto)
        // Elegibilidade afirmada sem fonte da base técnica nem fala do cliente fica como "potencial a investigar".
        .map((p) => (p.status === "elegivel" || p.status === "elegivel_nao_explorado") && !p.fonte && !p.evidencia ? { ...p, status: "potencial_investigar" as const } : p),
    },
    acoes: {
      proximo_passo: text(b.proximo_passo, 500),
      proximas: rows(b.proximas_acoes, 8).map((x) => ({ acao: text(x?.acao, 300), responsavel: text(x?.responsavel, 120), quando: text(x?.quando, 120), canal: pick(x?.canal, ["whatsapp", "email", "reuniao", "outro"] as const, "outro") })).filter((x) => x.acao),
      materiais: rows(b.materiais, 8).map((x) => ({ titulo: text(x?.titulo, 200), tipo: text(x?.tipo, 60), motivo: text(x?.motivo, 300) })).filter((x) => x.titulo),
      follow_up: { canal: pick(b.follow_up?.canal, ["whatsapp", "email"] as const, "whatsapp"), mensagem: text(b.follow_up?.mensagem, 1500) },
    },
    evidencias: { total: evTotal, verificadas: evOk },
    // Antes × depois: só existe quando a reunião tem briefing pré-reunião guardado na ficha (fotografia do agendamento).
    pre_pos: opts.preBriefing ? prePos(a.pre_pos, opts.preBriefing.lead_score_pre) : null,
  };
}

export type PrePos = ReturnType<typeof prePos>;
/** Comparação entre o que o SDR sabia antes e o que apareceu na reunião. A nota anterior é a do cadastro (outra escala): fica lado a lado, sem subtração. */
// deno-lint-ignore no-explicit-any
function prePos(x: any, leadScorePre: number | null) {
  return {
    antecipado: list(x?.antecipado, 10, 300), objecoes_ja_identificadas: list(x?.objecoes_ja_identificadas, 10, 300),
    objecoes_novas: rows(x?.objecoes_novas, 12).map((o) => ({ objecao: text(o?.objecao, 300), momento: pick(o?.momento, ["inicio", "meio", "fim"] as const, "meio") })).filter((o) => o.objecao),
    perguntas_que_cabiam: rows(x?.perguntas_que_cabiam, 8).map((q) => ({ pergunta: text(q?.pergunta, 300), motivo: text(q?.motivo, 400) })).filter((q) => q.pergunta),
    nao_identificavel_antes: list(x?.nao_identificavel_antes, 10, 300), mudanca_interesse: text(x?.mudanca_interesse, 600),
    produtos_adicionais: list(x?.produtos_adicionais, 10, 200), melhorias_qualificacao: list(x?.melhorias_qualificacao, 6, 400),
    lead_score_pre: leadScorePre,
  };
}

// ---------- formatos pedidos à IA ----------
const str = { type: "string" }, bool = { type: "boolean" }, intN = { type: ["integer", "null"] }, numN = { type: ["number", "null"] };
const arr = (items: unknown) => ({ type: "array", items });
const en = (v: readonly string[]) => ({ type: "string", enum: [...v] });
const obj = (properties: Record<string, unknown>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const EV = obj({ fala: str, interlocutor: str, timestamp: str });

export const RI_TRIAGE_SCHEMA = obj({
  tipo: en(MEETING_TYPES), confianca: { type: "integer" }, justificativa: str, resumo: str, cliente_nome: str, vendedor_nome: str,
  participantes: arr(obj({ nome: str, papel: en(["vendedor", "cliente", "equipe_smartdent", "fornecedor", "outro"]) })),
  produtos_citados: arr(str), consultas: arr(str),
});
export const RI_TRIAGE_PROMPT = `Você faz a triagem de transcrições de reuniões da Smart Dent (odontologia digital: scanners, impressoras 3D, resinas, softwares, insumos).
1. Classifique o TIPO da reunião: apresentacao_comercial (apresentação a um cliente em potencial), demonstracao_tecnica (demonstração de produto a cliente em potencial), negociacao (proposta, preço e condições), follow_up (retomada comercial), treinamento (ensinar cliente ou equipe a usar), pos_venda (suporte ou acompanhamento de quem já comprou), reuniao_interna (só equipe Smart Dent), fornecedor, recrutamento, outra, nao_identificada (texto insuficiente). Informe a confiança (0 a 100) e a justificativa em uma frase.
2. Liste os participantes e o papel de cada um. Falas da conta "Oraculo SmartDent" são do vendedor da Smart Dent.
3. Informe o nome do cliente e do vendedor (texto vazio se não aparecer) e um resumo de até 4 frases.
4. produtos_citados: nomes de produtos, equipamentos, resinas e softwares ditos na reunião, como foram ditos (Smart Dent e de outras marcas).
5. consultas: até 10 buscas curtas (2 a 6 palavras) para conferir na base técnica oficial as afirmações técnicas, indicações, compatibilidades e protocolos discutidos.
Não invente nada que não esteja no texto.`;

export const RI_BUYER_SCHEMA = obj({
  resumo_executivo: str, interesse_original: str, interesse_ampliado: arr(str),
  perfil: obj({ estilo: en(BUYER_STYLES), descricao: str }), contexto_profissional: str, estrutura: str, maturidade_digital: en(MATURITY), maturidade_evidencia: str,
  equipamentos: arr(obj({ tipo: en(EQUIP_TYPES), marca: str, modelo: str, concorrente: bool })),
  aplicacoes: arr(obj({ aplicacao: en(APPLICATIONS), descricao: str, realiza_hoje: bool, volume: str, evidencia: EV })),
  custos_declarados: arr(obj({ item: str, valor: str, evidencia: EV })),
  dores: arr(obj({ tipo: en(PAIN_TYPES), texto: str, evidencia: EV })), motivadores: arr(obj({ motivador: en(MOTIVATORS), texto: str })),
  barreiras: arr(str), decisores: arr(obj({ nome: str, papel: en(["decisor", "influenciador", "usuario", "desconhecido"]) })),
  sinais_compra: arr(obj({ texto: str, evidencia: EV })), sinais_risco: arr(obj({ texto: str, evidencia: EV })),
  lead_dimensoes: arr(obj({ dimensao: en(LEAD_DIMS), conhecida: bool, nota: intN, criterios: str, evidencias: arr(EV), desconhecido: arr(str) })),
  objecoes: arr(obj({ subcategoria: en(OBJECTION_SUBS), especifica: str, tipo: en(OBJECTION_KINDS), fala: str, interlocutor: str, timestamp: str, momento: en(["inicio", "meio", "fim"]), argumento_vendedor: str, reacao_cliente: str, situacao: en(OBJECTION_STATUS), resposta_sugerida: str, produto: str, intensidade: en(OBJECTION_INTENSITY), sdr: en(OBJECTION_SDR) })),
  concorrentes: arr(obj({ marca: str, produto: str, cenario: en(COMP_SCENARIOS), mencionado_por: en(["cliente", "vendedor"]), espontanea: bool, motivo_preferencia: str, comparacao: str, evidencia: EV })),
  financeiro: obj({ investimento_discutido: str, forma_pagamento: str, capacidade_declarada: str, roi_discutido: bool, roi_resumo: str, receita_potencial_brl: numN, receita_base: str }),
  marketing: obj({ duvidas: arr(str), linguagem_cliente: arr(str), demandas_nao_atendidas: arr(str), materiais_cientificos: arr(str), videos: arr(str), demonstracoes: arr(str), oportunidades_campanha: arr(str), problemas_campanha: arr(str) }),
  pre_pos: obj({
    antecipado: arr(str), objecoes_ja_identificadas: arr(str), objecoes_novas: arr(obj({ objecao: str, momento: en(["inicio", "meio", "fim"]) })),
    perguntas_que_cabiam: arr(obj({ pergunta: str, motivo: str })), nao_identificavel_antes: arr(str), mudanca_interesse: str, produtos_adicionais: arr(str), melhorias_qualificacao: arr(str),
  }),
});

export const RI_SELLER_SCHEMA = obj({
  competencias: arr(obj({ competencia: en(SELLER_SKILLS), avaliada: bool, nota: intN, justificativa: str, fala: str, timestamp: str })),
  fala_vendedor_pct: intN, pontos_fortes: arr(str), gargalos: arr(str), coaching: arr(obj({ tema: str, recomendacao: str, exemplo: str })),
  argumentos: arr(obj({ argumento: str, produto: str, efeito: str })),
  afirmacoes: arr(obj({ afirmacao: str, interlocutor: str, timestamp: str, classificacao: en(CLAIM_STATUS), justificativa: str, fonte: str })),
  produtos: arr(obj({ produto: str, categoria: en([...PORTFOLIO_CATEGORIES, "Outra"]), status: en(PRODUCT_STATUS), aplicacoes: arr(en(APPLICATIONS)), base_instalada: bool, justificativa: str, evidencia: str, fonte: str })),
  lacunas_conhecimento: arr(str),
  proximas_acoes: arr(obj({ acao: str, responsavel: str, quando: str, canal: en(["whatsapp", "email", "reuniao", "outro"]) })),
  materiais: arr(obj({ titulo: str, tipo: str, motivo: str })), follow_up: obj({ canal: en(["whatsapp", "email"]), mensagem: str }), proximo_passo: str,
});

type PromptCtx = { cliente: string; vendedor: string; tipo: string; contexto: string; rag: string; briefing?: string };
const COMMON = (c: PromptCtx) => `Você é analista de Revenue Intelligence da Smart Dent (odontologia digital: scanners, impressoras 3D, resinas, softwares e insumos). Responda em português do Brasil, só com o JSON pedido.

REGRAS GERAIS
- Use somente a transcrição, o CONTEXTO DO CRM e, quando houver, a BASE TÉCNICA OFICIAL. Não invente falas, números, preços, produtos nem nomes.
- Nunca escreva "lead" nem "Oraculo SmartDent": use o nome do cliente (${c.cliente || "o nome dito na reunião"}) e o do vendedor (${c.vendedor || "o nome dito na reunião"}). Falas da conta "Oraculo SmartDent" são do vendedor.
- Toda "fala" é uma citação LITERAL e curta copiada da transcrição (até 200 caracteres), com o interlocutor e o timestamp como aparecem no texto (timestamp vazio se não houver). Sem citação literal disponível, deixe a fala vazia.
- AUSÊNCIA DE EVIDÊNCIA NÃO É NOTA BAIXA: quando a reunião não traz informação para avaliar algo, marque como não conhecido/não avaliado e deixe a nota nula. Zero só quando houver evidência de desempenho ou situação ruim.
- Tipo desta reunião: ${c.tipo}. Avalie de acordo com a natureza dela (num follow-up não se espera uma apresentação completa).

CONTEXTO DO CRM
${c.contexto || "Sem vínculo com cliente ou negócio no CRM."}`;

export function buyerPrompt(c: PromptCtx): string {
  return `${COMMON(c)}

O QUE EXTRAIR (cliente e negócio)
- resumo_executivo: até 6 frases, com o que foi tratado, o que o cliente quer e como a reunião terminou.
- interesse_original: o que o cliente veio buscar (do CRM ou do início da conversa). interesse_ampliado: outros interesses que surgiram durante a reunião.
- perfil.estilo: HIPÓTESE de estilo de comunicação observada na conversa (não é diagnóstico psicológico); use "indeterminado" sem evidência. perfil.descricao: como ele se comunica e o que isso sugere para a abordagem.
- contexto_profissional, estrutura (clínica ou laboratório, equipe, cadeiras), maturidade_digital com a evidência.
- equipamentos que o cliente JÁ POSSUI (concorrente=true quando não é da Smart Dent). aplicacoes: procedimentos que realiza ou deseja realizar, com volume declarado.
- custos_declarados, dores (operacional, financeira, clínica ou técnica), motivadores de compra, barreiras, decisores e influenciadores.
- sinais_compra e sinais_risco, cada um com a fala que o sustenta.
- lead_dimensoes: UMA linha para cada dimensão — necessidade (dor declarada), aderencia (a solução serve ao que ele faz), financeiro (capacidade e abertura para investir), autoridade (quem decide), urgencia (quando pretende resolver), engajamento (perguntas, atenção, aceite de próximos passos). Em cada uma: conhecida=false e nota nula quando a reunião não trouxe informação; critérios usados; até 3 evidências; e o que ficou desconhecido. A nota (0 a 100) mede a força da dimensão, não a probabilidade de compra.
- objecoes: cada pergunta, dúvida, objeção, condição ou recusa do CLIENTE. Escolha a subcategoria mais específica da lista; "especifica" é o rótulo em 3 a 6 palavras do ponto exato; "tipo" diferencia pergunta (pede informação), duvida (incerteza), objecao (resistência), condicao (só compra se…) e recusa. situacao: "resolvida" SOMENTE se o cliente confirmou que ficou satisfeito; se o vendedor respondeu e o cliente não confirmou, use "indeterminada"; "parcial", "nao_resolvida" ou "nao_respondida" conforme o caso. Registre o argumento do vendedor, a reação do cliente e uma resposta sugerida. "produto": o produto a que a objeção se refere (vazio se for geral). "intensidade": baixa, media ou alta SOMENTE quando a fala sustenta (insistência, condição de compra, recusa); caso contrário "indeterminada". "sdr": compare com o BRIEFING PRÉ-REUNIÃO — "ja_identificada" se o briefing já trazia essa objeção, "antecipavel" se uma pergunta simples no WhatsApp a teria revelado, "nao_antecipavel" se só dava para descobrir na demonstração; sem briefing use "sem_briefing".
- concorrentes: marcas e produtos de outras empresas — cenário (equipamento_instalado, negociacao_ativa com proposta em andamento, comparacao, mencao), quem citou, se foi espontâneo do cliente, motivo de preferência e a comparação feita.
- financeiro: investimento discutido, forma de pagamento, capacidade declarada, se o retorno (ROI) foi discutido. receita_potencial_brl só quando um valor de proposta ou investimento foi DITO na reunião (informe em receita_base de onde veio); caso contrário, nulo.
- marketing: dúvidas recorrentes, expressões usadas pelo cliente (linguagem_cliente, literais), demandas não atendidas, materiais científicos, vídeos e demonstrações que ajudariam, oportunidades e problemas de campanha percebidos.
- pre_pos: compare a reunião com o BRIEFING PRÉ-REUNIÃO abaixo (o que o SDR registrou ANTES da reunião). antecipado: informações do briefing que a reunião confirmou. objecoes_ja_identificadas: objeções do briefing que reapareceram. objecoes_novas: objeções que só surgiram na reunião, com o momento (inicio, meio, fim). perguntas_que_cabiam: perguntas simples que o SDR poderia ter feito no WhatsApp e que teriam antecipado algo relevante (com o motivo). nao_identificavel_antes: o que só era possível descobrir na demonstração ou em conversa aprofundada — NÃO conte isso como falha do SDR. mudanca_interesse: se o interesse mudou em relação ao briefing (texto vazio se não mudou). produtos_adicionais: produtos discutidos além do interesse do briefing. melhorias_qualificacao: até 4 melhorias práticas para as perguntas e conteúdos da qualificação. Sem briefing, devolva todas as listas vazias e os textos vazios.

BRIEFING PRÉ-REUNIÃO (SDR)
${c.briefing || "Esta reunião não tem briefing pré-reunião."}`;
}

export function sellerPrompt(c: PromptCtx): string {
  return `${COMMON(c)}

O QUE AVALIAR (vendedor, técnica e portfólio)
- competencias: UMA linha para cada competência — conhecimento_tecnico, diagnostico_antes_preco (investigou a realidade do cliente antes de falar de preço), escuta_ativa, comunicacao, empatia, adaptacao_comportamental (ajustou a abordagem ao estilo do cliente), construcao_roi, tratamento_objecoes, exploracao_portfolio, argumentacao_competitiva, fechamento (próximo passo combinado). avaliada=false e nota nula quando a reunião não deu oportunidade de observar (ex.: nenhuma objeção surgiu; nenhum concorrente foi citado). Nota de 0 a 100 com justificativa e uma fala real do vendedor.
- fala_vendedor_pct: parcela aproximada de fala do vendedor (nulo se o texto não permite estimar). pontos_fortes, gargalos e exatamente 3 recomendações práticas de coaching (tema, recomendação, exemplo de como dizer).
- argumentos: argumentos de venda usados, o produto e o efeito observado no cliente.
- afirmacoes: cada afirmação técnica do vendedor (indicação, compatibilidade, protocolo, especificação, limitação), conferida com a BASE TÉCNICA OFICIAL: "validada" somente quando um item REVISADO da base confirma (informe a fonte); "condicional" quando vale sob condições ou só há item NÃO REVISADO; "conflitante" quando a base ou uma regra diz o contrário; "desatualizada" quando a base marca a informação como vencida; "nao_verificada" quando a base não cobre. Fala comercial não comprova nada.
- produtos: analise o portfólio Smart Dent para ESTE cliente, usando as necessidades, os procedimentos, os equipamentos que já possui, as compatibilidades e contraindicações da base e o histórico de compras e propostas do CRM. Para cada produto relevante informe o status: nao_aplicavel, elegibilidade_desconhecida, potencial_investigar, elegivel, mencionado, demonstrado, interesse_confirmado, ofertado, incluido_proposta (consta em proposta do CRM), adquirido (consta no histórico de compras), recusado, elegivel_nao_explorado (a base confirma que serve ao que o cliente faz e o vendedor não tratou). NÃO marque como oportunidade um produto apenas por não ter sido citado: sem base para afirmar que serve, use elegibilidade_desconhecida ou potencial_investigar. Informe as aplicações clínicas ligadas, base_instalada=true quando a oportunidade vem de um equipamento que o cliente já possui, a justificativa, a fala (evidencia) e a fonte da base técnica.
- lacunas_conhecimento: perguntas que a base técnica não conseguiu responder.
- proximas_acoes (com responsável pelo nome), materiais recomendados (somente os que aparecem na base técnica ou no CRM), follow_up (mensagem pronta, sem preços) e proximo_passo.

BASE TÉCNICA OFICIAL (Product RAG V3)
${c.rag || "A base técnica não retornou nada para os assuntos desta reunião: classifique as afirmações técnicas como nao_verificada."}`;
}

// ---------- Product RAG V3 ----------
export type RagEntity = { id: string; entity_type: string; canonical_name: string };
/** Entidades da RAG citadas na reunião: nome canônico ou apelido como palavra inteira dentro do nome dito (ou o contrário). */
export function matchEntities(names: string[], entities: RagEntity[], aliases: Array<{ entity_id: string; alias: string }>): Array<RagEntity & { citado: string }> {
  const out = new Map<string, RagEntity & { citado: string; len: number }>();
  const byId = new Map(entities.map((e) => [e.id, e]));
  const keys = [...entities.map((e) => ({ id: e.id, k: normName(e.canonical_name) })), ...aliases.map((a) => ({ id: a.entity_id, k: normName(a.alias) }))].filter((x) => x.k.length >= 4 && byId.has(x.id));
  for (const raw of names) {
    const n = normName(raw);
    if (n.length < 4) continue;
    for (const { id, k } of keys) {
      if (!(` ${n} `.includes(` ${k} `) || (n.length >= 6 && ` ${k} `.includes(` ${n} `)))) continue;
      const prev = out.get(id);
      if (!prev || k.length > prev.len) out.set(id, { ...byId.get(id)!, citado: raw, len: k.length });
    }
  }
  return [...out.values()].sort((a, b) => b.len - a.len).map(({ len: _l, ...e }) => e);
}

export type RagHit = { title: string; source_type: string; text: string; authority: number; query: string };
export type RagClaim = { entity: string; predicate: string; value: string; status: string; expired: boolean };
/** Tipos de fonte da RAG V3 que servem de referência técnica (transcrições antigas e respostas aprendidas ficam fora). */
export const RAG_TECH_TYPES = ["product_master", "catalog_product", "catalog_document", "resin", "resin_document", "resin_doc", "method_doc", "validated_parameter", "parameter", "faq", "article", "governance_rule", "official_regulatory", "playbook_vendas", "company_kb"];
const REVIEWED = ["verified", "reviewed"];

/** Monta o texto da base técnica para a IA e o registro do que foi consultado (auditoria). */
export function ragContext(input: { queries: string[]; products: string[]; entities: Array<RagEntity & { citado: string }>; claims: RagClaim[]; relations: Array<{ entity: string; type: string; object: string }>; rules: Array<{ entity: string | null; type: string; text: string }>; conflicts: Array<{ entity: string; status: string; note: string }>; hits: RagHit[] }, maxChars = 20_000) {
  const parts: string[] = [];
  if (input.entities.length) parts.push("PRODUTOS IDENTIFICADOS NA BASE\n" + input.entities.map((e) => `- ${e.canonical_name} (${e.entity_type}) — citado como "${e.citado}"`).join("\n"));
  const claims = [...input.claims].sort((a, b) => Number(REVIEWED.includes(b.status)) - Number(REVIEWED.includes(a.status)));
  const perEntity = new Map<string, number>(), used: RagClaim[] = [];
  for (const c of claims) { const n = perEntity.get(c.entity) ?? 0; if (n >= 12) continue; perEntity.set(c.entity, n + 1); used.push(c); }
  if (used.length) parts.push("FATOS DOS PRODUTOS\n" + used.map((c) => `- [${c.expired ? "VENCIDO" : REVIEWED.includes(c.status) ? "REVISADO" : "NÃO REVISADO"}] ${c.entity}: ${c.predicate} = ${c.value}`).join("\n"));
  if (input.relations.length) parts.push("RELAÇÕES\n" + input.relations.slice(0, 60).map((r) => `- ${r.entity} ${r.type === "requires" ? "exige" : r.type === "must_not_confuse" ? "não confundir com" : "pertence a"} ${r.object}`).join("\n"));
  const rules = [...new Map(input.rules.map((r) => [r.text.trim(), r])).values()].filter((r) => r.text.trim()).slice(0, 30);
  if (rules.length) parts.push("REGRAS DE GOVERNANÇA\n" + rules.map((r) => `- ${r.entity ? r.entity + ": " : ""}${r.text.trim()}`).join("\n"));
  if (input.conflicts.length) parts.push("CONFLITOS REGISTRADOS\n" + input.conflicts.slice(0, 15).map((c) => `- ${c.entity} (${c.status})${c.note ? ": " + c.note : ""}`).join("\n"));
  let head = parts.join("\n\n");
  const seen = new Set<string>(), fontes: Array<{ title: string; type: string; query: string }> = [];
  let chunks = "";
  for (const h of [...input.hits].sort((a, b) => b.authority - a.authority)) {
    const key = h.title + "|" + h.text.slice(0, 80);
    if (seen.has(key) || !RAG_TECH_TYPES.includes(h.source_type)) continue;
    const block = `[${h.title}] (${h.source_type})\n${h.text.slice(0, 900)}\n\n`;
    if (head.length + chunks.length + block.length > maxChars) break;
    seen.add(key); chunks += block; fontes.push({ title: h.title, type: h.source_type, query: h.query });
  }
  if (chunks) head += (head ? "\n\n" : "") + "TRECHOS DE DOCUMENTOS\n" + chunks.trim();
  const answered = new Set(fontes.map((f) => f.query));
  const found = new Set(input.entities.map((e) => normName(e.citado)));
  return {
    text: head.trim(),
    audit: {
      consultas: input.queries, entidades: input.entities.map((e) => ({ nome: e.canonical_name, tipo: e.entity_type, citado: e.citado, fatos: perEntity.get(e.canonical_name) ?? 0 })),
      fatos: used.length, fatos_revisados: used.filter((c) => REVIEWED.includes(c.status)).length, relacoes: Math.min(60, input.relations.length), regras: rules.length, conflitos: input.conflicts.length, fontes,
      consultas_sem_resultado: input.queries.filter((q) => !answered.has(q)), produtos_sem_cadastro: input.products.filter((p) => !found.has(normName(p))),
    },
  };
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

/** Resultado comercial depois da reunião: o negócio vinculado manda; sem ele, os negócios do cliente fechados depois da reunião. */
export function meetingOutcome(happenedAt: string | null, linked: { status: string | null } | null, leadDeals: Array<{ status: string | null; closed_at: string | null; created_at: string | null }>): "ganho" | "perdido" | "aberto" | "sem_vinculo" {
  const st = (s: string | null) => { const x = normName(s); return /ganh|won/.test(x) ? "ganho" : /perd|lost/.test(x) ? "perdido" : "aberto"; };
  if (linked) return st(linked.status);
  const t = happenedAt ? Date.parse(happenedAt) : NaN;
  const after = leadDeals.filter((d) => Number.isNaN(t) || st(d.status) === "aberto" || Date.parse(d.closed_at ?? d.created_at ?? "") >= t);
  if (!after.length) return "sem_vinculo";
  if (after.some((d) => st(d.status) === "ganho")) return "ganho";
  if (after.some((d) => st(d.status) === "aberto")) return "aberto";
  return "perdido";
}

/** Liberação do processamento em lote: 5 reuniões comerciais (de pelo menos 2 vendedores) e 1 não comercial aprovadas na revisão. */
export function qualityGate(rows: Array<{ engine_version: number; status: string; review_status: string; eligible: boolean | null; team_member_id: string | null }>) {
  const v2 = rows.filter((r) => r.engine_version >= RI_ENGINE_VERSION && r.status === "analisada");
  const ok = v2.filter((r) => r.review_status === "aprovada");
  const comerciais = ok.filter((r) => r.eligible === true), exclusao = ok.filter((r) => r.eligible === false);
  const vendedores = new Set(comerciais.map((r) => r.team_member_id).filter(Boolean)).size;
  const liberado = comerciais.length >= RI_QA_COMMERCIAL && exclusao.length >= RI_QA_EXCLUSION && vendedores >= 2;
  const abertas = v2.filter((r) => r.review_status === "pendente").length;
  return { liberado, comerciais_aprovadas: comerciais.length, comerciais_necessarias: RI_QA_COMMERCIAL, exclusao_aprovadas: exclusao.length, exclusao_necessarias: RI_QA_EXCLUSION, vendedores, reprovadas: v2.filter((r) => r.review_status === "reprovada").length, aguardando_revisao: abertas, pode_analisar: liberado || abertas < RI_QA_MAX_OPEN };
}
