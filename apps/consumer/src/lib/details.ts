import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export interface Details { name: string; phone: string }

/** Undefined when it didn't load. */
export async function fetchDetails(userId: string): Promise<Details | undefined> {
  try {
    const { data, error } = await supabase.from("profiles").select("full_name, phone").eq("id", userId).maybeSingle();
    return error ? undefined : { name: data?.full_name ?? "", phone: data?.phone ?? "" };
  } catch {
    return undefined;
  }
}

/** Null when it saved, or what to tell them. Drivers and WashHQ see the name. The phone is for us, if something goes wrong. */
export async function saveDetails(userId: string, d: Details): Promise<string | null> {
  const name = d.name.trim();
  try {
    const { data, error } = await supabase.from("profiles").update({ full_name: name || null, phone: d.phone || null }).eq("id", userId).select("id");
    if (error || data?.length !== 1) return "That didn't save. Try again.";
    // Home greets them by this copy. The profile is the one that counts, so this can fail quietly.
    await supabase.auth.updateUser({ data: { full_name: name } }).catch(() => undefined);
    return null;
  } catch {
    return "You're offline. That wasn't saved.";
  }
}

export const nameOf = (user: User | null): string => (typeof user?.user_metadata?.full_name === "string" ? user.user_metadata.full_name : typeof user?.user_metadata?.name === "string" ? user.user_metadata.name : "").trim();

/** Their first sign-in ever, just now. However they signed up, they get the same start. */
export function isBrandNew(user: User, now = Date.now()): boolean {
  const made = Date.parse(user.created_at), signedIn = Date.parse(user.last_sign_in_at ?? user.created_at);
  return now - made < 10 * 60_000 && signedIn - made < 60_000;
}
