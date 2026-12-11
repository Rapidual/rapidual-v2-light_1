import { supabase } from "./supabase";

/** Attach the current access token before joining a private channel. */
export async function authorizeRealtime(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  await supabase.realtime.setAuth(data.session?.access_token ?? null);
}
