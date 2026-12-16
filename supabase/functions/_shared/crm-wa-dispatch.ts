// Disparo pelo CRM no WhatsApp oficial: o administrador libera um modelo já preenchido e o vendedor envia.
// Regras puras (sem rede). O botão 1 leva ao SDR - Para reuniões; o botão 2 abre o WhatsApp do vendedor que disparou.
import { buttonKey, isOptOutText, normLabel } from './wa-button-replies.ts';

export type CrmDispatch = {
  template_id: string;
  seller_member_id: string;
  seller_name: string;
  seller_phone: string;
  seller_photo_url: string | null;
};
export type CrmButtonRole = 'sdr' | 'seller';
export type CrmRuleButton = { index: number; label: string; key: string; link: string; reply_text: string; role?: CrmButtonRole };

export const CRM_SDR_KEY = 'crm_sdr';
export const CRM_SELLER_KEY = 'crm_seller';

const firstWord = (v: unknown) => String(v ?? '').trim().split(/\s+/)[0] ?? '';
export const firstNameOf = (v: unknown) => {
  const f = firstWord(v);
  return f && !/\d/.test(f) ? f.charAt(0).toUpperCase() + f.slice(1).toLowerCase() : '';
};

/** Por que o modelo não pode ser liberado ao CRM (texto para a tela), ou null. */
export function crmTemplateProblem(buttons: { type: string; text: string }[] | null | undefined): string | null {
  const list = Array.isArray(buttons) ? buttons : [];
  if (list.length < 2) return 'Para liberar ao CRM, o modelo precisa ter dois botões: o primeiro inicia o atendimento e o segundo chama o vendedor no WhatsApp.';
  for (const b of list.slice(0, 2)) {
    if (String(b.type).toUpperCase() !== 'QUICK_REPLY') return `O botão "${b.text}" precisa ser de resposta rápida para o modelo ser liberado ao CRM.`;
    if (isOptOutText(b.text)) return `O botão "${b.text}" é de descadastro e não pode ser um dos dois primeiros botões.`;
  }
  if (normLabel(list[0].text) === normLabel(list[1].text)) return 'Os dois primeiros botões precisam ter textos diferentes.';
  return null;
}

/** Entradas da regra de botões de um disparo do CRM (botão 1 = SDR, botão 2 = vendedor). */
export function crmRuleButtons(buttons: { type: string; text: string }[]): CrmRuleButton[] {
  return buttons.slice(0, 2).map((b, i) => ({
    index: i, label: b.text, key: buttonKey(b.text), link: '', reply_text: '', role: i === 0 ? 'sdr' : 'seller',
  }));
}

/** Papel do botão tocado num disparo do CRM; null quando o toque não é de um dos dois botões. */
export function crmButtonRole(ruleButtons: unknown, pressed: unknown): CrmButtonRole | null {
  const n = normLabel(pressed);
  if (!n || !Array.isArray(ruleButtons)) return null;
  const hit = (ruleButtons as CrmRuleButton[]).find((b) => b?.role && normLabel(b.label) === n);
  return hit?.role ?? null;
}

/** Só dígitos, com 55 quando o número veio sem o país. */
export function sellerPhoneDigits(raw: unknown): string | null {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = '55' + d;
  return d.length >= 12 && d.length <= 15 ? d : null;
}

/** Por que este vendedor não pode disparar (texto para a tela), ou null. */
export function sellerProblem(seller: { whatsapp_number?: string | null; photo_url?: string | null } | null): string | null {
  if (!seller) return 'Seu login não está ligado a um cadastro da equipe; peça a um administrador para conferir em Equipe.';
  if (!sellerPhoneDigits(seller.whatsapp_number)) return 'Seu cadastro na equipe está sem número de WhatsApp. Peça a um administrador para preencher antes de disparar.';
  if (!/^https:\/\//i.test(String(seller.photo_url ?? '').trim())) return 'Seu cadastro na equipe está sem foto. Peça a um administrador para incluir a sua foto antes de disparar.';
  return null;
}

export function sellerGreeting(sellerName: unknown, leadName: unknown): string {
  const seller = firstNameOf(sellerName) || String(sellerName ?? '').trim();
  const lead = String(leadName ?? '').trim().replace(/\s+/g, ' ');
  const who = lead && !/\d/.test(lead) ? `, meu nome é ${lead}` : '';
  return `Olá ${seller}${who}, quero mais informações.`;
}

/** Link que abre o WhatsApp do vendedor com a mensagem do lead já escrita. */
export function sellerWaLink(phone: string, sellerName: unknown, leadName: unknown): string {
  return `https://wa.me/${phone}?text=${encodeURIComponent(sellerGreeting(sellerName, leadName))}`;
}

/** Mensagem do botão 2: foto do vendedor e botão de link (rótulo de até 20 caracteres, limite da Meta). */
export function sellerCta(crm: Pick<CrmDispatch, 'seller_name' | 'seller_photo_url'>, leadName: unknown, url: string, withPhoto = true) {
  const seller = firstNameOf(crm.seller_name) || 'vendedor';
  const lead = firstNameOf(leadName);
  const label = `Falar com ${seller}`;
  const body = `${lead ? `${lead}, fale` : 'Fale'} agora com ${seller} pelo WhatsApp. É só tocar no botão abaixo. 👇`;
  return {
    type: 'cta_url',
    ...(withPhoto && crm.seller_photo_url ? { header: { type: 'image', image: { link: crm.seller_photo_url } } } : {}),
    body: { text: body },
    action: { name: 'cta_url', parameters: { display_text: label.length <= 20 ? label : 'Falar com vendedor', url } },
  };
}

/** Texto do modelo com as variáveis já preenchidas, para a timeline e a prévia. */
export function renderTemplateBody(body: unknown, values: unknown[]): string {
  return String(body ?? '').replace(/\{\{(\d+)\}\}/g, (_, n) => String(values[Number(n) - 1] ?? '').trim() || '-');
}
