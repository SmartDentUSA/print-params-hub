// Variáveis dos modelos do WhatsApp oficial: campos do lead e preenchimento, usados pelo disparo
// (zernio-wa-broadcast) e pela prévia do CRM (crm-actions), para os dois mostrarem o mesmo texto.
// deno-lint-ignore-file no-explicit-any

/** Campos do sistema que podem entrar no meio de um texto livre: "{primeiro_nome}". */
export const TOKEN_DEFAULTS: Record<string, string> = { primeiro_nome: 'colega' };

/** Troca {campo} pelo valor do lead (campo vazio → padrão do campo ou nada) e limpa espaços duplos. */
export function fillTokens(text: string, valueOf: (key: string) => string | null): string {
  const out = String(text ?? '').replace(/\{([a-z_]+)\}/g, (m, key: string) => {
    const v = valueOf(key);
    if (v == null) return m; // não é campo do sistema: fica como foi digitado
    return v || TOKEN_DEFAULTS[key] || '';
  });
  return out.replace(/ {2,}/g, ' ').replace(/ +([,.!?;:])/g, '$1').trim();
}

export type VarSpec = { source: 'field' | 'literal'; value: string; fallback?: string };
const firstName = (n: any) => String(n ?? '').trim().split(/\s+/)[0] ?? '';
const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
export const FIELDS: Record<string, (l: any) => string> = {
  primeiro_nome: (l) => titleCase(firstName(l.nome)),
  nome: (l) => String(l.nome ?? '').trim(),
  empresa: (l) => String(l.empresa_nome ?? '').trim(),
  cidade: (l) => String(l.cidade ?? l.empresa_cidade ?? '').trim(),
  uf: (l) => String(l.uf ?? l.empresa_uf ?? '').trim(),
  especialidade: (l) => String(l.especialidade ?? '').trim(),
  produto_interesse: (l) => String(l.produto_interesse ?? '').trim(),
  vendedor: (l) => String(l.proprietario_lead_crm ?? '').trim(),
  ultimo_formulario: (l) => String(l.form_name ?? '').trim(),
  cupom: (l) => String(l.lojaintegrada_cupom_desconto ?? '').trim(),
  email: (l) => String(l.email ?? '').trim(),
};
export const LEAD_COLS = 'nome,email,empresa_nome,cidade,empresa_cidade,uf,empresa_uf,especialidade,produto_interesse,proprietario_lead_crm,form_name,lojaintegrada_cupom_desconto';
export function resolveVar(v: VarSpec, l: any): string {
  // Texto livre aceita campos do sistema no meio da frase: "Oi {primeiro_nome}, ...".
  const raw = v.source === 'literal'
    ? fillTokens(String(v.value ?? ''), (k) => (FIELDS[k] ? FIELDS[k](l) : null))
    : (FIELDS[v.value] ? FIELDS[v.value](l) : '');
  const out = raw || String(v.fallback ?? '').trim();
  return (out || '-').replace(/[\n\t]+/g, ' ').replace(/ {4,}/g, '   ').slice(0, 1000);
}
