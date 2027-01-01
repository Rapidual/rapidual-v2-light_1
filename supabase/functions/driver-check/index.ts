import { createClient } from "npm:@supabase/supabase-js@2";
import { driverChecks } from "../_shared/driverChecks.ts";
import { handleRequest } from "./handler.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const { admin, config, client, find, save } = driverChecks();

serve("driver-check", async (req) => {
  const limited = await rateLimit(req, "driver-check");
  if (limited) return limited;
  return handleRequest(req, {
  checkr: client,
  now: () => new Date(),
  caller: async () => {
    const mine = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data: { user } } = await mine.auth.getUser();
    if (!user) return null;
    const { data } = await admin.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
    return { id: user.id, isAdmin: data?.is_admin === true };
  },
  emailOf: async (user) => (await admin.auth.admin.getUserById(user)).data.user?.email ?? null,
  claim: async (user, by) => {
    const { data, error } = await admin.rpc("claim_driver_check", { p_user: user, p_admin: by, p_provider: config?.provider });
    if (error?.hint) return { ok: false, code: error.hint };
    if (error) throw new Error("claim failed");
    return { ok: true, candidate: (data as { candidate_id: string | null }).candidate_id };
  },
  saveIds: async (user, candidate, invitation) => {
    const { error } = await admin.rpc("save_driver_check", { p_user: user, p_candidate: candidate, p_invitation: invitation });
    if (error) throw new Error("save failed");
  },
  find: (user) => find({ user }),
  save,
});
});
