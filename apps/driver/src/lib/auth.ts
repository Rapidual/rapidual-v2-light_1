import { forgetEarningsCache } from "@/data/earnings";
import { useShift } from "@/store/shift";
import { supabase } from "./supabase";
import { unregisterCurrentPushToken } from "./push";

export async function signInWithEmail(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut() {
  // Off the clock and off the map before the session goes.
  if (useShift.getState().status === "online") await useShift.getState().goOffline();
  useShift.getState().reset();
  await unregisterCurrentPushToken();
  try {
    const { data } = await supabase.auth.getUser();
    await forgetEarningsCache(data.user?.id ?? null);
  } catch {
    await forgetEarningsCache(null);
  }
  await supabase.auth.signOut();
}
