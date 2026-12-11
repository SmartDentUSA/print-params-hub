// Revenue Intelligence — homologação (regras puras): auditoria das transcrições, seleção das reuniões de validação,
// estimativa de custo, estados de comparecimento e matriz de homologação. Aqui não há IA nem banco.
// deno-lint-ignore-file no-explicit-any
import { RI_ENGINE_VERSION, RI_FRAGMENT_CHARS, normName } from "./revenue-intel.ts";

export const RI_HOMOLOG_KEY = "ri_homologation";
/** Limite de leitura usado pela rotina antiga: transcrição com exatamente este tamanho e sem o rodapé do Meet foi cortada. */
export const LEGACY_TEXT_LIMIT = 60_000;
const FOOTER = /conter erros\. as pessoas tamb[eé]m podem alterar o texto depois que ele for criado\.?\s*$/i;
const ORGANIZER = /oraculo\s*smart\s*dent/i;
const TEST_LEAD = /zapier|plug\s*&\s*play|teste de sistema|\bteste\b/i;
const tokens = (s: unknown) => normName(s).split(" ").filter((w) => w.length >= 4 && !["dra", "doutor", "doutora"].includes(w));
const shares = (a: unknown, b: unknown) => { const x = new Set(tokens(a)); return tokens(b).some((w) => x.has(w)); };

/** Quem fala na transcrição ("Nome: fala"). Títulos de seção do resumo aparecem uma ou duas vezes e ficam de fora. */
export function speakers(transcript: string): Array<{ nome: string; falas: number }> {
  const m = new Map<string, number>();
  for (const x of String(transcript ?? "").matchAll(/(?:^|\n)([A-ZÀ-Ú][^\n:]{2,40}): /g)) m.set(x[1].trim(), (m.get(x[1].trim()) ?? 0) + 1);
  return [...m.entries()].filter(([, n]) => n >= 3).map(([nome, falas]) => ({ nome, falas })).sort((a, b) => b.falas - a.falas);
}

export type AuditInput = {
  id: string; title: string; happened_at: string | null; chars: number; transcript: string; status: string; engine_version: number | null;
  seller_name: string | null; team_member_id: string | null; lead_id: string | null; lead_name: string | null; deal_id: string | null; product: string | null;
  /** Negócio apontado pela referência da transcrição (código do PipeRun), quando existe. */
  ref_deal: { id: string; lead_id: string | null; owner_name: string | null; status: string | null; pipeline: string | null } | null;
};
export type MeetingAudit = ReturnType<typeof auditMeeting>;
/**
 * Auditoria de uma transcrição antes de qualquer análise paga: integridade, corte, lead, vendedor, produto, negócio e tipo.
 * Nada é corrigido aqui; cada divergência vira uma pendência para decisão.
 */
export function auditMeeting(r: AuditInput) {
  const text = String(r.transcript ?? ""), chars = r.chars || text.length, footer = FOOTER.test(text.trim());
  const fragmento = chars < RI_FRAGMENT_CHARS;
  const truncada = !fragmento && !footer && chars >= LEGACY_TEXT_LIMIT;
  const sp = speakers(text), organizer = sp.find((s) => ORGANIZER.test(s.nome)) ?? null;
  const people = sp.filter((s) => !ORGANIZER.test(s.nome));
  const client = people.find((s) => shares(s.nome, r.lead_name)) ?? null;
  const others = people.filter((s) => s !== client);
  const presenter = others.find((s) => shares(s.nome, r.seller_name)) ?? (client ? others[0] ?? null : null);
  const teste = TEST_LEAD.test(String(r.lead_name ?? "")) || sp.some((s) => TEST_LEAD.test(s.nome)) || (!!r.lead_name && !!r.seller_name && normName(r.lead_name) === normName(r.seller_name));
  const pend: string[] = [];
  let vendedor: "confere" | "diverge" | "indeterminado" = "indeterminado";
  if (presenter) vendedor = shares(presenter.nome, r.seller_name) ? "confere" : "diverge";
  if (vendedor === "diverge") pend.push(`Quem apresenta é ${presenter!.nome}, mas a reunião está registrada para ${r.seller_name ?? "ninguém"}.`);
  if (vendedor === "indeterminado" && organizer && !fragmento) pend.push("A fala do vendedor aparece com o nome da conta organizadora; o vendedor vem só do responsável pelo negócio.");
  if (r.ref_deal?.owner_name && r.seller_name && !shares(r.ref_deal.owner_name, r.seller_name)) pend.push(`O negócio hoje pertence a ${r.ref_deal.owner_name}; a reunião está registrada para ${r.seller_name}.`);
  let lead: "identificado" | "nao_confere" | "cadastro_de_teste" | "ausente" = !r.lead_id ? "ausente" : teste ? "cadastro_de_teste" : "identificado";
  if (lead === "identificado" && !fragmento && people.length >= 2 && !client) { lead = "nao_confere"; pend.push(`Ninguém na transcrição tem o nome do cadastro (${r.lead_name ?? "sem nome"}); falam: ${people.slice(0, 3).map((s) => s.nome).join(", ")}.`); }
  let negocio: "vinculado" | "vinculavel" | "divergente" | "ausente" = "ausente";
  if (r.deal_id) negocio = "vinculado";
  else if (r.ref_deal) negocio = r.ref_deal.lead_id && r.ref_deal.lead_id === r.lead_id ? "vinculavel" : "divergente";
  if (negocio === "divergente") pend.push("O negócio da referência pertence a outro cadastro.");
  if (negocio === "ausente") pend.push("Sem negócio relacionado.");
  if (!r.product) pend.push("Cadastro sem produto de interesse.");
  if (truncada) pend.push(`Transcrição cortada em ${LEGACY_TEXT_LIMIT.toLocaleString("pt-BR")} caracteres pela leitura antiga; o final da reunião não está no sistema.`);
  if (fragmento) pend.push("Trecho curto: não é uma reunião completa.");
  const integridade = fragmento ? "fragmento" : truncada ? "truncada" : footer ? "completa" : "sem_rodape";
  const tipo = teste ? "teste_interno" : fragmento ? "indeterminado" : "comercial_provavel";
  const elegivel = integridade === "completa" && tipo === "comercial_provavel" && lead === "identificado" && (negocio === "vinculado" || negocio === "vinculavel");
  return {
    id: r.id, titulo: r.title, data: r.happened_at, caracteres: chars, integridade, truncada, rodape_do_meet: footer,
    falantes: sp.slice(0, 6), fala_pela_conta_organizadora: !!organizer, apresentador: presenter?.nome ?? null, vendedor_registrado: r.seller_name, vendedor,
    cliente: r.lead_name, lead, produto: r.product, negocio, negocio_situacao: r.ref_deal ? [r.ref_deal.status, r.ref_deal.pipeline].filter(Boolean).join(" · ") : null,
    tipo, elegivel, analise_atual: r.status === "analisada" ? ((r.engine_version ?? 1) >= RI_ENGINE_VERSION ? "motor_atual" : "motor_antigo") : "sem_analise", pendencias: pend,
    custo_estimado: fragmento ? null : estimateCost(chars),
  };
}

/**
 * Custo estimado de uma análise pelo motor atual (triagem + comprador + vendedor), em créditos.
 * Base: 26 chamadas reais de 10/12/2026 no mesmo modelo (≈ 0,0000507 crédito por token lido e 0,000196 por token escrito, ≈ 3,1 caracteres por token).
 */
export function estimateCost(chars: number) {
  const tin = Math.round(chars / 3.1) + 1500, lidos = 3 * tin + 4000, escritos = 7200;
  const creditos = lidos * 0.0000507 + escritos * 0.000196;
  return { creditos: Math.round(creditos * 10) / 10, minimo: Math.round(creditos * 0.8 * 10) / 10, maximo: Math.round(creditos * 1.3 * 10) / 10 };
}

/**
 * Seleção para a validação: até cinco reuniões comerciais completas, com pelo menos dois vendedores registrados quando houver, e uma não comercial
 * completa se existir. Cortadas, trechos e cadastros de teste nunca entram.
 */
export function selectHomolog(audits: MeetingAudit[]) {
  const ok = audits.filter((a) => a.elegivel).sort((a, b) => b.caracteres - a.caracteres);
  // A trava de qualidade conta o vendedor registrado na reunião; por isso a diversidade é medida por ele, não por quem fala.
  const who = (a: MeetingAudit) => normName(a.vendedor_registrado ?? a.apresentador ?? "");
  const pick: MeetingAudit[] = [];
  const main = ok[0] ? who(ok[0]) : "";
  const other = ok.find((a) => who(a) !== main);
  for (const a of ok) { if (pick.length >= (other ? 4 : 5)) break; if (a !== other) pick.push(a); }
  if (other) pick.push(other);
  const naoComercial = audits.find((a) => a.integridade === "completa" && a.tipo === "teste_interno") ?? null;
  const total = [...pick, ...(naoComercial ? [naoComercial] : [])].reduce((s, a) => s + (a.custo_estimado?.creditos ?? 0), 0);
  return {
    comerciais: pick.map((a) => a.id), nao_comercial: naoComercial?.id ?? null, apresentadores: [...new Set(pick.map(who))].length,
    custo_total: { creditos: Math.round(total * 10) / 10, minimo: Math.round(total * 0.8 * 10) / 10, maximo: Math.round(total * 1.3 * 10) / 10 },
    suficiente: pick.length >= 5, motivo_nao_comercial: naoComercial ? null : "Não há reunião não comercial completa: as três candidatas são trechos com menos de 3 mil caracteres.",
  };
}

// ---------- comparecimento ----------
export const ATTENDANCE_STATES = ["agendada", "realizada_com_transcricao", "realizada_com_evidencia", "cancelada", "nao_compareceu", "nao_verificada"] as const;
export type AttendanceState = (typeof ATTENDANCE_STATES)[number];
export type AttendanceInput = { status: string | null; scheduled_end: string | null; analysis_status: string | null; attendance?: { state?: string } | null; activity_done?: boolean };
/**
 * Estado de comparecimento de uma reunião. Transcrição prova que houve reunião; a falta de transcrição não prova ausência:
 * sem confirmação de alguém da equipe, a reunião vencida fica "não verificada" e nunca conta como falta.
 */
export function attendanceState(m: AttendanceInput, now: Date): AttendanceState | null {
  if (m.status === "cancelled") return "cancelada";
  if (m.status !== "created") return null; // pedido de agendamento que ainda não virou reunião
  if (m.analysis_status === "done" || m.analysis_status === "failed") return "realizada_com_transcricao";
  if (m.attendance?.state === "nao_compareceu") return "nao_compareceu";
  if (m.attendance?.state === "compareceu" || m.activity_done) return "realizada_com_evidencia";
  if (!m.scheduled_end || new Date(m.scheduled_end).getTime() > now.getTime()) return "agendada";
  return "nao_verificada";
}
/** Resumo com a cobertura das evidências. A taxa de ausência só usa reuniões com situação confirmada. */
export function attendanceSummary(items: AttendanceInput[], now: Date) {
  const por: Record<AttendanceState, number> = { agendada: 0, realizada_com_transcricao: 0, realizada_com_evidencia: 0, cancelada: 0, nao_compareceu: 0, nao_verificada: 0 };
  for (const m of items) { const s = attendanceState(m, now); if (s) por[s]++; }
  const realizadas = por.realizada_com_transcricao + por.realizada_com_evidencia, confirmadas = realizadas + por.nao_compareceu, vencidas = confirmadas + por.nao_verificada;
  const pct = (a: number, b: number) => b ? Math.round((a / b) * 100) : null;
  return { por, vencidas, confirmadas, realizadas, cobertura_pct: pct(confirmadas, vencidas), comparecimento_pct: pct(realizadas, confirmadas), ausencia_pct: pct(por.nao_compareceu, confirmadas) };
}

// ---------- matriz de homologação ----------
export const HOMOLOG_STATUS = ["homologada", "reprovada", "bloqueada"] as const;
export type Feature = { key: string; area: string; nome: string; implementada: boolean; unitario: string | null; integracao: string | null; criterio: string; dependencia: string | null; bloqueio?: string | null };
/** Cada funcionalidade com o critério objetivo de homologação operacional. Sem percentual geral: o painel mostra contagens por situação. */
export const HOMOLOG_FEATURES: Feature[] = [
  { key: "primeiro_contato", area: "SDR Adaptativo", nome: "Primeiro contato pelo agente", implementada: true, unitario: "crm-agent-reply/logic_test", integracao: "Mensagem real atendida em 5 s (10/12), envio recusado para contato com identificador oculto", criterio: "Contato de teste recebe a resposta do agente no WhatsApp.", dependencia: "Agente ligado em um número e contato de teste autorizado" },
  { key: "identificacao_produto", area: "SDR Adaptativo", nome: "Identificação do produto", implementada: true, unitario: "_shared/sdr-adaptive_test", integracao: "Conferido com o catálogo real (151 produtos), só leitura", criterio: "Produto dito pelo contato de teste aparece como interesse original na conversa.", dependencia: "Conversa de teste" },
  { key: "qualificacao_formulario", area: "SDR Adaptativo", nome: "Qualificação pelo formulário do produto", implementada: true, unitario: "_shared/sdr-adaptive_test", integracao: null, criterio: "Agente cobre as perguntas do formulário sem repetir o que já foi respondido.", dependencia: "Conversa de teste" },
  { key: "gravacao_respostas", area: "SDR Adaptativo", nome: "Gravação real das respostas no cadastro", implementada: false, unitario: null, integracao: null, criterio: "Resposta dada na conversa aparece no cadastro com data e origem.", dependencia: "Implementação da gravação com evidência", bloqueio: "Hoje as respostas só chegam ao cadastro no encaminhamento (resumo). A gravação campo a campo não existe." },
  { key: "cadastro_crm", area: "CRM", nome: "Cadastro pela Regra de Ouro", implementada: true, unitario: "crm-agent-playbooks_test", integracao: "Mesmo caminho dos simuladores de WhatsApp, em uso", criterio: "Lead e negócio criados uma única vez, sem trocar dono de negócio aberto.", dependencia: "Conversa de teste" },
  { key: "origem_sdr", area: "CRM", nome: "Origem # [SDR] - Adaptativo", implementada: true, unitario: null, integracao: null, criterio: "Negócio de teste nasce com a origem do agente.", dependencia: "Conversa de teste" },
  { key: "distribuicao", area: "CRM", nome: "Distribuição do vendedor", implementada: true, unitario: null, integracao: "Regra existente do CRM", criterio: "Vendedor atribuído pela regra do CRM, nunca escolhido pelo agente.", dependencia: "Conversa de teste" },
  { key: "briefing", area: "Reunião", nome: "Briefing pré-reunião na ficha", implementada: true, unitario: "_shared/meeting-metadata_test", integracao: null, criterio: "Ficha da reunião de teste traz o briefing registrado antes do horário.", dependencia: "Reunião de teste" },
  { key: "tres_horarios", area: "Agendamento", nome: "Três opções de horário", implementada: true, unitario: "_shared/smart-scheduling_test", integracao: "Agenda real lida em modo leitura no chat de teste", criterio: "Três horários livres do vendedor, dentro do expediente.", dependencia: "Agendamento ligado no agente" },
  { key: "escolha_horario", area: "Agendamento", nome: "Escolha do horário e reserva", implementada: true, unitario: "_shared/smart-scheduling_test", integracao: null, criterio: "Escolha reutiliza a oferta guardada; horário ocupado gera nova oferta.", dependencia: "Agendamento ligado no agente" },
  { key: "agendamento_card", area: "Agendamento", nome: "Reunião no card do negócio", implementada: true, unitario: null, integracao: "Mesma criação usada pelo botão do CRM", criterio: "Atividade de reunião aparece no negócio de teste.", dependencia: "Reunião de teste" },
  { key: "google_calendar", area: "Google", nome: "Evento na agenda", implementada: true, unitario: "_shared/meeting-metadata_test", integracao: "Agenda oficial em uso pelo CRM", criterio: "Evento com o título padrão e o vendedor como convidado.", dependencia: "Reunião de teste" },
  { key: "google_meet", area: "Google", nome: "Sala do Meet", implementada: true, unitario: null, integracao: "Em uso pelo CRM", criterio: "Link do Meet gravado na atividade e na ficha.", dependencia: "Reunião de teste" },
  { key: "piperun", area: "CRM", nome: "Registro no PipeRun", implementada: true, unitario: null, integracao: "Em uso pelo CRM", criterio: "Nota da reunião no negócio do PipeRun.", dependencia: "Reunião de teste" },
  { key: "metadados", area: "Reunião", nome: "Ficha (metadados) no banco e no Drive", implementada: true, unitario: "_shared/meeting-metadata_test", integracao: "Pasta privada conferida no ar", criterio: "Arquivo da ficha gravado na pasta privada para a reunião de teste.", dependencia: "Reunião de teste" },
  { key: "fichas_historicas", area: "Reunião", nome: "Fichas das reuniões antigas", implementada: true, unitario: "revenue-intel-cycle_test", integracao: null, criterio: "As transcrições do Meet com lead recebem ficha reconstruída, sem briefing inventado.", dependencia: null },
  { key: "comparecimento", area: "Reunião", nome: "Comparecimento com estados distintos", implementada: true, unitario: "revenue-intel-homolog_test", integracao: null, criterio: "Reunião sem transcrição aparece como não verificada, nunca como falta.", dependencia: null },
  { key: "transcricao", area: "Reunião", nome: "Transcrição vinculada", implementada: true, unitario: "blueprint-meeting-analyzer/rules_test", integracao: "15 reuniões reais transcritas", criterio: "Transcrição da reunião de teste chega inteira (com o rodapé do Meet).", dependencia: "Reunião de teste realizada" },
  { key: "importacao", area: "Revenue Intelligence", nome: "Importação automática da transcrição", implementada: true, unitario: "_shared/meeting-metadata_test", integracao: "15 transcrições importadas", criterio: "Uma linha por reunião, com a ficha.", dependencia: "Reunião de teste realizada" },
  { key: "analise", area: "Revenue Intelligence", nome: "Análise pelo motor atual", implementada: true, unitario: "revenue-intel_test", integracao: null, criterio: "Cinco reuniões comerciais de dois vendedores e uma não comercial analisadas e aprovadas por um administrador.", dependencia: "Autorização das análises pagas e revisão do administrador" },
  { key: "antes_depois", area: "Revenue Intelligence", nome: "Comparação antes × depois", implementada: true, unitario: "revenue-intel-cycle_test", integracao: null, criterio: "Reunião com briefing original mostra o que o SDR antecipou e o que só apareceu na reunião.", dependencia: "Reunião de teste com briefing" },
  { key: "mapa_objecoes", area: "Revenue Intelligence", nome: "Mapa de objeções", implementada: true, unitario: "revenue-intel-cycle_test", integracao: null, criterio: "Objeções das reuniões aprovadas aparecem no mapa, com fala e momento.", dependencia: "Análises aprovadas" },
  { key: "dashboards", area: "Revenue Intelligence", nome: "Painéis alimentados por análises reais", implementada: true, unitario: "revenue-intel-cycle_test", integracao: null, criterio: "Números dos painéis abrem as reuniões reais que os compõem; nenhum dado simulado.", dependencia: "Análises aprovadas" },
  { key: "playbook", area: "Aprendizado", nome: "Playbook adaptativo", implementada: true, unitario: "revenue-intel-cycle_test", integracao: null, criterio: "Pergunta aprovada e publicada é usada no chat de teste só quando cabe, sem virar questionário.", dependencia: "Análises com briefing original" },
  { key: "marketing", area: "Aprendizado", nome: "Marketing Intelligence com busca híbrida", implementada: true, unitario: "revenue-intel-homolog_test", integracao: "Busca no Drive conferida no ar (só leitura)", criterio: "Três cenários reais: conteúdo suficiente, parcial e inexistente, com fontes e justificativa.", dependencia: "Análises aprovadas" },
  { key: "knowledge_rag", area: "Aprendizado", nome: "Conhecimento aprovado na base central", implementada: true, unitario: "revenue-intel-homolog_test", integracao: null, criterio: "Informação aprovada com fonte entra na base central, sem duplicar, e é encontrada pela busca dos agentes.", dependencia: "Uma informação aprovada por um administrador" },
  { key: "recuperacao_agente", area: "Aprendizado", nome: "Recuperação do conhecimento pelo agente", implementada: true, unitario: null, integracao: null, criterio: "Agente de teste responde usando a informação publicada do produto.", dependencia: "Conhecimento publicado e chat de teste" },
  { key: "encaminhamento_optout", area: "SDR Adaptativo", nome: "Encaminhamento humano e pedido de parada", implementada: true, unitario: "crm-agent-reply/logic_test", integracao: null, criterio: "Palavra de parada encerra o atendimento do agente; a equipe assume.", dependencia: "Conversa de teste" },
  { key: "prova_social", area: "SDR Adaptativo", nome: "Prova social geográfica", implementada: false, unitario: null, integracao: null, criterio: "Agente cita casos da região do contato a partir de dados reais.", dependencia: "Implementação", bloqueio: "Existe só no briefing do vendedor (raio de 30 km); o agente não usa." },
  { key: "seguranca_pasta", area: "Segurança", nome: "Pasta de transcrições restrita", implementada: false, unitario: null, integracao: "Pasta conferida: aberta por link", criterio: "Pasta das transcrições sem acesso por link.", dependencia: "Autorização para mudar o compartilhamento", bloqueio: "Compartilhamento externo não é alterado sem autorização." },
  { key: "seguranca_funcoes", area: "Segurança", nome: "Funções de contexto e timeline do lead restritas", implementada: false, unitario: null, integracao: "Conferido no banco: visitante sem login consegue executar", criterio: "Visitante sem login não executa as duas funções.", dependencia: "Autorização para aplicar a restrição", bloqueio: "Aguarda aprovação do bloco de contenção de segurança." },
];
export type HomologMark = { status: (typeof HOMOLOG_STATUS)[number]; evidencia: string; por: string; em: string };
export type LiveEvidence = { n: number | null; ultima: string | null; erro: string | null; texto: string };
/** Matriz do painel: cada linha com as quatro etapas, a evidência ao vivo, o erro e a dependência. Sem percentual geral. */
export function homologMatrix(marks: Record<string, HomologMark>, live: Record<string, LiveEvidence>) {
  const linhas = HOMOLOG_FEATURES.map((f) => {
    const mark = marks[f.key] ?? null, lv = live[f.key] ?? null;
    const operacional = mark?.status === "homologada" ? "homologada" : mark?.status === "reprovada" ? "reprovada" : (f.bloqueio || mark?.status === "bloqueada") ? "bloqueada" : "pendente";
    return { ...f, bloqueio: f.bloqueio ?? null, operacional, evidencia: mark?.evidencia ?? lv?.texto ?? null, evidencia_ao_vivo: lv, ultima_execucao: lv?.ultima ?? mark?.em ?? null, erro: lv?.erro ?? null, marcada_por: mark?.por ?? null, marcada_em: mark?.em ?? null };
  });
  const count = (f: (l: (typeof linhas)[number]) => boolean) => linhas.filter(f).length;
  return {
    linhas,
    resumo: { total: linhas.length, implementadas: count((l) => l.implementada), com_teste_unitario: count((l) => !!l.unitario), com_teste_integracao: count((l) => !!l.integracao), homologadas: count((l) => l.operacional === "homologada"), reprovadas: count((l) => l.operacional === "reprovada"), bloqueadas: count((l) => l.operacional === "bloqueada"), pendentes: count((l) => l.operacional === "pendente") },
    projeto_homologado: linhas.every((l) => l.operacional === "homologada"),
  };
}

// ---------- fila de homologação (análises autorizadas uma a uma) ----------
export type HomologQueue = { ids: string[]; authorized_by: string | null; authorized_at: string | null; done: string[]; failed: Record<string, string> };
export function homologQueue(meta: any): HomologQueue {
  const q = meta?.queue && typeof meta.queue === "object" ? meta.queue : {};
  const ids = (xs: unknown) => (Array.isArray(xs) ? xs : []).map(String).filter((x) => /^[0-9a-f-]{36}$/i.test(x)).slice(0, 12);
  return { ids: ids(q.ids), authorized_by: typeof q.authorized_by === "string" ? q.authorized_by : null, authorized_at: typeof q.authorized_at === "string" ? q.authorized_at : null, done: ids(q.done), failed: q.failed && typeof q.failed === "object" ? q.failed : {} };
}
/** Próxima reunião autorizada ainda não tratada. Sem autorização registrada a fila não anda. */
export const homologNext = (q: HomologQueue): string | null => (q.authorized_by && q.authorized_at ? q.ids.find((id) => !q.done.includes(id) && !(id in q.failed)) ?? null : null);
/** Reunião marcada como registro de homologação: fica fora dos indicadores comerciais. */
export const isHomologRecord = (r: { metadata?: any }) => r.metadata?.homologacao?.ativo === true;
