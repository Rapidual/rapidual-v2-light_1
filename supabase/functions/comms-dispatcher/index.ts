import { createClient } from "npm:@supabase/supabase-js@2";
import { handleDispatch, type ClaimedRow } from "./handler.ts";
import { DEFAULT_PREFERENCES, type ChannelPreferences } from "../../../packages/notifications/src/index.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const setting = (name: string): string | undefined => Deno.env.get(name)?.trim() || undefined;

function prefsFromRow(row: Record<string, unknown> | null): ChannelPreferences {
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    pushEnabled: row.push_enabled !== false,
    smsEnabled: row.sms_enabled === true,
    emailEnabled: row.email_enabled !== false,
    inFlightAlerts: row.in_flight_alerts !== false,
  };
}

serve("comms-dispatcher", async (req) => {
  const limited = await rateLimit(req, "comms-dispatcher");
  if (limited) return limited;
  return handleDispatch(req, {
  secret: setting("COMMS_DISPATCH_SECRET") ?? null,
  now: () => new Date(),
  flag: async () => {
    const { data } = await admin.from("app_settings").select("value").eq("key", "comms_engine").maybeSingle();
    return data?.value ?? { enabled: false };
  },
  claim: async (limit) => {
    const { data, error } = await admin.rpc("claim_notification_outbox", { p_limit: limit });
    if (error) throw new Error("claim failed");
    return (data ?? []) as ClaimedRow[];
  },
  preferences: async (userId) => {
    const { data } = await admin.from("notification_preferences").select("*").eq("user_id", userId).maybeSingle();
    return prefsFromRow((data ?? null) as Record<string, unknown> | null);
  },
  contact: async (userId) => {
    const [{ data: token }, { data: profile }, { data: user }] = await Promise.all([
      admin.from("notification_device_tokens").select("token").eq("user_id", userId).eq("active", true).order("last_seen_at", { ascending: false }).limit(1).maybeSingle(),
      admin.from("profiles").select("phone").eq("id", userId).maybeSingle(),
      admin.auth.admin.getUserById(userId),
    ]);
    return {
      pushToken: typeof token?.token === "string" ? token.token : null,
      phone: typeof profile?.phone === "string" ? profile.phone : null,
      email: user.user?.email ?? null,
    };
  },
  finish: async (input) => {
    const { error } = await admin.rpc("finish_notification_attempt", {
      p_id: input.id,
      p_status: input.status,
      p_attempt_count: input.attemptCount,
      p_next_attempt_at: input.nextAttemptAt,
      p_provider_message_id: input.providerMessageId,
      p_error_code: input.errorCode,
    });
    if (error) throw new Error("finish failed");
  },
  deactivateToken: async (token, reason) => {
    const { error } = await admin.rpc("deactivate_notification_token", { p_token: token, p_reason: reason });
    if (error) throw new Error("deactivate failed");
  },
  env: {
    COMMS_DRY_RUN: setting("COMMS_DRY_RUN"),
    APNS_KEY_ID: setting("APNS_KEY_ID"),
    APNS_TEAM_ID: setting("APNS_TEAM_ID"),
    APNS_PRIVATE_KEY: setting("APNS_PRIVATE_KEY"),
    APNS_BUNDLE_ID: setting("APNS_BUNDLE_ID"),
    APNS_PRODUCTION: setting("APNS_PRODUCTION"),
    TWILIO_ACCOUNT_SID: setting("TWILIO_ACCOUNT_SID"),
    TWILIO_AUTH_TOKEN: setting("TWILIO_AUTH_TOKEN"),
    TWILIO_FROM_NUMBER: setting("TWILIO_FROM_NUMBER"),
    COMMS_TWILIO_STATUS_URL: setting("COMMS_TWILIO_STATUS_URL"),
    RESEND_API_KEY: setting("RESEND_API_KEY"),
    COMMS_EMAIL_FROM: setting("COMMS_EMAIL_FROM"),
    RESEND_FROM: setting("RESEND_FROM"),
  },
  fetchImpl: fetch,
  });
});
