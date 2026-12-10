import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Network from "expo-network";
import { supabaseConfigured } from "@/data/ops";
import { supabase } from "@/lib/supabase";
import { parseEarnings, type EarningsReport } from "@/lib/earnings";

const CACHE_PREFIX = "rapidual.driver.earnings.";

export interface CachedEarnings {
  report: EarningsReport;
  fetchedAt: string;
}

export type EarningsLoad =
  | { ok: true; report: EarningsReport; fetchedAt: string; offline: false }
  | { ok: false; message: string; offline: boolean; cached: CachedEarnings | null };

async function readCache(key: string): Promise<CachedEarnings | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_PREFIX + key);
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
    await AsyncStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ payload, fetchedAt }));
  } catch {
    // The screen still shows the fresh result.
  }
}

export async function deviceOffline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return state.isConnected === false;
  } catch {
    return false;
  }
}

/** One range of driver_earnings. Cached per from/to so a period is not refetched as history. */
export async function loadEarnings(from: string, to: string): Promise<EarningsLoad> {
  const key = `${from}:${to}`;
  const cached = await readCache(key);
  const offline = await deviceOffline();
  if (!supabaseConfigured()) {
    return { ok: false, message: "Supabase isn't configured.", offline: true, cached };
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
  await writeCache(key, data, fetchedAt);
  return { ok: true, report, fetchedAt, offline: false };
}
