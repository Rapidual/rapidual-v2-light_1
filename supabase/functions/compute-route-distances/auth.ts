import { secretsEqual } from "../../../packages/utils/src/billing.ts";

export function bearerToken(authorization: string | null): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization);
  return match?.[1] ?? null;
}

export async function authorize(
  authorization: string | null,
  deps: {
    serviceRoleKey: string | null;
    lookupUser: (authorization: string | null) => Promise<{ id: string } | null>;
    isAdmin: (userId: string) => Promise<boolean>;
  },
): Promise<boolean> {
  const token = bearerToken(authorization);
  if (token && secretsEqual(token, deps.serviceRoleKey)) return true;
  const user = await deps.lookupUser(authorization);
  if (!user) return false;
  return deps.isAdmin(user.id);
}
