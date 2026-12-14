export type ReadResult<T> = { data: T | null; error: { message?: string; code?: string } | null };

export function isStatementTimeout(error: { message?: string; code?: string } | null | undefined) {
  return error?.code === "57014" || /statement timeout/i.test(error?.message ?? "");
}

/** Uma nova tentativa somente para leituras canceladas pelo banco; nunca repete outros erros. */
export async function readWithTimeoutRetry<T>(
  run: () => Promise<ReadResult<T>>,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<ReadResult<T>> {
  const first = await run();
  if (!isStatementTimeout(first.error)) return first;
  await wait(400);
  return run();
}
