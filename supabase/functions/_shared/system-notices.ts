/** Avisos que o próprio sistema envia pelo número oficial (não são uma pessoa respondendo ao contato). */
export const DAILY_REPORT_TITLE = "📊 *Resumo Smart Dent*";

/** Texto enviado é um aviso do sistema? Usado para não confundir o envio com uma pessoa assumindo a conversa. */
export function isSystemNotice(text: string | null | undefined): boolean {
  return String(text ?? "").trimStart().startsWith(DAILY_REPORT_TITLE);
}

/** Uma captura AUTO movimentada há pouco nesta conversa: as mensagens de saída são respostas da captura. */
export const CAPTURE_REPLY_MINUTES = 10;
export function captureReplyWindow(lastActivityAt: string | null | undefined, now: Date, minutes = CAPTURE_REPLY_MINUTES): boolean {
  if (!lastActivityAt) return false;
  const age = now.getTime() - new Date(lastActivityAt).getTime();
  return age >= -60_000 && age < minutes * 60_000;
}
