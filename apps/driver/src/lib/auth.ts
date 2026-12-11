import { forgetEarningsCache } from "@/data/earnings";
import { supabase } from "./supabase";
import { unregisterCurrentPushToken } from "./push";

export async function signInWithEmail(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut() {
  await unregisterCurrentPushToken();
  try {
    const { data } = await supabase.auth.getUser();
    await forgetEarningsCache(data.user?.id ?? null);
  } catch {
    await forgetEarningsCache(null);
  }
  await supabase.auth.signOut();
}
