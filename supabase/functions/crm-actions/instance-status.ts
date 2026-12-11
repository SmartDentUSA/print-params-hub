import type { InstanceRow } from "../_shared/crm-agents.ts";

/** Read-only probes: failed checks retain the stored status, never change provider/configuration. */
export async function refreshInstanceStatus(
  rows: InstanceRow[],
  probe: (row: InstanceRow, provider: "evolution" | "evolution_go") => Promise<unknown>,
): Promise<InstanceRow[]> {
  return Promise.all(rows.map(async (row) => {
    if (!row.ativo || !row.evolution_enabled || !row.evolution_instance_name ||
      (row.messaging_provider !== "evolution" && row.messaging_provider !== "evolution_go")) return row;
    try {
      const state = await probe(row, row.messaging_provider);
      const status = state === "open" || state === "connected" ? "connected"
        : state === "close" || state === "disconnected" ? "disconnected"
        : state === "connecting" ? "connecting" : null;
      if (!status) return row;
      return row.messaging_provider === "evolution_go"
        ? { ...row, evo_go_status: status } : { ...row, evolution_status: status };
    } catch { return row; }
  }));
}