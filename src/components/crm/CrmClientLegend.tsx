export const CRM_CLIENT_COLORS = {
  nao_cliente: { color: "bg-crm-client-none border border-muted-foreground/60", label: "Não cliente" },
  verde: { color: "bg-crm-client-recent", label: "Última compra até 3 meses" },
  amarelo: { color: "bg-crm-client-warm", label: "Última compra há mais de 3 até 9 meses" },
  vermelho: { color: "bg-crm-client-old", label: "Última compra há mais de 9 meses ou cliente sem data" },
};

/** counts: só no funil CS, quantos negócios (com os filtros da tela) têm cada cor. */
export function CrmClientLegend({ counts }: { counts?: Partial<Record<keyof typeof CRM_CLIENT_COLORS, number>> | null }) {
  return (
    <section aria-label="Legenda das cores dos leads" className="crm-legend rounded-lg border bg-card px-3 py-2.5">
      <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Cor antes do nome · última compra</p>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-muted-foreground">
        {Object.entries(CRM_CLIENT_COLORS).map(([key, { color, label }]) => (
          <li key={key} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />
            <span>{label}</span>
            {counts && (
              <span className="rounded-full border bg-muted px-1.5 text-[10.5px] font-semibold tabular-nums text-foreground">
                {(counts[key as keyof typeof CRM_CLIENT_COLORS] ?? 0).toLocaleString("pt-BR")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}