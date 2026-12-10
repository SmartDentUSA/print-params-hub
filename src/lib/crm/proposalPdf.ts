import type { CrmProposal, CrmSeller } from "./api";
import { ENTITY_LABEL, paymentTermsLines } from "./api";
import { formatBRL, formatDate, formatDay, formatDocument, formatItemDiscount } from "./format";

export const proposalFileName = (p: Pick<CrmProposal, "number">) => `Proposta-${p.number}.pdf`;

export function partyAddress(a: CrmProposal["party"]["address"] | null | undefined): string {
  if (!a) return "";
  const line1 = [a.street, a.number].filter(Boolean).join(", ");
  const city = [a.city, a.state].filter(Boolean).join(" / ");
  return [line1, a.complement, a.district, city, a.postal_code ? `CEP ${a.postal_code}` : null].filter(Boolean).join(" · ");
}

/** PDF da proposta em papel timbrado (mesmo fundo das propostas de distribuidores). Bibliotecas carregadas só ao gerar. */
export async function buildProposalPdf(p: CrmProposal, seller?: CrmSeller | null): Promise<Blob> {
  const [{ default: jsPDF }, { default: autoTable }, { loadProposalBg }] = await Promise.all([
    import("jspdf"), import("jspdf-autotable"), import("@/components/smartops/distributors/DealerProposalExport"),
  ]);
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const bg = await loadProposalBg();
  const left = 32, right = 32, contentW = pageW - left - right;
  const bottomLimit = pageH - 80;
  const painted = new Set<number>();

  const letterhead = () => {
    doc.setFillColor(54, 62, 86);
    doc.rect(0, 0, pageW, 96, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(255, 255, 255);
    doc.text("SMART DENT | FLUXO DIGITAL", left, 46);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10);
    doc.text("Proposta comercial", left, 70);
    doc.setDrawColor(200); doc.line(left, pageH - 52, pageW - right, pageH - 52);
    doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text("smartdent.com.br", left, pageH - 38);
    doc.setTextColor(0, 0, 0);
  };

  const fields: Array<[string, string]> = [
    [p.contract_entity === "pj" ? "RAZÃO SOCIAL" : "CLIENTE", p.party.name ?? "—"],
    ["PROPOSTA Nº", p.number],
    [p.contract_entity === "pj" ? "CNPJ" : "CPF", p.party.document ? formatDocument(p.party.document) : "—"],
    ["DATA", formatDate(p.created_at)],
    ["CONTATO", p.party.contact_name ?? "—"],
    ["VALIDADE", formatDay(p.valid_until)],
    ["E-MAIL", p.party.email ?? "—"],
    ["TELEFONE", p.party.phone ?? "—"],
    ["ENDEREÇO", partyAddress(p.party.address) || "—"],
    ["VENDEDOR", [seller?.name ?? p.created_by_name, seller?.phone].filter(Boolean).join(" · ") || "—"],
  ];
  const rows = Math.ceil(fields.length / 2);
  const boxY = 118, boxH = 18 + rows * 19;

  const chrome = () => {
    const pageNo = (doc as any).internal.getCurrentPageInfo?.().pageNumber ?? 1;
    if (painted.has(pageNo)) return;
    painted.add(pageNo);
    if (bg) { try { doc.addImage(bg, "PNG", 0, 0, pageW, pageH, undefined, "FAST"); } catch { letterhead(); } } else letterhead();
    if (pageNo > 1) {
      doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(54, 62, 86);
      doc.text(`PROPOSTA ${p.number}`, left, 122);
      doc.setDrawColor(220); doc.line(left, 130, pageW - right, 130);
      doc.setTextColor(0, 0, 0);
      return;
    }
    doc.setDrawColor(200); doc.setFillColor(255, 255, 255);
    doc.roundedRect(left, boxY, contentW, boxH, 4, 4, "FD");
    fields.forEach(([label, value], i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const lx = left + 8 + col * (contentW / 2), vx = lx + 74, y = boxY + 18 + row * 19;
      doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(110, 110, 110);
      doc.text(label, lx, y);
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(20, 20, 20);
      doc.text(doc.splitTextToSize(String(value), contentW / 2 - 86)[0] ?? "—", vx, y);
    });
    doc.setTextColor(0, 0, 0);
  };

  chrome();
  const body: any[] = [];
  let lastGroup: string | null = null;
  for (const it of p.items) {
    if (it.group && it.group !== lastGroup) {
      body.push([{ content: it.group, colSpan: 7, styles: { fillColor: [235, 237, 242], fontStyle: "bold", textColor: [54, 62, 86] } }]);
    }
    lastGroup = it.group ?? null;
    body.push([it.name, it.sku ?? "", String(it.quantity), it.list_price > it.unit_price ? formatBRL(it.list_price) : "—", formatItemDiscount(it.list_price, it.unit_price), formatBRL(it.unit_price), formatBRL(it.total)]);
  }
  // Texto de apresentação (vem do template): entre os dados do cliente e a tabela de itens.
  let tableY = boxY + boxH + 14;
  if (p.intro_text) {
    const introLines = (doc.splitTextToSize(p.intro_text, contentW) as string[]).slice(0, 18);
    doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(35, 35, 35);
    doc.text(introLines, left, tableY + 8);
    tableY += introLines.length * 12 + 14;
  }
  autoTable(doc, {
    startY: tableY,
    margin: { top: 142, bottom: pageH - bottomLimit, left, right },
    head: [["Produto", "SKU", "Qtd", "Preço de tabela", "% Desconto", "Preço unitário", "Total"]],
    body,
    styles: { fontSize: 8.5, cellPadding: 5, overflow: "linebreak", lineColor: [220, 220, 220], lineWidth: 0.3, valign: "middle", textColor: [35, 35, 35] },
    headStyles: { fillColor: [54, 62, 86], textColor: 255, fontSize: 8, fontStyle: "bold" },
    columnStyles: { 1: { cellWidth: 44 }, 2: { cellWidth: 28, halign: "center" }, 3: { cellWidth: 72, halign: "right" }, 4: { cellWidth: 48, halign: "right" }, 5: { cellWidth: 72, halign: "right" }, 6: { cellWidth: 72, halign: "right" } },
    theme: "grid",
    willDrawPage: chrome,
  });

  let y = ((doc as any).lastAutoTable?.finalY ?? 300) + 16;
  const ensure = (h: number) => { if (y + h > bottomLimit) { doc.addPage(); chrome(); y = 150; } };
  const totalLine = (label: string, value: string, bold = false) => {
    ensure(16);
    doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(bold ? 11 : 9.5);
    doc.text(label, pageW - right - 190, y);
    doc.text(value, pageW - right, y, { align: "right" });
    y += bold ? 20 : 15;
  };
  if (p.totals.discount > 0) {
    totalLine("Preço de tabela", formatBRL(p.totals.list_total));
    totalLine("Desconto", `- ${formatBRL(p.totals.discount)}`);
  }
  totalLine("Itens", formatBRL(p.totals.subtotal));
  if (p.totals.freight > 0 || p.freight_type) totalLine(`Frete${p.freight_type ? ` (${p.freight_type})` : ""}`, formatBRL(p.totals.freight));
  totalLine("Total", formatBRL(p.totals.total), true);

  const paragraph = (title: string, text: string) => {
    const lines = doc.splitTextToSize(text, contentW) as string[];
    ensure(16 + Math.min(lines.length, 3) * 12);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(54, 62, 86);
    doc.text(title, left, y); y += 13;
    for (const line of lines) { // linha a linha, para textos longos continuarem na página seguinte
      ensure(12);
      doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(35, 35, 35);
      doc.text(line, left, y); y += 12;
    }
    y += 8;
  };
  y += 6;
  const terms = paymentTermsLines(p);
  if (terms.ps) paragraph("Condições de pagamento", terms.ps);
  if (terms.mrr) paragraph("Pagamento da mensalidade (MRR)", terms.mrr);
  if (terms.carrier) paragraph("Transportadora", terms.carrier);
  paragraph("Dados para contrato", `${ENTITY_LABEL[p.contract_entity]}${p.party.state_registration ? ` · IE ${p.party.state_registration}` : ""}`);
  if (p.notes) paragraph("Observações", p.notes);
  if (p.terms_text) paragraph("Condições gerais", p.terms_text);
  if (p.status === "assinada" && p.responded_at) paragraph("Aceite eletrônico", [
    `Aceita por ${p.accepted_name ?? p.party.name ?? "cliente"} em ${formatDate(p.responded_at)}, pelo link da proposta.`,
    p.accepted_ip ? `Endereço de acesso (IP): ${p.accepted_ip}.` : null,
    p.accepted_text_hash ? `Código de integridade do conteúdo aceito (SHA-256): ${p.accepted_text_hash}.` : null,
  ].filter(Boolean).join(" "));

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(120, 120, 120);
    doc.text(`${i} / ${pages}`, pageW - right, pageH - 24, { align: "right" });
  }
  return doc.output("blob");
}
