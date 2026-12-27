import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import type { QueueResponse, StationBag } from "./types.ts";

const url = import.meta.env.VITE_SUPABASE_URL ?? "";
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

export const configured = Boolean(url && anon);

export const supabase: SupabaseClient | null = configured
  ? createClient(url, anon, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

async function token(): Promise<string> {
  if (!supabase) throw new Error("Station is not configured");
  const { data } = await supabase.auth.getSession();
  const access = data.session?.access_token;
  if (!access) throw new Error("Sign in to open the station");
  return access;
}

export async function stationCall<T>(body: Record<string, unknown>): Promise<T> {
  if (!url || !anon) throw new Error("Add the station Supabase URL and anon key");
  const access = await token();
  const response = await fetch(`${url}/functions/v1/washhq-station`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${access}`,
      apikey: anon,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json() as T & { ok?: boolean; message?: string };
  if (!response.ok || payload.ok === false) {
    throw new Error(payload.message ?? "The station could not complete that scan");
  }
  return payload;
}

export const loadQueue = () => stationCall<QueueResponse>({ action: "queue" });
export const loadStatus = () => stationCall<{ ok: true; enabled: boolean; role: string }>({ action: "status" });
export const scanBag = (tagId: string, binCode?: string) =>
  stationCall<{ ok: true; bag: StationBag }>({ action: "scan", tagId, binCode });
export const holdBag = (tagId: string) => stationCall<{ ok: true; bag: StationBag }>({ action: "hold", tagId });
export const rewashBag = (tagId: string) => stationCall<{ ok: true; bag: StationBag }>({ action: "rewash", tagId });
export const resumeBag = (tagId: string) => stationCall<{ ok: true; bag: StationBag }>({ action: "resume", tagId });
export const assignBin = (tagId: string, binCode: string) =>
  stationCall<{ ok: true; bag: StationBag }>({ action: "assign_bin", tagId, binCode });
export const recordCost = (tagId: string, cents: number, note: string) =>
  stationCall<{ ok: true; bag: StationBag }>({ action: "record_cost", tagId, cents, note });
export const printTag = (tagId: string) => stationCall<{ ok: true; html: string; bag: StationBag }>({ action: "tag", tagId });

export async function signIn(email: string, password: string): Promise<Session> {
  if (!supabase) throw new Error("Station is not configured");
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw new Error(error?.message ?? "Could not sign in");
  return data.session;
}

export async function signOut(): Promise<void> {
  await supabase?.auth.signOut();
}
