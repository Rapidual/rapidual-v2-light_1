export type AdminGate =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 403; error: string };

/**
 * Fail closed. No session is 401. A signed-in non-admin is 403.
 * Founder access is profiles.is_admin.
 */
export async function authorizeEconomicsAdmin(
  authorization: string | null,
  lookupUser: (authorization: string) => Promise<{ id: string } | null>,
  isAdmin: (userId: string) => Promise<boolean>,
): Promise<AdminGate> {
  if (!authorization || !authorization.trim()) {
    return { ok: false, status: 401, error: "sign in required" };
  }
  const user = await lookupUser(authorization);
  if (!user) return { ok: false, status: 401, error: "sign in required" };
  const admin = await isAdmin(user.id);
  if (!admin) return { ok: false, status: 403, error: "admin only" };
  return { ok: true, userId: user.id };
}

export function flagEnabled(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && (value as { enabled?: unknown }).enabled === true);
}
