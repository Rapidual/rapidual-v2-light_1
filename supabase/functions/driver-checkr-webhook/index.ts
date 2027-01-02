import { createClient } from "npm:@supabase/supabase-js@2";
import { handleRequest } from "./handler.ts";
import type { StoredBackgroundCheck } from "../../../packages/driver-compliance/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const webhookKey = (): string | null => {
  const dedicated = Deno.env.get("CHECKR_WEBHOOK_KEY")?.trim();
  const api = Deno.env.get("CHECKR_API_KEY")?.trim();
  return dedicated || api || null;
};

serve("driver-checkr-webhook", async (req) => {
  const limited = await rateLimit(req, "driver-checkr-webhook");
  if (limited) return limited;
  return handleRequest(req, {
  webhookKey: webhookKey(),
  now: () => new Date(),
  find: async (candidateId) => {
    const { data, error } = await admin
      .from("driver_background_checks")
      .select("driver_id, checkr_candidate_id, checkr_report_id, status, last_event_id, updated_at")
      .eq("checkr_candidate_id", candidateId)
      .maybeSingle();
    if (error) throw new Error("find failed");
    if (!data) return null;
    return {
      driverId: data.driver_id,
      checkrCandidateId: data.checkr_candidate_id,
      checkrReportId: data.checkr_report_id,
      status: data.status,
      lastEventId: data.last_event_id,
      updatedAt: data.updated_at,
    } satisfies StoredBackgroundCheck;
  },
  save: async (row, eventId, eventAt) => {
    const { error } = await admin.rpc("apply_driver_checkr_event", {
      p_candidate: row.checkrCandidateId,
      p_report: row.checkrReportId,
      p_status: row.status,
      p_event_id: eventId,
      p_event_at: eventAt ?? row.updatedAt,
    });
    if (error) throw new Error("save failed");
  },
  });
});
