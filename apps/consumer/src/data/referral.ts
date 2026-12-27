import { supabase } from "@/lib/supabase";

export interface Credit { code: string; cents: number; reason: "friend" | "thanks"; used: boolean }
export interface Referral { code: string; friendCents: number; creditCents: number; joined: number; earnedCents: number; canUseCode: boolean; credits: Credit[] }

const cents = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
/** Null when it's off, or when a number is missing. Nobody is shown half an offer. */
export function readReferral(data: unknown): Referral | null {
  if (typeof data !== "object" || data === null) return null;
  const r = data as Record<string, unknown>;
  const friendCents = cents(r.friend_cents), creditCents = cents(r.credit_cents);
  if (typeof r.code !== "string" || !r.code || !friendCents || !creditCents) return null;
  const credits = (Array.isArray(r.credits) ? r.credits : []).flatMap((c: unknown): Credit[] => {
    const x = (c ?? {}) as Record<string, unknown>, n = cents(x.cents);
    return typeof x.code === "string" && n && (x.reason === "friend" || x.reason === "thanks") ? [{ code: x.code, cents: n, reason: x.reason, used: x.used === true }] : [];
  });
  return { code: r.code, friendCents, creditCents, joined: cents(r.joined) ?? 0, earnedCents: cents(r.earned_cents) ?? 0, canUseCode: r.can_use_code === true, credits };
}

/** Null when friend codes are off. Undefined when it couldn't be read. */
export async function fetchReferral(): Promise<Referral | null | undefined> {
  try {
    const { data, error, status } = await supabase.rpc("my_referral");
    return error ? (status === 404 ? null : undefined) : readReferral(data);
  } catch {
    return undefined;
  }
}

/** Their own page to send. Null when there isn't one, and the code is enough. */
export async function fetchNeighborLink(): Promise<string | null> {
  try {
    const { data, error } = await supabase.rpc("neighbor_link");
    return !error && typeof data === "string" && data.startsWith("https://") ? data : null;
  } catch {
    return null;
  }
}

/** What it was worth, or what to say. The database writes the reason. */
export async function sendFriendCode(code: string): Promise<{ ok: true; cents: number } | { ok: false; message: string }> {
  try {
    const { data, error } = await supabase.rpc("use_referral", { p_code: code.trim() });
    const n = cents(data);
    if (!error && n) return { ok: true, cents: n };
    return { ok: false, message: error?.code === "P0001" ? error.message : "That didn't go through. Try again." };
  } catch {
    return { ok: false, message: "You're offline. Try again when you have signal." };
  }
}
