import { createClient } from "npm:@supabase/supabase-js@2";
import { handleRequest, type Letter } from "./handler.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const setting = (name: string): string | null => Deno.env.get(name)?.trim() || null;

/** A problem with an order, or a tester's feedback. Each has its own pair of functions. */
const RPC: Record<Letter, { claim: string; finish: string; id: string }> = {
  report: { claim: "claim_report_email", finish: "finish_report_email", id: "p_claim" },
  feedback: { claim: "claim_feedback_email", finish: "finish_feedback_email", id: "p_id" },
};

serve("email-problem-report", async (req) => {
  const limited = await rateLimit(req, "email-problem-report");
  if (limited) return limited;
  return handleRequest(req, {
  secret: setting("REPORT_EMAIL_SECRET"),
  config: { apiKey: setting("RESEND_API_KEY"), to: setting("REPORT_EMAIL_TO"), from: setting("REPORT_EMAIL_FROM") },
  now: () => new Date(),
  claim: async (letter, id) => {
    const { data, error } = await admin.rpc(RPC[letter].claim, { [RPC[letter].id]: id });
    if (error) throw new Error("claim failed");
    return data;
  },
  finish: async (letter, id, message) => {
    const { error } = await admin.rpc(RPC[letter].finish, { [RPC[letter].id]: id, p_error: message });
    if (error) throw new Error("finish failed");
  },
  send: fetch,
});
});
