import { Briefcase, Gauge, GraduationCap, Laptop, Megaphone, Phone, Printer, ScanLine, Stethoscope, Wrench } from "lucide-react";
import { useState } from "react";
import { formatDate, initials } from "@/lib/crm/format";
import { csNpsLabel, csTrainingLabel, declaredEquipment, ownedLines, plainValue, type CsSignals, type OwnedEquipment } from "@/lib/crm/contactHeader";
import { resolveClientDot } from "@/hooks/useLeadCardSignals";
import { CRM_CLIENT_COLORS } from "./CrmClientLegend";

type HeaderContact = {
  nome: string; email?: string | null; telefone?: string | null;
  origem_lead?: string | null; area_atuacao?: string | null; especialidade?: string | null;
  scanner_marca?: string | null; equip_scanner?: string | null; tem_scanner?: string | boolean | null;
  impressora_modelo?: string | null; equip_impressora?: string | null; tem_impressora?: string | boolean | null;
  lead_status?: string | null; omie_ultima_compra?: string | null; ltv_total?: number | null;
  lead_photo?: string | null; equipamentos?: OwnedEquipment[];
};
const EQUIPMENT: Record<string, { label: string; Icon: typeof Wrench }> = {
  scanner_intraoral: { label: "Scanner do cliente", Icon: ScanLine }, scanner_bancada: { label: "Scanner de bancada do cliente", Icon: ScanLine },
  impressora_3d: { label: "Impressora do cliente", Icon: Printer }, notebook: { label: "Notebook do cliente", Icon: Laptop },
};

/** Foto de perfil do WhatsApp quando existe; sem foto (ou se ela não carregar), as iniciais de sempre. */
function ContactAvatar({ name, photo, className }: { name: string; photo?: string | null; className: string }) {
  const [failed, setFailed] = useState(false);
  if (photo && !failed) {
    return <img src={photo} alt={`Foto de ${name}`} loading="lazy" onError={() => setFailed(true)} className={`${className} object-cover`} />;
  }
  return <div className={`${className} flex items-center justify-center text-xs font-semibold`}>{initials(name)}</div>;
}

export function CrmContactHeader({ contact, compact = false, company, dealNumber, cs }: { contact: HeaderContact; compact?: boolean; company?: string | null; dealNumber?: string | null; cs?: CsSignals }) {
  const dot = resolveClientDot(contact.omie_ultima_compra ?? null,
    contact.lead_status === "CLIENTE_ativo" || Number(contact.ltv_total) > 0 || !!contact.omie_ultima_compra);
  const clientColor = CRM_CLIENT_COLORS[dot];
  // O que o cliente tem (compra ou série registrada) vale mais que a marca que ele declarou em formulário.
  const owned = ownedLines(contact.equipamentos);
  const has = (prefix: string) => owned.some((o) => o.tipo.startsWith(prefix));
  // A declaração do formulário aparece mesmo quando há compra: é o que diz o equipamento anterior do cliente.
  const declared = (label: string, Icon: typeof Wrench, prefix: string, ...values: unknown[]) => {
    const value = declaredEquipment(...values);
    const named = !/^(Marca não informada|Declarou que não tem)$/.test(value);
    return has(prefix) && !named ? [] : [{ label, Icon, value, tone: "border-primary/20 bg-primary/5 text-primary", key: named ? label : undefined }];
  };
  const tags = [
    { label: "Origem do lead", Icon: Megaphone, value: plainValue(contact.origem_lead) || "Origem não informada", tone: "border-primary/30 bg-primary/10 text-primary" },
    { label: "Área de atuação", Icon: Briefcase, value: plainValue(contact.area_atuacao) || "Área não informada", tone: "border-border bg-muted/60 text-muted-foreground" },
    { label: "Especialidade", Icon: Stethoscope, value: plainValue(contact.especialidade) || "Especialidade não informada", tone: "border-border bg-muted/60 text-muted-foreground" },
    ...declared("Scanner declarado", ScanLine, "scanner_intraoral", contact.equip_scanner, contact.scanner_marca, contact.tem_scanner),
    ...declared("Impressora declarada", Printer, "impressora", contact.equip_impressora, contact.impressora_modelo, contact.tem_impressora),
    ...owned.map((o, i) => ({ label: EQUIPMENT[o.tipo]?.label ?? "Equipamento do cliente", Icon: EQUIPMENT[o.tipo]?.Icon ?? Wrench, value: o.text, tone: "border-primary/20 bg-primary/5 text-primary", key: `eq${i}` })),
  ] as { label: string; Icon: typeof Wrench; value: string; tone: string; key?: string }[];
  // Treinamentos só aparecem em leads de soluções e equipamentos (definido no servidor).
  if (cs?.treinamento_aplicavel) tags.push({ label: "Treinamentos", Icon: GraduationCap, value: csTrainingLabel(cs.treinamento, formatDate), tone: "" });
  if (cs) tags.push(
    { label: "NPS", Icon: Gauge, value: csNpsLabel(cs.nps, formatDate), tone: "" },
  );
  const sameCompany = !company || company.trim().toLowerCase() === contact.nome.trim().toLowerCase();
  if (compact) {
    return (
      <section aria-label="Identificação do contato" className="min-w-0 text-left">
        <div className="flex items-center gap-2.5">
          <ContactAvatar name={contact.nome} photo={contact.lead_photo} className="crm-contact-avatar h-9 w-9 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span role="img" aria-label={clientColor.label} className={`h-2 w-2 shrink-0 rounded-full ${clientColor.color}`} title={clientColor.label} />
              <p className="crm-contact-name truncate" title={contact.nome}>{contact.nome}</p>
            </div>
            {(!sameCompany || dealNumber) && (
              <p className="mt-0.5 flex gap-1.5 text-[11px] text-muted-foreground">
                {dealNumber && <span className="shrink-0 font-medium" title="Número do negócio">#{dealNumber}</span>}
                {!sameCompany && <span className="truncate" title={`Empresa: ${company}`}>{company}</span>}
              </p>
            )}
            <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-muted-foreground"><Phone className="h-3 w-3 shrink-0" aria-hidden="true" />{contact.telefone || "Telefone não informado"}</p>
          </div>
        </div>
        <p className="mt-1.5 truncate text-[11px] text-muted-foreground" title={contact.email || undefined}>{contact.email || "E-mail não informado"}</p>
        <dl className="crm-card-fields mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t pt-2.5">
          {tags.map(({ label, Icon, value, key }, i) => {
            const missing = /não informad[ao]$/i.test(value) || /^(sem treinamento|não respondido)$/i.test(value);
            return (
              <div key={key ?? label} title={`${label}: ${value}`} className={`flex min-w-0 items-center gap-1.5 ${i === 0 || key || label === "Treinamentos" ? "col-span-2" : ""}`}>
                <dt className="shrink-0 text-primary"><Icon className="h-3.5 w-3.5" aria-hidden="true" /><span className="sr-only">{label}</span></dt>
                <dd className={`min-w-0 ${key ? "break-words" : "truncate"} text-[11.5px] leading-5 ${missing ? "italic text-muted-foreground/70" : i === 0 ? "font-medium text-foreground" : "text-foreground"}`}>{/informad/i.test(value) ? "Não informado" : key && !key.startsWith("eq") ? `${key}: ${value}` : value}</dd>
              </div>
            );
          })}
        </dl>
      </section>
    );
  }
  return (
    <section aria-label="Identificação do contato" className="min-w-0 text-left">
      <div className="flex items-start gap-2.5">
        <ContactAvatar name={contact.nome} photo={contact.lead_photo} className="crm-contact-avatar h-10 w-10 shrink-0 rounded-xl bg-muted text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span role="img" aria-label={clientColor.label} className={`h-2 w-2 shrink-0 rounded-full ${clientColor.color}`} title={clientColor.label} />
            <p className="crm-contact-name break-words text-sm font-semibold leading-tight">{contact.nome}</p>
          </div>
          <p className="mt-0.5 break-all text-[11px] text-muted-foreground">{contact.email || "E-mail não informado"}</p>
          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground"><Phone className="h-3 w-3 shrink-0" aria-hidden="true" />{contact.telefone || "Telefone não informado"}</p>
        </div>
      </div>
      <dl className="crm-contact-fields mt-3 space-y-1.5 border-t border-border/60 pt-2.5">
        {tags.map(({ label, Icon, value, tone, key }) => (
          <div key={key ?? label} title={`${label}: ${value}`} className="grid grid-cols-[24px_minmax(0,1fr)] items-start gap-2">
            <dt className={`flex h-6 w-6 items-center justify-center rounded-md border ${tone}`}>
              <Icon className="h-3.5 w-3.5" aria-hidden="true" /><span className="sr-only">{label}</span>
            </dt>
            <dd className="min-w-0 break-words py-1 text-[11px] leading-4 text-foreground">{key && !key.startsWith("eq") ? `${key}: ${value}` : value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}