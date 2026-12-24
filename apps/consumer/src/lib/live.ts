import { env } from "./env";
import { supabase } from "./supabase";

/** True when a real Supabase backend is configured AND someone is signed in. */
export async function isLive(): Promise<boolean> {
  if (!env.supabaseUrl || !env.supabaseAnonKey) return false;
  try {
    const { data } = await supabase.auth.getSession();
    return !!data.session;
  } catch {
    return false;
  }
}

/**
 * Who is signed in, from the saved session, or null. Use it to filter orders
 * and addresses by owner. The database also lets a driver see addresses and
 * store orders on their route, and lets an admin see every order, so a read
 * without this filter can put a customer's order in someone else's list.
 */
export async function ownerId(): Promise<string | null> {
  if (!env.supabaseUrl || !env.supabaseAnonKey) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

export async function currentUserId(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getUser();
    return data.user?.id ?? null;
  } catch {
    return null;
  }
}
