// Regras puras do briefing pré-reunião (sem rede) — testadas em rules_test.ts.

import type { MeetingSupport } from "../_shared/meeting-support.ts";

export const BRIEFING_EVENT = "reuniao_briefing";
export const MEETING_CHANNELS = ["blueprint", "crm_nativo"] as const;
/** Reunião que já começou há mais de 2 h não recebe briefing. */
export const PAST_LIMIT_MS = 2 * 3600 * 1000;
/** Geração travada há mais de 10 min pode ser retomada; falha é repetida no máximo 3 vezes. */
export const STALE_MS = 10 * 60 * 1000;
export const MAX_ATTEMPTS = 3;

export interface Briefing {
  resumo_executivo: string;
  perfil: string;
  primeira_interacao: { data: string; como: string };
  origens: string[];
  indicacao_kol: string;
  estrutura_digital: { scanner: string; impressora: string; outros: string; o_que_imprime: string };
  interesse_atual: { produto: string; contexto: string; mudanca_de_interesse: string };
  historico_comercial: string[];
  compras: string[];
  conteudos_e_cursos: string[];
  reunioes_anteriores: string[];
  vendedores_anteriores: string[];
  anotacoes_relevantes: string[];
  argumentos: string[];
  objecoes: Array<{ objecao: string; resposta: string }>;
  perguntas: string[];
  roteiro: string[];
  alertas: string[];
  lacunas: string[];
  // Acrescentados pelo servidor a partir do cadastro (a IA nunca escreve links).
  // Região = cidade da pessoa (nunca da empresa) com raio de 30 km — _shared/meeting-support.ts.
  regiao?: MeetingSupport["base"];
  depoimentos?: MeetingSupport["depoimentos"];
  profissionais?: MeetingSupport["profissionais"];
  clientes?: MeetingSupport["clientes"];
  materiais?: MeetingSupport["materiais"];
}

type State = { status?: unknown; scheduled_start?: unknown; start_at?: unknown };

export function meetingStart(st: State): number {
  return new Date(String(st.scheduled_start ?? st.start_at ?? "")).getTime();
}

/** Reunião agendada (com ou sem link do Meet) que ainda vai acontecer ou acabou de começar. */
export function eligible(st: State, now = new Date()): boolean {
  if (st.status !== "created" && st.status !== "no_meet") return false;
  const start = meetingStart(st);
  return Number.isFinite(start) && start >= now.getTime() - PAST_LIMIT_MS;
}

/** Um briefing por reunião: a mesma reunião remarcada para outro dia ganha um briefing novo. */
export function briefingDedupe(row: { id: string; dedupe_hash?: string | null }, st: State): string {
  const d = new Date(meetingStart(st));
  return `meetbrief:${row.dedupe_hash ?? row.id}:${Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : "sem-data"}`;
}

/** Decide se um briefing já registrado deve ser (re)gerado. */
export function claimable(existing: { status?: unknown; attempts?: unknown; updated_at?: string | null } | null, now = new Date()): boolean {
  if (!existing) return true;
  if (existing.status === "done") return false;
  const age = now.getTime() - new Date(existing.updated_at ?? 0).getTime();
  if (existing.status === "failed") return Number(existing.attempts ?? 0) < MAX_ATTEMPTS && age > STALE_MS / 2;
  return age > STALE_MS; // "generating" abandonado
}

const list = (t: string, xs: string[] | undefined) => (xs?.length ? [t, ...xs.map((x) => `• ${x}`), ""] : []);

/** Nota do PipeRun com o briefing. Só o que o briefing traz. */
export function buildBriefingNote(b: Briefing, names: { lead: string; seller?: string | null }, when: string | null): string {
  const L: string[] = [`🧭 Briefing pré-reunião · ${names.lead}`, ""];
  if (when) L.push(`🗓️ Reunião: ${when}`, "");
  L.push("📝 Resumo", b.resumo_executivo, "", `👤 Perfil: ${b.perfil}`, `🕰️ Primeira interação: ${[b.primeira_interacao.data, b.primeira_interacao.como].filter(Boolean).join(" — ")}`);
  if (b.indicacao_kol) L.push(`🤝 Indicação: ${b.indicacao_kol}`);
  L.push("", "🖨️ Estrutura digital", `• Scanner: ${b.estrutura_digital.scanner}`, `• Impressora: ${b.estrutura_digital.impressora}`, `• O que imprime: ${b.estrutura_digital.o_que_imprime}`);
  if (b.estrutura_digital.outros) L.push(`• Outros: ${b.estrutura_digital.outros}`);
  L.push("", `🎯 Interesse atual: ${b.interesse_atual.produto}`, b.interesse_atual.contexto);
  if (b.interesse_atual.mudanca_de_interesse) L.push(`• Mudança de interesse: ${b.interesse_atual.mudanca_de_interesse}`);
  L.push("");
  L.push(...list("📌 Origem das conversões", b.origens));
  L.push(...list("💼 Histórico comercial", b.historico_comercial));
  L.push(...list("🛒 Compras", b.compras));
  L.push(...list("📚 Conteúdos e cursos", b.conteudos_e_cursos));
  L.push(...list("🎥 Reuniões anteriores", b.reunioes_anteriores));
  L.push(...list("🧑‍💼 Últimos vendedores", b.vendedores_anteriores));
  L.push(...list("✅ Argumentos", b.argumentos));
  if (b.objecoes?.length) L.push("🚧 Objeções prováveis", ...b.objecoes.map((o) => `• ${o.objecao} → ${o.resposta}`), "");
  L.push(...list("❓ Perguntas para a reunião", b.perguntas));
  L.push(...list("🗺️ Roteiro sugerido", b.roteiro));
  L.push(...list("⚠️ Alertas", b.alertas));
  if (b.depoimentos?.length) L.push("⭐ Depoimentos da região (até 30 km)", ...b.depoimentos.map((d) => `• ${d.titulo} (${d.cidade || d.uf}): ${d.url}`), "");
  if (b.profissionais?.length) L.push("📷 Profissionais cadastrados da região", ...b.profissionais.map((p) => `• ${[`${p.nome} (${p.cidade || p.uf})`, p.instagram || p.site].filter(Boolean).join(": ")}`), "");
  if (b.clientes?.length) L.push("🏙️ Clientes Smart Dent na região", ...b.clientes.map((c) => `• ${c.nome} (${c.cidade})${c.mesmo_produto ? " — mesmo produto de interesse" : ""}`), "");
  if (b.materiais?.length) L.push("📎 Materiais do produto", ...b.materiais.map((m) => `• ${m.titulo}: ${m.url}`), "");
  return L.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
