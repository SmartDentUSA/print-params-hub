import letterhead from "@/assets/proposal-bg.png.asset.json";
import { resolveAssetUrl } from "@/utils/assetUrl";
import { ENTITY_LABEL, paymentTermsLines, type CrmPaymentTerms, type CrmParty } from "@/lib/crm/api";
import { formatBRL, formatDay, formatDocument, formatItemDiscount } from "@/lib/crm/format";
import { partyAddress } from "@/lib/crm/proposalPdf";

type DocumentProposal = {
  number: string; created_at: string; valid_until: string | null; client_name: string | null; entity: "pf" | "pj";
  contract?: Pick<CrmParty, "document" | "contact_name" | "phone" | "address">;
  items: { name: string; sku?: string | null; quantity: number; list_price: number; unit_price: number; total: number }[];
  totals: { list_total?: number; discount?: number; payment_discount?: number; subtotal?: number; freight?: number; total?: number };
  payment_terms: CrmPaymentTerms | null; payment_method: string | null; installments: number | null; freight_type: string | null;
  notes: string | null; intro_text: string | null; terms_text: string | null;
  seller: { name: string | null; phone: string | null };
};

/** Online document follows the PDF, using only fields already allowed in the public response. */
export function ProposalDocument({ proposal: p }: { proposal: DocumentProposal }) {
  const terms = paymentTermsLines(p);
  const fields = [
    [p.entity === "pj" ? "RAZÃO SOCIAL" : "CLIENTE", p.client_name ?? "—"], ["PROPOSTA Nº", p.number],
    [p.entity === "pj" ? "CNPJ" : "CPF", p.contract?.document ? formatDocument(p.contract.document) : "—"], ["DATA", formatDay(p.created_at.slice(0, 10))],
    ["CONTATO", p.contract?.contact_name ?? (p.entity === "pf" ? p.client_name : null) ?? "—"], ["TELEFONE", p.contract?.phone ?? "—"],
    ["VENDEDOR", p.seller.name ?? "—"], ["VALIDADE", formatDay(p.valid_until)],
  ];
  const totals: [string, number, boolean?][] = [];
  if ((p.totals.discount ?? 0) > 0) totals.push(["Preço de tabela", p.totals.list_total ?? 0], ["Desconto", -(p.totals.discount ?? 0)]);
  if ((p.totals.payment_discount ?? 0) > 0) totals.push(["Desconto da forma de pagamento", -(p.totals.payment_discount ?? 0)]);
  totals.push(["Itens", p.totals.subtotal ?? 0]);
  if ((p.totals.freight ?? 0) > 0 || p.freight_type) totals.push([`Frete${p.freight_type ? ` (${p.freight_type})` : ""}`, p.totals.freight ?? 0]);
  totals.push(["Total", p.totals.total ?? 0, true]);
  return (
    <article className="proposal-paper" aria-label={`Documento da proposta ${p.number}`}>
      <header className="proposal-letterhead"><img src={resolveAssetUrl(letterhead.url)} alt="Smart Dent — Brasil e Estados Unidos · Certificações internacionais" /></header>
      <div className="proposal-paper-content">
        <div className="mb-3"><span className="inline-flex rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">{ENTITY_LABEL[p.entity]}</span></div>
        <dl className="proposal-document-fields">{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <dl className="proposal-document-fields mt-2 !grid-cols-1"><div><dt>ENDEREÇO</dt><dd>{partyAddress(p.contract?.address) || "—"}</dd></div></dl>
        {p.intro_text && <p className="mt-5 whitespace-pre-line leading-relaxed">{p.intro_text}</p>}
        <div className="proposal-table-scroll" tabIndex={0} role="region" aria-label="Itens da proposta">
          <table className="proposal-document-table">
            <thead><tr>{["Produto", "SKU", "Qtd", "Preço de tabela", "% Desconto", "Preço unitário", "Total"].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
            <tbody>{p.items.map((i, index) => <tr key={index}><td>{i.name}</td><td>{i.sku ?? ""}</td><td>{i.quantity}</td><td>{i.list_price > i.unit_price ? formatBRL(i.list_price) : "—"}</td><td>{formatItemDiscount(i.list_price, i.unit_price)}</td><td>{formatBRL(i.unit_price)}</td><td>{formatBRL(i.total)}</td></tr>)}</tbody>
          </table>
        </div>
        <dl className="proposal-document-totals">{totals.map(([label, value, strong]) => <div key={label} className={strong ? "font-bold" : undefined}><dt>{label}</dt><dd>{value < 0 ? `- ${formatBRL(-value)}` : formatBRL(value)}</dd></div>)}</dl>
        <div className="proposal-document-terms">
          {terms.ps && <section><h2>Condições de pagamento</h2><p>{terms.ps}</p></section>}
          {terms.mrr && <section><h2>Pagamento da mensalidade (MRR)</h2><p>{terms.mrr}</p></section>}
          {terms.carrier && <section><h2>Transportadora</h2><p>{terms.carrier}</p></section>}
          {p.notes && <section><h2>Observações</h2><p>{p.notes}</p></section>}
          {p.terms_text && <section><h2>Condições gerais</h2><p>{p.terms_text}</p></section>}
        </div>
      </div>
    </article>
  );
}