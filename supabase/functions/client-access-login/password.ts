// Regra da senha da equipe (Team Members): única para o login e para a troca.
export const TEAM_DEFAULT_PASSWORD = "mudar@123";

/** Motivo pelo qual a nova senha não serve, ou null quando serve. */
export function newPasswordError(value: unknown): string | null {
  const pw = typeof value === "string" ? value : "";
  if (pw.length < 8) return "A nova senha precisa ter pelo menos 8 caracteres.";
  if (new TextEncoder().encode(pw).length > 72) return "A nova senha pode ter no máximo 72 caracteres.";
  if (pw.trim().toLowerCase() === TEAM_DEFAULT_PASSWORD) return "Escolha uma senha diferente da senha inicial.";
  return null;
}
