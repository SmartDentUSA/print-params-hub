type Event = { event_type?: string; entity_id?: string | null; event_timestamp: string; event_data?: Record<string, any> | null };
export type DetailedProposalRow = { date: string; sigla: string; funil: string; itens: string; valor: number; frete: string; pgto: string; vendedor: string; status: string };

/** Native proposal snapshots already present in the lead timeline, latest revision once per proposal. */
export function nativeDetailedProposals(events: Event[], formatMoney: (n: number) => string): DetailedProposalRow[] {
  const snapshots = new Map<string, Event>();
  for (const ev of events) {
    const d = ev.event_data ?? {};
    if (ev.event_type !== "crm_proposal" || d.fonte !== "crm_nativo") continue;
    const key = String(ev.entity_id ?? d.number ?? "");
    if (!key) continue;
    const old = snapshots.get(key);
    if (!old || Date.parse(ev.event_timestamp) > Date.parse(old.event_timestamp)) snapshots.set(key, ev);
  }
  return [...snapshots.values()].map((ev) => {
    const d = ev.event_data ?? {};
    const items = Array.isArray(d.items) ? d.items : [];
    const frete = Number(d.valor_frete) || 0;
    return { date: ev.event_timestamp, sigla: String(d.number ?? ev.entity_id), funil: d.funil || "—",
      itens: items.map((i: Record<string, any>) => `${i.qtd ?? i.quantity ?? 1}× ${i.nome ?? i.name ?? "Produto"}`).join(", ") || "—",
      valor: Number(d.valor) || 0, frete: frete > 0 ? formatMoney(frete) : "—",
      pgto: [d.pagamento, d.parcelas ? `${d.parcelas}×` : null].filter(Boolean).join(" · ") || "—",
      vendedor: d.vendedor || d.by || "—", status: d.status || "emitida" };
  });
}