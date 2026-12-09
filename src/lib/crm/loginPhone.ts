/** Retains country codes without applying the Brazilian eleven-digit mask. */
export function restoredCrmPhone(phone: string | null, countryCode: string | null) {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (countryCode) return { phone: digits, countryCode };
  return { phone: digits ? (digits.length <= 11 ? `55${digits}` : digits) : "", countryCode: "55" };
}

export function validCrmPhone(phone: string, countryCode: string) {
  return phone.startsWith(countryCode) && /^\d{8,15}$/.test(phone) && phone.length - countryCode.length >= 6;
}