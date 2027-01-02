import { createClient } from "npm:@supabase/supabase-js@2";
import { handleWebhook } from "./handler.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const setting = (name: string): string | null => Deno.env.get(name)?.trim() || null;

serve("comms-webhook", async (req) => {
  const limited = await rateLimit(req, "comms-webhook");
  if (limited) return limited;
  return handleWebhook(req, {
  now: () => new Date(),
  twilioAuthToken: setting("TWILIO_AUTH_TOKEN"),
  twilioWebhookUrl: setting("COMMS_TWILIO_WEBHOOK_URL"),
  resendSecret: setting("RESEND_WEBHOOK_SECRET"),
  record: async (receipt, payload) => {
    const { error } = await admin.rpc("record_notification_delivery", {
      p_provider: receipt.provider,
      p_provider_message_id: receipt.providerMessageId,
      p_event_type: receipt.eventType,
      p_error_code: receipt.errorCode,
      p_payload: payload,
    });
    if (error) throw new Error("receipt was not recorded");
  },
  });
});
