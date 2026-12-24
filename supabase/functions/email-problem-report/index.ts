import { createClient } from "npm:@supabase/supabase-js@2";
import { handleRequest } from "./handler.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const setting = (name: string): string | null => Deno.env.get(name)?.trim() || null;

Deno.serve((req) => handleRequest(req, {
  secret: setting("REPORT_EMAIL_SECRET"),
  config: { apiKey: setting("RESEND_API_KEY"), to: setting("REPORT_EMAIL_TO"), from: setting("REPORT_EMAIL_FROM") },
  now: () => new Date(),
  claim: async (id) => {
    const { data, error } = await admin.rpc("claim_report_email", { p_claim: id });
    if (error) throw new Error("claim failed");
    return data;
  },
  finish: async (id, message) => {
    const { error } = await admin.rpc("finish_report_email", { p_claim: id, p_error: message });
    if (error) throw new Error("finish failed");
  },
  send: fetch,
}));
