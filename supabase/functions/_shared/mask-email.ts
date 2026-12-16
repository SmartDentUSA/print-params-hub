/** E-mail mascarado para confirmar identidade sem expor o endereço: "dr***@o***.com". */
export function maskEmail(email: string): string {
  const [local, domain = ""] = String(email).toLowerCase().split("@");
  const dot = domain.lastIndexOf(".");
  return `${local.slice(0, 2)}***@${domain.slice(0, 1)}***${dot >= 0 ? domain.slice(dot) : ""}`;
}
