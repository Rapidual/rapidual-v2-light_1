import { createClient } from "npm:@supabase/supabase-js@2";
import { authorizeAdmin } from "../_shared/routingAuth.ts";
import { DatabaseIdempotencyStore } from "../_shared/notify/idempotency.ts";
import { emailFromAddress, escalateAddress, selectEmailAdapter, selectPushAdapter } from "../_shared/notify/providers.ts";
import { deliverSmtp } from "../_shared/notify/adapters/smtpDeliver.ts";
import type { NotifyFacts, NotifyRequest, PushAdapter } from "../_shared/notify/types.ts";
import { handleRequest, type HandlerDeps, type ScanHit } from "./handler.ts";
import { ExpoOrApnsAdapter, postSendPush } from "./expoBridge.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const store = new DatabaseIdempotencyStore((name, args) => admin.rpc(name, args));

const envGet = (name: string): string | undefined => Deno.env.get(name) ?? undefined;

function livePushAdapter(): PushAdapter {
  const inner = selectPushAdapter({ get: envGet }, fetch, () => new Date());
  return new ExpoOrApnsAdapter(inner, async (payload) => {
    const { data: secret } = await admin.rpc("push_dispatch_secret");
    if (typeof secret !== "string" || secret.length === 0) {
      return { ok: false, dryRun: false, provider: "send-push", detail: "push secret is not configured" };
    }
    return postSendPush({
      url: `${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/send-push`,
      secret,
      userId: payload.userId,
      payload,
    });
  });
}

async function customerEmail(userId: string): Promise<{ email: string | null; name: string | null }> {
  const { data: profile } = await admin.from("profiles").select("full_name").eq("id", userId).maybeSingle();
  const { data } = await admin.auth.admin.getUserById(userId);
  return { email: data.user?.email ?? null, name: typeof profile?.full_name === "string" ? profile.full_name : null };
}

async function loadOrder(orderId: string): Promise<NotifyFacts | null> {
  const { data } = await admin.from("orders").select("id, user_id, bag_count, scheduled_for, stage").eq("id", orderId).maybeSingle();
  if (!data?.user_id) return null;
  const who = await customerEmail(data.user_id);
  const { data: stop } = await admin.from("stops").select("assigned_driver_id").eq("order_id", orderId).in("kind", ["laundry_pickup", "laundry_return"]).limit(1).maybeSingle();
  let driverName: string | null = null;
  if (stop?.assigned_driver_id) {
    const { data: driver } = await admin.from("profiles").select("full_name").eq("id", stop.assigned_driver_id).maybeSingle();
    driverName = typeof driver?.full_name === "string" ? driver.full_name : null;
  }
  return {
    orderId: data.id,
    userId: data.user_id,
    bagCount: data.bag_count,
    customerEmail: who.email,
    customerName: who.name,
    driverName,
    serviceDate: typeof data.scheduled_for === "string" ? data.scheduled_for.slice(0, 10) : null,
  };
}

async function loadClaim(claimId: string): Promise<NotifyFacts | null> {
  const { data } = await admin.from("claims").select("id, user_id, order_id, issue, details, status").eq("id", claimId).maybeSingle();
  if (!data) return null;
  const who = data.user_id ? await customerEmail(data.user_id) : { email: null, name: null };
  return {
    claimId: data.id,
    orderId: data.order_id,
    userId: data.user_id,
    issue: data.issue,
    details: data.details,
    customerEmail: who.email,
    customerName: who.name,
  };
}

async function scanFeedback(): Promise<ScanHit[]> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const until = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  const { data: orders } = await admin.from("orders").select("id, user_id").eq("stage", "delivered").not("user_id", "is", null).limit(100);
  const hits: ScanHit[] = [];
  for (const order of orders ?? []) {
    const { data: rating } = await admin.from("ratings").select("id").eq("order_id", order.id).maybeSingle();
    if (rating) continue;
    const { data: stop } = await admin.from("stops").select("completed_at").eq("order_id", order.id).eq("kind", "laundry_return").eq("status", "completed").order("completed_at", { ascending: false }).limit(1).maybeSingle();
    const at = typeof stop?.completed_at === "string" ? stop.completed_at : null;
    if (!at || at > until || at < since) continue;
    const facts = await loadOrder(order.id);
    if (!facts) continue;
    hits.push({ request: { event: "laundry.feedback_48h", subjectId: order.id, facts } });
  }
  return hits;
}

async function scanEscalations(): Promise<ScanHit[]> {
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data: claims } = await admin.from("claims").select("id").in("status", ["open", "reviewing"]).lt("created_at", cutoff).limit(50);
  const hits: ScanHit[] = [];
  for (const claim of claims ?? []) {
    const facts = await loadClaim(claim.id);
    if (!facts) continue;
    const request: NotifyRequest = { event: "report.escalated", subjectId: claim.id, facts };
    hits.push({ request });
  }
  return hits;
}

const deps: HandlerDeps = {
  secret: envGet("NOTIFY_FN_SECRET")?.trim() || null,
  now: () => new Date(),
  setting: async () => {
    const { data } = await admin.from("app_settings").select("value").eq("key", "txn_notify").maybeSingle();
    return data?.value ?? null;
  },
  env: envGet,
  isAdmin: async (authorization) => authorizeAdmin(
    authorization,
    async (header) => {
      const caller = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: header } },
        auth: { persistSession: false },
      });
      const { data: { user } } = await caller.auth.getUser();
      return user ? { id: user.id } : null;
    },
    async (userId) => {
      const { data } = await admin.from("profiles").select("is_admin").eq("id", userId).maybeSingle();
      return data?.is_admin === true;
    },
  ),
  pipeline: (flags) => ({
    flags,
    store,
    push: livePushAdapter(),
    email: selectEmailAdapter({ get: envGet }, fetch, deliverSmtp),
    from: emailFromAddress({ get: envGet }),
    escalateTo: escalateAddress({ get: envGet }),
    tokensFor: async (userId) => {
      const { data } = await admin.from("push_tokens").select("token").eq("user_id", userId);
      return (data ?? []).map((row) => row.token).filter((token): token is string => typeof token === "string" && token.length > 0);
    },
    heldFor: async (event, channel, userId) => {
      const { data, error } = await admin.rpc("txn_notice_held", { p_event: event, p_channel: channel, p_user: userId });
      if (error) return "couldn't check whether it was sent";
      return typeof data === "string" ? data : null;
    },
  }),
  loadOrder,
  loadClaim,
  scanFeedback,
  scanEscalations,
};

serve("notify-transactional", async (req) => {
  const limited = await rateLimit(req, "notify-transactional");
  if (limited) return limited;
  return handleRequest(req, deps);
});
