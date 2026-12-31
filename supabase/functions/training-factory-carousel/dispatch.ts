/** Self-dispatch is server-to-server, never authenticated with the publishable key. */
export function slideDispatchHeaders(serviceRole: string): Record<string, string> {
  if (!serviceRole) throw new Error("Chave do sistema ausente para gerar os demais slides.");
  return { "Content-Type": "application/json", "Authorization": `Bearer ${serviceRole}`, "apikey": serviceRole };
}
