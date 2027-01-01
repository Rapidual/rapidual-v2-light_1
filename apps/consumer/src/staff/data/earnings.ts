import AsyncStorage from "@react-native-async-storage/async-storage";
import { useOnline } from "@/store/online";
import { supabaseConfigured } from "@/staff/data/ops";
import { supabase } from "@/lib/supabase";
import { parseEarnings, type EarningsReport } from "@/staff/lib/earnings";
import { clearEarningsCache, earningsCacheKey } from "@/staff/lib/earningsCache";

export interface CachedEarnings {
  report: EarningsReport;
  fetchedAt: string;
}

export type EarningsLoad =
  | { ok: true; report: EarningsReport; fetchedAt: string; offline: false }
  | { ok: false; message: string; offline: boolean; cached: CachedEarnings | null };

async function readCache(key: string): Promise<CachedEarnings | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const row = parsed as Record<string, unknown>;
    const report = parseEarnings(row.payload);
    if (!report || typeof row.fetchedAt !== "string") return null;
    return { report, fetchedAt: row.fetchedAt };
  } catch {
    return null;
  }
}

async function writeCache(key: string, payload: unknown, fetchedAt: string): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify({ payload, fetchedAt }));
  } catch {
    // The screen still shows the fresh result.
  }
}

/** The one answer the whole app uses. Asking iOS again here could take five seconds and be wrong. */
export function deviceOffline(): boolean {
  return !useOnline.getState().online;
}

/** Drop this driver's saved earnings. Sign-out passes null and clears every driver. */
export async function forgetEarningsCache(userId: string | null): Promise<void> {
  await clearEarningsCache(AsyncStorage, userId);
}

/** One range of driver_earnings. The cache key includes the signed-in user. */
export async function loadEarnings(from: string, to: string): Promise<EarningsLoad> {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id ?? null;
  const key = userId ? earningsCacheKey(userId, from, to) : null;
  const cached = key ? await readCache(key) : null;
  const offline = deviceOffline();
  if (!supabaseConfigured()) {
    return { ok: false, message: "This build can't reach our server. Call us.", offline: true, cached };
  }
  if (offline && cached) {
    return { ok: false, message: "You're offline", offline: true, cached };
  }
  const { data, error } = await supabase.rpc("driver_earnings", { p_from: from, p_to: to });
  if (error) {
    return { ok: false, message: error.message, offline: offline || /network|fetch/i.test(error.message), cached };
  }
  const report = parseEarnings(data);
  if (!report) {
    return { ok: false, message: "Earnings came back in an unexpected shape.", offline: false, cached };
  }
  const fetchedAt = new Date().toISOString();
  if (key) await writeCache(key, data, fetchedAt);
  return { ok: true, report, fetchedAt, offline: false };
}
