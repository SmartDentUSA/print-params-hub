/**
 * Telefone gravado para uma mensagem recebida.
 * Só prefixa 55 quando o número é real; LID sem mapeamento fica cru e sem
 * `phone_normalized`, para nunca casar com um lead por acidente.
 */
export function inboundPhone(digits: string, lidResolved: boolean): { phone: string; normalized: string | null } {
  if (!lidResolved) return { phone: digits, normalized: null };
  const phone = digits.startsWith('55') ? digits : `55${digits}`;
  return { phone, normalized: phone.slice(-9) };
}
