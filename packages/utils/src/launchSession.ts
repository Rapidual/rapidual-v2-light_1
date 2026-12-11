/**
 * Launch ceiling. An offline refresh does not reject immediately: auth-js
 * retries with backoff for about 25s, and a hung refresh never settles.
 * try/catch alone still waits that out. A session that arrives after this
 * deadline must still be applied by the caller.
 */
export const AUTH_BOOTSTRAP_TIMEOUT_MS = 5_000;

export interface CachedAuthSession {
  access_token: string;
  refresh_token: string;
  user: { id: string };
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let settled = false;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("timeout"));
    }, ms);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export function isInvalidRefreshToken(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const row = error as { code?: unknown; message?: unknown };
  const code = typeof row.code === "string" ? row.code : "";
  if (code === "refresh_token_not_found" || code === "invalid_refresh_token") return true;
  const message = typeof row.message === "string" ? row.message : "";
  return message.includes("Invalid Refresh Token");
}

export async function loadLaunchSession<T>(
  getSession: () => Promise<{ data: { session: T | null } }>,
  readCached: () => Promise<T | null>,
  timeoutMs: number = AUTH_BOOTSTRAP_TIMEOUT_MS,
): Promise<T | null> {
  const cached = withTimeout(readCached(), timeoutMs).catch(() => null);
  try {
    const { data } = await withTimeout(getSession(), timeoutMs);
    return data.session ?? null;
  } catch {
    return cached;
  }
}

export function supabaseAuthStorageKey(supabaseUrl: string): string {
  const trimmed = supabaseUrl.trim();
  if (!trimmed) return "";
  let hostname: string;
  try {
    hostname = new URL(trimmed).hostname;
  } catch {
    return "";
  }
  const ref = hostname.split(".")[0];
  if (!ref) return "";
  return `sb-${ref}-auth-token`;
}

export function parseStoredAuthSession(raw: string | null): CachedAuthSession | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const row = parsed as Record<string, unknown>;
  const user = row.user;
  if (typeof row.access_token !== "string" || row.access_token.length === 0) return null;
  if (typeof row.refresh_token !== "string") return null;
  if (typeof user !== "object" || user === null) return null;
  const id = (user as Record<string, unknown>).id;
  if (typeof id !== "string" || id.length === 0) return null;
  return parsed as CachedAuthSession;
}
