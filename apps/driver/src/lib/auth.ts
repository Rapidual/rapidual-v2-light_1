import { forgetEarningsCache } from "@/data/earnings";
import { unregisterCurrentPushToken } from "./push";
import { supabase } from "./supabase";

export async function signInWithEmail(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut() {
  try {
    const { data } = await supabase.auth.getUser();
    await forgetEarningsCache(data.user?.id ?? null);
  } catch {
    await forgetEarningsCache(null);
  }
  await unregisterCurrentPushToken();
  await supabase.auth.signOut();
}
