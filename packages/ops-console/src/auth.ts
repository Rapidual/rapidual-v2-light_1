import type { AuthDecision } from "./types.ts";

export interface AuthUser {
  id: string;
  appMetadata?: Record<string, unknown> | null;
}

export interface AuthProfile {
  is_admin?: boolean | null;
}

function founderClaim(meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta) return false;
  if (meta.founder === true) return true;
  if (meta.role === "founder") return true;
  const roles = meta.roles;
  return Array.isArray(roles) && roles.includes("founder");
}

/**
 * Fail closed. Missing or invalid credentials are 401.
 * A signed-in user who is neither admin nor founder is 403.
 */
export function decideOpsAuth(input: {
  authorization: string | null | undefined;
  user: AuthUser | null;
  profile: AuthProfile | null;
}): AuthDecision {
  const header = input.authorization?.trim() ?? "";
  if (!header) {
    return { ok: false, status: 401, error: "Sign in required" };
  }
  if (!/^Bearer\s+\S+/i.test(header)) {
    return { ok: false, status: 401, error: "Sign in required" };
  }
  if (!input.user?.id) {
    return { ok: false, status: 401, error: "Sign in required" };
  }
  if (founderClaim(input.user.appMetadata ?? null)) {
    return { ok: true, userId: input.user.id, role: "founder" };
  }
  if (input.profile?.is_admin === true) {
    return { ok: true, userId: input.user.id, role: "admin" };
  }
  return { ok: false, status: 403, error: "Admin or founder only" };
}
