// Conferência somente leitura: cadastro de clientes do ERP × leads do Sistema B.
export const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");
export const validDoc = (d: string) => d.length === 11 || d.length === 14;

export type ErpClient = { code: number; doc: string };
export type Lead = { id: string; code: number | null; docs: string[]; scoped: boolean };

export function audit(erp: ErpClient[], leads: Lead[], nfDocs: Set<string>) {
  const byCode = new Map<number, string>();
  const codesByDoc = new Map<string, number[]>();
  for (const c of erp) {
    byCode.set(c.code, c.doc);
    if (validDoc(c.doc)) codesByDoc.set(c.doc, [...(codesByDoc.get(c.doc) ?? []), c.code]);
  }
  const leadCodes = new Set<number>();
  const leadDocs = new Set<string>();
  const scopedCodes = new Set<number>();
  const scopedDocs = new Set<string>();
  const side = () => ({ leads: 0, com_codigo_erp: 0, codigo_inexistente_no_erp: 0, codigo_de_outro_documento: 0,
    documento_no_erp_sem_codigo_no_lead: 0, com_documento_fora_do_erp: 0, sem_documento_e_sem_codigo: 0 });
  const all = side(), scope = side();
  for (const l of leads) {
    const docs = l.docs.filter(validDoc);
    for (const out of l.scoped ? [all, scope] : [all]) {
      out.leads++;
      const erpDocs = docs.filter((d) => codesByDoc.has(d));
      if (l.code != null) {
        out.com_codigo_erp++;
        if (!byCode.has(l.code)) out.codigo_inexistente_no_erp++;
        else if (erpDocs.length && !erpDocs.some((d) => codesByDoc.get(d)!.includes(l.code!))) out.codigo_de_outro_documento++;
      } else if (erpDocs.length) out.documento_no_erp_sem_codigo_no_lead++;
      else if (docs.length) out.com_documento_fora_do_erp++;
      else out.sem_documento_e_sem_codigo++;
    }
    if (l.code != null) { leadCodes.add(l.code); if (l.scoped) scopedCodes.add(l.code); }
    for (const d of docs) { leadDocs.add(d); if (l.scoped) scopedDocs.add(d); }
  }
  const found = (c: ErpClient) => leadCodes.has(c.code) || (validDoc(c.doc) && leadDocs.has(c.doc));
  const missing = erp.filter((c) => !found(c));
  return {
    erp: {
      clientes: erp.length,
      sem_documento: erp.filter((c) => !c.doc).length,
      documento_tamanho_errado: erp.filter((c) => c.doc && !validDoc(c.doc)).length,
      documentos_em_mais_de_um_cadastro: [...codesByDoc.values()].filter((v) => v.length > 1).length,
      com_lead_pelo_codigo: erp.filter((c) => leadCodes.has(c.code)).length,
      com_lead_so_pelo_documento: erp.filter((c) => !leadCodes.has(c.code) && found(c)).length,
      em_cs_ou_estagnados: erp.filter((c) => scopedCodes.has(c.code) || (validDoc(c.doc) && scopedDocs.has(c.doc))).length,
      sem_lead: missing.length,
      sem_lead_com_nota_fiscal: missing.filter((c) => nfDocs.has(c.doc)).length,
    },
    sistema_b: all,
    cs_estagnados: scope,
  };
}
