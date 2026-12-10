/** Accepted/cancelled documents are immutable; other versions can be revised. */
export const canEditProposal = (status: unknown) => ["emitida", "enviada", "visualizada", "alteracao_solicitada", "recusada"].includes(String(status));

/** Keep the customer's shared address when revising a document. */
export const proposalRevisionToken = (previous: string | null | undefined, fresh: () => string) => previous || fresh();

export function proposalEditReset() {
  return { status: "emitida", file_id: null, sent_at: null, first_opened_at: null, last_opened_at: null, open_count: 0,
    responded_at: null, response_note: null, accepted_name: null, accepted_ip: null, accepted_user_agent: null, accepted_text_hash: null };
}

/** Restore saved amounts, never replace them with today's catalog prices. */
export function proposalEditLines(items: Array<{ name: string; sku: string | null; group: string | null; quantity: number; unit_price: number; list_price: number }>, source: string | null) {
  return items.map((i, index) => {
    const [product, ...variation] = i.name.split(" — ");
    const table = Math.max(i.list_price, i.unit_price);
    return { ...i, key: `saved:${index}`, source, product, variation: variation.join(" — ") || null,
      table_price: table, discount_pct: table > 0 ? Number(((1 - i.unit_price / table) * 100).toFixed(10)) : 0 };
  });
}