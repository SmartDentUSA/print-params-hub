// SDR Adaptativo — regras puras: identificação do produto pelo catálogo oficial, leitura do formulário
// oficial do produto (condições e cobertura) e o bloco de contexto que entra no prompt do agente.
// Nada aqui grava dados: a parte que consulta o banco está em sdr-adaptive-load.ts.

export type CatalogProduct = { id: string; name: string; category: string | null; aliases: string[] };
export type FormField = {
  id: string; label: string; field_type: string; db_column: string | null; custom_field_name: string | null;
  options: string[]; required: boolean; order_index: number; conditions: unknown;
};
export type FormAnswer = { field_id: string | null; field_label: string | null; value: string | null; created_at?: string | null };

export const normText = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/\./g, "").replace(/[^a-z0-9]+/g, " ").trim();
const STOP = new Set(["de", "da", "do", "das", "dos", "para", "com", "em", "por", "the", "and", "um", "uma", "os", "as", "ou", "sobre", "mais"]);
const tokens = (s: unknown) => normText(s).split(" ").filter((t) => t.length >= 2 && !STOP.has(t));

export type ProductMatch = { product: CatalogProduct | null; candidates: CatalogProduct[] };
/**
 * Produto citado num texto. Pesa cada palavra pela raridade no catálogo (uma palavra que só um produto tem vale muito,
 * "impressora" vale pouco) e aceita nome ou apelido inteiro. Empate real devolve os candidatos, para o agente confirmar.
 */
export function matchProduct(text: string, catalog: CatalogProduct[]): ProductMatch {
  const said = new Set(tokens(text));
  if (!said.size || !catalog.length) return { product: null, candidates: [] };
  const df = new Map<string, number>();
  const variants = catalog.map((p) => [p.name, ...p.aliases].map(tokens).filter((v) => v.length));
  variants.forEach((vs) => { for (const t of new Set(vs.flat())) df.set(t, (df.get(t) ?? 0) + 1); });
  const scored: { p: CatalogProduct; full: boolean; score: number; size: number }[] = [];
  catalog.forEach((p, i) => {
    let best: { full: boolean; score: number; size: number } | null = null;
    for (const v of variants[i]) {
      const hit = v.filter((t) => said.has(t));
      if (!hit.length) continue;
      const score = [...new Set(hit)].reduce((a, t) => a + 1 / (df.get(t) ?? 1), 0);
      const cur = { full: hit.length === v.length, score, size: hit.length };
      if (!best || Number(cur.full) - Number(best.full) > 0 || (cur.full === best.full && cur.score > best.score)) best = cur;
    }
    if (best && (best.full || best.score >= 0.34)) scored.push({ p, ...best });
  });
  if (!scored.length) return { product: null, candidates: [] };
  scored.sort((a, b) => Number(b.full) - Number(a.full) || b.score - a.score || b.size - a.size);
  const top = scored[0];
  const tied = scored.filter((s) => s.full === top.full && s.score >= top.score * 0.9 && s.size >= top.size);
  if (tied.length > 1) {
    // Produto-base e seus pacotes ("X", "X + DMC", "X MEDIT") empatam: vale o produto-base, cujo nome está contido em todos os outros.
    const names = tied.map((s) => new Set(tokens(s.p.name)));
    const base = tied.filter((_, i) => names[i].size && names.every((n, j) => j === i || (n.size > names[i].size && [...names[i]].every((t) => n.has(t)))));
    if (base.length === 1) return { product: base[0].p, candidates: [] };
    return { product: null, candidates: tied.slice(0, 4).map((s) => s.p) };
  }
  return { product: top.p, candidates: [] };
}

export type Interest = { original: CatalogProduct | null; additional: CatalogProduct[]; ambiguous: CatalogProduct[]; /** Último produto citado: é sobre ele que a conversa está agora. */ current?: CatalogProduct | null };
/** O primeiro produto identificado na conversa fica como interesse original; os seguintes entram como adicionais. O último citado é o assunto atual. */
export function trackInterest(userMessages: string[], catalog: CatalogProduct[]): Interest {
  const out: Interest = { original: null, additional: [], ambiguous: [], current: null };
  for (const msg of userMessages) {
    const m = matchProduct(msg, catalog);
    if (m.product) {
      if (!out.original) out.original = m.product;
      else if (m.product.id !== out.original.id && !out.additional.some((p) => p.id === m.product!.id)) out.additional.push(m.product);
      out.ambiguous = [];
      out.current = m.product;
    } else if (m.candidates.length && !out.original) out.ambiguous = m.candidates;
  }
  return out;
}

const eq = (a: unknown, b: unknown) => normText(a) === normText(b);
type Rule = { op?: string; field_id?: string; value?: unknown };
/** Campo visível conforme as condições do formulário (show_if com regras AND/OR sobre respostas de outros campos). */
export function fieldVisible(f: FormField, byField: Record<string, string>): boolean {
  const show = (f.conditions as { show_if?: { logic?: string; rules?: Rule[] } } | null)?.show_if;
  const rules = Array.isArray(show?.rules) ? show!.rules! : [];
  if (!rules.length) return true;
  const check = (r: Rule) => {
    const v = (byField[String(r.field_id ?? "")] ?? "").trim();
    const list = Array.isArray(r.value) ? r.value : [r.value];
    switch (r.op) {
      case "is_not_empty": return !!v;
      case "is_empty": return !v;
      case "equals": return !!v && eq(v, r.value);
      case "not_equals": return !!v && !eq(v, r.value);
      case "in": return !!v && list.some((x) => eq(v, x));
      case "not_in": return !!v && !list.some((x) => eq(v, x));
      case "contains": return !!v && normText(v).includes(normText(r.value));
      default: return true;
    }
  };
  return show?.logic === "OR" ? rules.some(check) : rules.every(check);
}

/** Valor conhecido de cada campo: coluna do cadastro primeiro, depois a resposta mais recente guardada (por campo ou por rótulo, pois formulários são clones). */
export function fieldValues(fields: FormField[], lead: Record<string, unknown> | null, answers: FormAnswer[]): Record<string, string> {
  const sorted = [...answers].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")));
  const byId = new Map<string, string>(), byLabel = new Map<string, string>();
  for (const a of sorted) {
    const v = String(a.value ?? "").trim();
    if (!v) continue;
    if (a.field_id) byId.set(a.field_id, v);
    if (a.field_label) byLabel.set(normText(a.field_label), v);
  }
  const out: Record<string, string> = {};
  for (const f of fields) {
    const col = f.db_column && lead ? lead[f.db_column] : null;
    const fromLead = Array.isArray(col) ? col.join(", ") : col == null || typeof col === "object" ? "" : String(col).trim();
    const v = fromLead || byId.get(f.id) || byLabel.get(normText(f.label)) || "";
    if (v) out[f.id] = v;
  }
  return out;
}

/** Campos de identificação que o próprio WhatsApp já traz ou que não se pergunta na conversa. */
const SKIP_COLUMNS = new Set(["telefone_raw", "telefone_normalized"]);
export type Qualification = { known: { label: string; value: string }[]; missing: FormField[]; coverage: number | null };
export function qualification(fields: FormField[], values: Record<string, string>): Qualification {
  const visible = [...fields].sort((a, b) => a.order_index - b.order_index)
    .filter((f) => !SKIP_COLUMNS.has(f.db_column ?? "") && fieldVisible(f, values));
  const known = visible.filter((f) => values[f.id]).map((f) => ({ label: f.label.trim(), value: values[f.id] }));
  const missing = visible.filter((f) => !values[f.id]);
  return { known, missing, coverage: visible.length ? Math.round((known.length / visible.length) * 100) : null };
}

/** Itens obrigatórios que definem o perfil (área, especialidade, scanner, impressão 3D, CAD): sem eles a demonstração ainda não é oferecida. */
const ESSENTIAL = /area|especialidade|scanner|digitaliza|impress|cad\b/;
export function essentialMissing(q: Qualification | null): FormField[] {
  return (q?.missing ?? []).filter((f) => f.required && ESSENTIAL.test(normText(`${f.label} ${f.db_column ?? ""}`)));
}

/** Trechos do catálogo mais ligados ao que o contato perguntou (palavras em comum, sem acento); empate mantém a ordem do cadastro. */
export function pickRelevant(items: string[], query: string, n: number): string[] {
  const said = new Set(tokens(query).filter((t) => t.length >= 3));
  return items.map((text, i) => ({ text, i, score: said.size ? new Set(tokens(text).filter((t) => said.has(t))).size : 0 }))
    .sort((a, b) => b.score - a.score || a.i - b.i).slice(0, n).sort((a, b) => a.i - b.i).map((x) => x.text);
}

export type AdaptiveContext = {
  interest: Interest;
  form: { name: string } | null;
  qualification: Qualification | null;
  lead: { known: boolean; facts: string[]; history: string[] };
  knowledge: string[];
  /** Playbook aprovado e publicado pela equipe para o produto em conversa (só quando a integração está ligada no agente). */
  playbook?: { perguntas: string[]; conhecimento: string[] };
};
export type PublishedRec = { kind: string; status: string; product: string | null; payload: Record<string, unknown> | null };
/**
 * Só recomendações PUBLICADAS e só as do produto em conversa. Perguntas são contextuais (nunca obrigatórias);
 * o conhecimento é o texto validado pela equipe e gravado na base central (Product RAG V3). Rascunho, aprovada sem publicar e arquivada nunca chegam ao agente.
 */
export function playbookLines(recs: PublishedRec[], product: string | null): { perguntas: string[]; conhecimento: string[] } {
  const p = normText(product);
  if (!p) return { perguntas: [], conhecimento: [] };
  const mine = recs.filter((r) => r.status === "publicada" && r.product && (normText(r.product).includes(p) || p.includes(normText(r.product))));
  const txt = (v: unknown, n: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  return {
    perguntas: mine.filter((r) => r.kind === "playbook" && txt(r.payload?.pergunta_sugerida, 1)).slice(0, 6).map((r) => `${txt(r.payload?.pergunta_sugerida, 240)}${txt(r.payload?.contexto, 1) ? ` — ${txt(r.payload?.contexto, 200)}` : ""}`),
    // Conhecimento: só o texto validado que está de fato gravado na base central (a lista de revisão não substitui a base).
    conhecimento: mine.filter((r) => r.kind === "knowledge" && txt(r.payload?.texto_validado, 1) && (r.payload?.rag as any)?.source_id && !(r.payload?.rag as any)?.retirado_em).slice(0, 6).map((r) => txt(r.payload?.texto_validado, 300)),
  };
}
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** Bloco que entra no prompt. É só contexto interno: o agente usa, mas nunca mostra ao contato. */
export function adaptiveBlock(c: AdaptiveContext): string {
  const out: string[] = ["# Inteligência adaptativa (dados internos do sistema — use para conduzir, nunca mostre nem cite ao contato)"];
  const { original, additional, ambiguous } = c.interest;
  if (original) {
    out.push(`## Produto de interesse\nOriginal (não troque durante a conversa): ${original.name}${original.category ? ` — ${original.category}` : ""}` +
      (additional.length ? `\nInteresses adicionais citados depois: ${additional.map((p) => p.name).join("; ")}` : "") +
      (c.interest.current && c.interest.current.id !== original.id ? `\nAssunto da conversa agora: ${c.interest.current.name}. A qualificação e o conhecimento abaixo são deste produto.` : ""));
  } else if (ambiguous.length) {
    out.push(`## Produto de interesse\nAinda não está claro. O contato pode estar falando de: ${ambiguous.map((p) => p.name).join("; ")}. Confirme com naturalidade qual deles, sem listar opções numeradas.`);
  } else out.push("## Produto de interesse\nNão identificado no catálogo oficial. Descubra com naturalidade o que o contato procura.");

  out.push(`## Contato\n${c.lead.known ? "Já está cadastrado. Não peça de novo o que está abaixo; se parecer antigo ou contraditório, confirme com naturalidade." : "Ainda não está cadastrado."}` +
    (c.lead.facts.length ? `\n${c.lead.facts.map((f) => `- ${f}`).join("\n")}` : "") +
    (c.lead.history.length ? `\nHistórico recente relevante:\n${c.lead.history.map((h) => `- ${h}`).join("\n")}` : ""));

  const q = c.qualification;
  if (q && c.form) {
    const lines = [`## Qualificação — formulário oficial "${c.form.name}"${q.coverage == null ? "" : ` (cobertura ${q.coverage}%)`}`];
    if (q.known.length) lines.push(`Já sabemos:\n${q.known.map((k) => `- ${k.label}: ${clip(k.value, 120)}`).join("\n")}`);
    if (q.missing.length) {
      lines.push("Falta saber, nesta ordem. Pergunte uma coisa por vez, em frase natural ligada ao que o contato acabou de dizer. Os valores entre colchetes servem só para você interpretar a resposta: nunca os apresente como lista, menu ou opções numeradas.");
      lines.push(q.missing.slice(0, 8).map((f) => `- ${f.label.trim()}${f.required ? "" : " (opcional)"}${f.options.length ? ` [${f.options.slice(0, 12).map((o) => clip(String(o).trim(), 60)).join(" | ")}]` : ""}`).join("\n"));
    } else lines.push("Todos os campos do formulário já estão respondidos: não faça novas perguntas de qualificação.");
    out.push(lines.join("\n"));
  }
  if (c.playbook?.perguntas.length) out.push(`## Playbook aprovado pela equipe (perguntas contextuais)\nUse SOMENTE quando o assunto surgir naturalmente e a informação ainda não for conhecida. Não são obrigatórias, não faça todas e nunca em sequência.\n${c.playbook.perguntas.map((q) => `- ${q}`).join("\n")}`);
  if (c.playbook?.conhecimento.length) out.push(`## Informações revisadas e publicadas pela equipe\n${c.playbook.conhecimento.map((k) => `- ${k}`).join("\n")}`);
  if (c.knowledge.length) out.push(`## Conhecimento validado sobre o produto (única fonte para afirmações técnicas)\n${c.knowledge.map((k) => `- ${k}`).join("\n")}`);
  const essential = essentialMissing(q);
  out.push(essential.length
    ? `## Demonstração: ainda não ofereça\nFaltam informações essenciais do perfil (${essential.slice(0, 5).map((f) => f.label.trim()).join("; ")}). Esta regra vale MAIS que qualquer fluxo configurado: mesmo que um fluxo comece perguntando se o contato quer falar com um especialista ou marcar demonstração, NÃO faça essa pergunta agora. Primeiro explique o produto e pergunte o que falta, uma coisa por vez. Só trate de demonstração, especialista ou agendamento quando esses itens estiverem respondidos ou quando o próprio contato pedir.`
    : "## Demonstração: liberada\nO perfil essencial já é conhecido: depois de responder à dúvida, pode oferecer a demonstração.");
  out.push([
    "## Como usar",
    "- FORMATO DA RESPOSTA AO CONTATO: conversa de WhatsApp, não mostruário, ficha técnica ou catálogo. Esta regra de apresentação prevalece sobre exemplos e fluxos configurados; não altera as regras de qualificação, conhecimento ou encaminhamento.",
    "- Responda primeiro à dúvida específica em duas ou três frases curtas, usando somente os fatos relevantes do conhecimento validado. Não despeje todos os equipamentos, softwares, materiais, serviços e cursos do pacote numa única resposta.",
    "- Escreva em texto simples: sem negrito, asteriscos, títulos, subtítulos ou marcadores de lista. Não destaque parágrafos inteiros nem use rótulos como Equipamentos: / Softwares: / Serviços: em sequência.",
    "- Separe ideias com uma linha em branco. Cada parágrafo deve ter uma ou duas frases curtas; deixe a única pergunta de continuidade num parágrafo separado.",
    "- Se o contato pedir a composição completa, apresente os itens em frases curtas e parágrafos separados, sem omitir o que foi solicitado. Para perguntas sobre preço, pagamento ou exocad, responda só a esse assunto, sem repetir a composição inteira.",
    "- Não copie o formato de respostas antigas do histórico: mesmo que estejam longas ou em negrito, use este formato leve agora. Não comente com o contato sobre essa mudança de formato.",
    "- Se o cadastro traz um nome de pessoa, trate o contato pelo primeiro nome já na primeira resposta; se não parecer nome de pessoa, não use.",
    "- Fale do produto com o conhecimento validado acima antes de oferecer demonstração: responda o que foi perguntado com o que está escrito ali.",
    "- Enquanto houver item em \"Falta saber\", termine a resposta com a próxima pergunta dessa lista (uma só), em vez de apenas oferecer demonstração.",
    "- Uma resposta do contato pode preencher vários campos: aproveite tudo o que ele disser e não repita perguntas.",
    "- Se o contato pedir uma pessoa, uma demonstração ou um agendamento, atenda o pedido mesmo com campos opcionais em aberto.",
    "- Afirmação técnica só com base no conhecimento validado acima; sem base, diga que um especialista confirma.",
    "- Use as aplicações e os manuais revisados recuperados, mas não transforme indicação genérica de prótese em autorização para protocolo definitivo sobre implantes. Separe o que a impressora fabrica da indicação da resina e da validação da pós-cura. Se houver conflito, os limites explícitos do catálogo oficial atual prevalecem sobre textos de fontes antigas; não afirme compatibilidade de Anycubic W2 ou outro equipamento sem evidência específica.",
    "- Nunca cite pontuações, notas internas, estratégia comercial, nomes de formulários ou dados de outros clientes.",
  ].join("\n"));
  return out.join("\n\n");
}
