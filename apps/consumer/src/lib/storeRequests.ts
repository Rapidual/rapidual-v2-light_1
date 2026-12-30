import { supabase } from "@/lib/supabase";

export const LEAD_STATUSES = ["new", "contacted", "signed", "passed"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export interface StoreRequest { key: string; name: string; status: LeadStatus; people: number; areas: string[]; notes: string[]; lastAsked: string }

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
export function readStoreRequest(value: unknown): StoreRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const r = value as Record<string, unknown>;
  const status = LEAD_STATUSES.find((s) => s === r.status);
  if (typeof r.key !== "string" || typeof r.name !== "string" || !status) return null;
  return { key: r.key, name: r.name, status, people: typeof r.people === "number" ? r.people : 0, areas: strings(r.areas), notes: strings(r.notes), lastAsked: typeof r.last_asked === "string" ? r.last_asked : "" };
}

/** Admin: stores customers asked for, most wanted first. Null when it couldn't be read. */
export async function fetchStoreRequests(done: boolean): Promise<StoreRequest[] | null> {
  try {
    const { data, error } = await supabase.rpc("store_requests", { p_done: done });
    return error || !Array.isArray(data) ? null : data.flatMap((row) => readStoreRequest(row) ?? []);
  } catch {
    return null;
  }
}

export async function setStoreRequest(key: string, status: LeadStatus): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("set_store_request", { p_key: key, p_status: status });
    return error ? "That didn't save. Try again." : null;
  } catch {
    return "You're offline. That wasn't saved.";
  }
}
