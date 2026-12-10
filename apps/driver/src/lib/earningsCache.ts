/** Device cache for driver earnings. The user id is part of every key. */

export const EARNINGS_CACHE_PREFIX = "rapidual.driver.earnings.";

export function earningsCacheKey(userId: string, from: string, to: string): string {
  return `${EARNINGS_CACHE_PREFIX}${userId}:${from}:${to}`;
}

export function earningsCacheKeysForUser(keys: readonly string[], userId: string): string[] {
  const prefix = `${EARNINGS_CACHE_PREFIX}${userId}:`;
  return keys.filter((key) => key.startsWith(prefix));
}

export interface EarningsCacheStorage {
  getAllKeys: () => Promise<readonly string[]>;
  multiRemove: (keys: readonly string[]) => Promise<void>;
}

/** Drop one driver's earnings, or every earnings entry when userId is null (sign-out). */
export async function clearEarningsCache(
  storage: EarningsCacheStorage,
  userId: string | null,
): Promise<string[]> {
  const keys = await storage.getAllKeys();
  const drop = userId
    ? earningsCacheKeysForUser(keys, userId)
    : keys.filter((key) => key.startsWith(EARNINGS_CACHE_PREFIX));
  if (drop.length > 0) await storage.multiRemove(drop);
  return drop;
}
