import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  runScheduler,
  type B2BAccount,
  type B2BLocation,
  type LaundrySubscription,
  type RecurringOccurrence,
  type SchedulerStore,
  type StripeInvoicePayload,
  type SubscriptionSkip,
  type UsageStatement,
} from "../../../packages/subscriptions/src/index.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function secretsEqual(left: string | null, right: string | undefined): boolean {
  if (!left || !right || left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

async function loadMembers(db: SupabaseClient, subscriptionId: string) {
  const { data } = await db.from("subscription_members").select("user_id, role").eq("subscription_id", subscriptionId);
  return (data ?? []).map((row: { user_id: string; role: "owner" | "member" }) => ({ userId: row.user_id, role: row.role }));
}

function schedulerStore(db: SupabaseClient): SchedulerStore {
  return {
    flagValue: async () => {
      const { data } = await db.from("app_settings").select("value").eq("key", "recurring_subscriptions").maybeSingle();
      return data?.value ?? { enabled: false };
    },
    listActiveSubscriptions: async () => {
      const { data } = await db.from("laundry_subscriptions").select("*").in("status", ["active", "paused"]);
      const rows: LaundrySubscription[] = [];
      for (const row of data ?? []) {
        rows.push({
          id: row.id,
          userId: row.user_id,
          status: row.status,
          cadence: row.cadence,
          pickupWeekday: row.pickup_weekday,
          windowId: row.window_id,
          bagsPerPickup: row.bags_per_pickup,
          addressId: row.address_id ?? "",
          zip: row.zip,
          discount: { percentBps: row.discount_bps, cents: row.discount_cents },
          pausedUntil: row.paused_until,
          anchorDate: row.anchor_date,
          members: await loadMembers(db, row.id),
        });
      }
      return rows;
    },
    listSkips: async () => {
      const { data } = await db.from("subscription_skips").select("subscription_id, pickup_on");
      return (data ?? []).map((row: { subscription_id: string; pickup_on: string }) => ({
        subscriptionId: row.subscription_id,
        pickupOn: row.pickup_on,
      })) as SubscriptionSkip[];
    },
    listAccounts: async () => {
      const { data } = await db.from("b2b_accounts").select("*");
      return (data ?? []).map((row: Record<string, unknown>) => ({
        id: String(row.id),
        ownerUserId: String(row.owner_user_id),
        orgName: String(row.org_name),
        orgType: row.org_type,
        pricingKind: row.pricing_kind,
        perBagCents: row.per_bag_cents as number | null,
        flatMonthlyCents: row.flat_monthly_cents as number | null,
        terms: row.terms,
        stripeCustomerId: (row.stripe_customer_id as string | null) ?? null,
        status: row.status,
      })) as B2BAccount[];
    },
    listLocations: async () => {
      const { data } = await db.from("b2b_locations").select("*");
      return (data ?? []).map((row: Record<string, unknown>) => ({
        id: String(row.id),
        accountId: String(row.account_id),
        label: String(row.label),
        line1: String(row.line1),
        city: String(row.city),
        zip: String(row.zip),
        pickupWeekday: Number(row.pickup_weekday),
        windowId: row.window_id,
        bagsPerPickup: Number(row.bags_per_pickup),
        cadence: row.cadence,
        anchorDate: String(row.anchor_date),
        active: Boolean(row.active),
      })) as B2BLocation[];
    },
    listOccurrences: async () => {
      const { data } = await db.from("recurring_pickup_occurrences").select("*");
      return (data ?? []).map((row: Record<string, unknown>) => ({
        id: String(row.id),
        source: row.source,
        sourceId: String(row.source_id),
        locationId: (row.location_id as string | null) ?? null,
        ownerUserId: String(row.owner_user_id),
        pickupOn: String(row.pickup_on),
        returnOn: String(row.return_on),
        windowId: row.window_id,
        bags: Number(row.bags),
        status: row.status,
        idempotencyKey: String(row.idempotency_key),
      })) as RecurringOccurrence[];
    },
    upsertOccurrences: async (rows) => {
      let written = 0;
      for (const row of rows) {
        const saved = await db.rpc("upsert_recurring_occurrence", {
          p_source: row.source,
          p_source_id: row.sourceId,
          p_location: row.locationId,
          p_owner: row.ownerUserId,
          p_pickup: row.pickupOn,
          p_return: row.returnOn,
          p_window: row.windowId,
          p_bags: row.bags,
          p_key: row.idempotencyKey,
        });
        if (!saved.error) written += 1;
      }
      return written;
    },
    saveInvoice: async (accountId, periodStart, periodEnd, payload: StripeInvoicePayload, statement: UsageStatement) => {
      await db.from("b2b_invoices").upsert({
        account_id: accountId,
        period_start: periodStart,
        period_end: periodEnd,
        terms: payload.metadata.terms,
        amount_cents: payload.amount_cents,
        bags: statement.bags,
        payload,
        statement,
        status: "draft",
      }, { onConflict: "account_id,period_start,period_end" });
    },
  };
}

// Cron-callable. verify_jwt is false. SUBSCRIPTIONS_SCHEDULER_SECRET or the
// service role authenticates the call. Stripe keys are read from the
// environment only when a later invoice send is added; this run stores payloads.
serve("subscriptions-scheduler", async (req) => {
  const limited = await rateLimit(req, "subscriptions-scheduler");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, message: "POST only" }, 405);

  const secret = Deno.env.get("SUBSCRIPTIONS_SCHEDULER_SECRET");
  const header = req.headers.get("x-subscriptions-scheduler-secret");
  const service = (req.headers.get("Authorization") ?? "") === `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`;
  if (!service && !secretsEqual(header, secret)) return json({ ok: false, message: "Forbidden" }, 403);

  const body = await req.json().catch(() => ({})) as { fromDate?: string; horizonDays?: number; billMonth?: boolean };
  const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const result = await runScheduler(schedulerStore(admin), {
    fromDate: typeof body.fromDate === "string" ? body.fromDate : undefined,
    horizonDays: typeof body.horizonDays === "number" ? body.horizonDays : undefined,
    billMonth: body.billMonth,
  });
  return json({ ok: true, ...result, stripe_configured: Boolean((Deno.env.get("STRIPE_SECRET_KEY") ?? "").startsWith("sk_")) });
});
