// Sinais de CS nos cards do funil CS Onboarding: último treinamento e última resposta de NPS do lead.
// Fontes reais: inscrições nos treinamentos e respostas da pesquisa. Os campos cs_treinamento e
// nps_* do cadastro do lead não são usados porque ficam no valor padrão e não refletem o que aconteceu.
export const CS_PIPELINE = 83896;
export const CS_TRAINING_FILTERS = ["agendado", "finalizado", "none"] as const;

export type CsEnrollment = { lead_id: string | null; status: string | null; enrolled_at: string | null; turma_snapshot?: { start_date?: string | null } | null };
export type CsNps = { lead_id: string | null; score_recomendacao: number | null; created_at: string | null };
export type CsSignals = { treinamento_aplicavel: boolean; treinamento: { status: string; date: string | null } | null; nps: { score: number | null; date: string | null } | null };

const time = (v: string | null | undefined) => (v ? Date.parse(v) || 0 : 0);

/** Um sinal por lead: a inscrição e a resposta mais recentes. */
/**
 * `trainingScope`: leads de soluções e equipamentos. Só eles mostram a linha de treinamentos;
 * quem comprou apenas insumos não tem treinamento a agendar.
 */
export function csSignalsIndex(enrollments: CsEnrollment[], responses: CsNps[], trainingScope: Iterable<string> = []) {
  const scope = new Set(trainingScope);
  const training = new Map<string, CsEnrollment>(); const nps = new Map<string, CsNps>();
  for (const e of enrollments) {
    if (!e.lead_id || !e.status) continue;
    const cur = training.get(e.lead_id);
    if (!cur || time(e.enrolled_at) > time(cur.enrolled_at)) training.set(e.lead_id, e);
  }
  for (const r of responses) {
    if (!r.lead_id) continue;
    const cur = nps.get(r.lead_id);
    if (!cur || time(r.created_at) > time(cur.created_at)) nps.set(r.lead_id, r);
  }
  return (leadId: string | null | undefined): CsSignals => {
    const e = leadId ? training.get(leadId) : undefined; const r = leadId ? nps.get(leadId) : undefined;
    const inScope = !!leadId && scope.has(leadId);
    return {
      treinamento_aplicavel: inScope,
      treinamento: inScope && e ? { status: String(e.status), date: e.turma_snapshot?.start_date ?? e.enrolled_at ?? null } : null,
      nps: r ? { score: typeof r.score_recomendacao === "number" ? r.score_recomendacao : null, date: r.created_at ?? null } : null,
    };
  };
}
