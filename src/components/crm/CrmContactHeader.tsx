import { Briefcase, Megaphone, Phone, Printer, ScanLine, Stethoscope } from "lucide-react";
import { initials } from "@/lib/crm/format";
import { declaredEquipment } from "@/lib/crm/contactHeader";
import { resolveClientDot } from "@/hooks/useLeadCardSignals";

type HeaderContact = {
  nome: string; email?: string | null; telefone?: string | null;
  origem_lead?: string | null; area_atuacao?: string | null; especialidade?: string | null;
  scanner_marca?: string | null; equip_scanner?: string | null; tem_scanner?: string | boolean | null;
  impressora_modelo?: string | null; equip_impressora?: string | null; tem_impressora?: string | boolean | null;
  lead_status?: string | null; omie_ultima_compra?: string | null; ltv_total?: number | null;
};

export function CrmContactHeader({ contact }: { contact: HeaderContact }) {
  const dot = resolveClientDot(contact.omie_ultima_compra ?? null,
    contact.lead_status === "CLIENTE_ativo" || Number(contact.ltv_total) > 0 || !!contact.omie_ultima_compra);
  const colors = { verde: "bg-green-500", amarelo: "bg-yellow-400", vermelho: "bg-red-500", nao_cliente: "bg-background border border-muted-foreground/50" };
  const tags = [
    { label: "Origem do lead", Icon: Megaphone, value: contact.origem_lead || "Origem não informada", tone: "border-primary/30 bg-primary/10 text-primary" },
    { label: "Área de atuação", Icon: Briefcase, value: contact.area_atuacao || "Área não informada", tone: "border-border bg-muted/60 text-muted-foreground" },
    { label: "Especialidade", Icon: Stethoscope, value: contact.especialidade || "Especialidade não informada", tone: "border-border bg-muted/60 text-muted-foreground" },
    { label: "Scanner", Icon: ScanLine, value: declaredEquipment(contact.scanner_marca, contact.equip_scanner, contact.tem_scanner), tone: "border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-300" },
    { label: "Impressora", Icon: Printer, value: declaredEquipment(contact.impressora_modelo, contact.equip_impressora, contact.tem_impressora), tone: "border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300" },
  ];
  return (
    <section aria-label="Identificação do contato" className="min-w-0 text-left">
      <div className="flex items-start gap-2.5">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-xs font-semibold text-muted-foreground">{initials(contact.nome)}</div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className={`h-2 w-2 shrink-0 rounded-full ${colors[dot]}`} title={dot === "nao_cliente" ? "Não é cliente" : "Cliente"} />
            <p className="break-words text-sm font-semibold leading-tight">{contact.nome}</p>
          </div>
          <p className="mt-0.5 break-all text-[11px] text-muted-foreground">{contact.email || "E-mail não informado"}</p>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground"><Phone className="h-3 w-3 shrink-0" aria-hidden="true" />{contact.telefone || "Telefone não informado"}</p>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1">
        {tags.map(({ label, Icon, value, tone }) => (
          <span key={label} title={`${label}: ${value}`} className={`inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] leading-3 ${tone}`}>
            <Icon className="h-3 w-3 shrink-0" aria-hidden="true" /><span className="sr-only">{label}: </span><span className="min-w-0 break-words">{value}</span>
          </span>
        ))}
      </div>
    </section>
  );
}