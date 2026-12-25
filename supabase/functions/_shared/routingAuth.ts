/** Signed-in admin. The function checks the JWT itself. */
export async function authorizeAdmin(
  authorization: string | null,
  lookupUser: (authorization: string) => Promise<{ id: string } | null>,
  isAdmin: (userId: string) => Promise<boolean>,
): Promise<boolean> {
  if (!authorization) return false;
  const user = await lookupUser(authorization);
  return user ? isAdmin(user.id) : false;
}

export type ReoptimizeCaller =
  | { ok: true; role: "admin"; userId: string }
  | { ok: true; role: "driver"; userId: string }
  | { ok: false };

/**
 * Admin keeps the current reoptimize path.
 * A signed-in driver may call only when driver_id is their own id.
 */
export async function authorizeReoptimize(
  authorization: string | null,
  driverId: string | undefined,
  lookupUser: (authorization: string) => Promise<{ id: string } | null>,
  loadProfile: (userId: string) => Promise<{ isAdmin: boolean; isDriver: boolean } | null>,
): Promise<ReoptimizeCaller> {
  if (!authorization) return { ok: false };
  const user = await lookupUser(authorization);
  if (!user) return { ok: false };
  const profile = await loadProfile(user.id);
  if (!profile) return { ok: false };
  if (profile.isAdmin) return { ok: true, role: "admin", userId: user.id };
  if (profile.isDriver && driverId && driverId === user.id) {
    return { ok: true, role: "driver", userId: user.id };
  }
  return { ok: false };
}

export const DEFAULT_REOPT_VEHICLE = {
  bags: 40,
  parcels: 16,
  shiftStartMin: 8 * 60,
  shiftEndMin: 18 * 60,
} as const;
