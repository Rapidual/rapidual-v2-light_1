import { createClient } from "npm:@supabase/supabase-js@2";
import { checkrClient, checkrConfig, type FoundCheck, type StatusUpdate } from "./backgroundCheck.ts";

/** The database side both Checkr functions share. Its own client: the shared one also builds a Stripe client. */
export function driverChecks() {
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const config = checkrConfig((name) => Deno.env.get(name));
  return {
    admin,
    config,
    client: config ? checkrClient(config, fetch) : null,
    find: async (by: { candidate?: string; user?: string }): Promise<FoundCheck | null> => {
      const { data, error } = await admin.rpc("find_driver_check", { p_provider: config?.provider, p_candidate: by.candidate ?? null, p_user: by.user ?? null });
      if (error) throw new Error("find failed");
      return data as FoundCheck | null;
    },
    save: async (u: StatusUpdate): Promise<void> => {
      const { error } = await admin.rpc("set_driver_check_status", {
        p_user: u.user, p_status: u.status, p_read_at: u.readAt.toISOString(), p_report: u.reportId, p_report_created_at: u.reportCreatedAt,
      });
      if (error) throw new Error("save failed");
    },
  };
}
