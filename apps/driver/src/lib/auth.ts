import { unregisterCurrentPushToken } from "./push";
import { supabase } from "./supabase";

export async function signInWithEmail(email: string, password: string) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
}

export async function signOut() {
  await unregisterCurrentPushToken();
  await supabase.auth.signOut();
}
