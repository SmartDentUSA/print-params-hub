/** Regra da senha da equipe; o servidor (client-access-login/password.ts) confere de novo. */
export const TEAM_DEFAULT_PASSWORD = "mudar@123";

export function newPasswordError(value: string, confirmation?: string): string | null {
  if (value.length < 8) return "A nova senha precisa ter pelo menos 8 caracteres.";
  if (new TextEncoder().encode(value).length > 72) return "A nova senha pode ter no máximo 72 caracteres.";
  if (value.trim().toLowerCase() === TEAM_DEFAULT_PASSWORD) return "Escolha uma senha diferente da senha inicial.";
  if (confirmation !== undefined && confirmation !== value) return "As duas senhas não são iguais.";
  return null;
}
