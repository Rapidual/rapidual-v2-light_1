/** 1s, 2s, 4s … capped at 60s. */
export function backoffMs(tries: number, baseMs = 1000, capMs = 60_000): number {
  const exp = Math.max(0, tries);
  return Math.min(capMs, baseMs * 2 ** exp);
}

export function isNoSignal(error: { message?: string; code?: string; status?: number | string; statusCode?: string } | null, status?: number): boolean {
  if (!error) return false;
  const code = Number(status || error.statusCode || error.status) || 0;
  return code === 0 ? !error.code : code === 401 || code === 408 || code === 429 || code >= 500;
}
