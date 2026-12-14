export const CRM_CLIENT_COLORS = {
  nao_cliente: { color: "bg-white border border-slate-400", label: "Não cliente" },
  verde: { color: "bg-green-500", label: "Última compra até 3 meses" },
  amarelo: { color: "bg-yellow-400", label: "Última compra há mais de 3 até 9 meses" },
  vermelho: { color: "bg-red-500", label: "Última compra há mais de 9 meses ou cliente sem data" },
};

export function CrmClientLegend() {
  return (
    <section aria-label="Legenda das cores dos leads" className="rounded-lg border bg-card px-3 py-2">
      <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Cor antes do nome · última compra</p>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[11px] text-muted-foreground">
        {Object.entries(CRM_CLIENT_COLORS).map(([key, { color, label }]) => (
          <li key={key} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${color}`} />
            <span>{label}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}