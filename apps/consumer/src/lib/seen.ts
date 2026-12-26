/**
 * What this phone already loaded, shown at once while the screen asks again. In memory only: it's gone when the app
 * closes, and at sign-out. Never decides anything. Prices, stock, and money are checked again by the server.
 */
const kept = new Map<string, { at: number; value: unknown }>();
const MOST = 300;
const FRESH_MS = 10 * 60_000;

export function see<T>(key: string, value: T): T {
  kept.delete(key);
  kept.set(key, { at: Date.now(), value });
  if (kept.size > MOST) kept.delete(kept.keys().next().value as string);
  return value;
}
export function seen<T>(key: string): T | undefined {
  const it = kept.get(key);
  return it && Date.now() - it.at < FRESH_MS ? (it.value as T) : undefined;
}
export const forgetSeen = (key?: string): void => { if (key) kept.delete(key); else kept.clear(); };
