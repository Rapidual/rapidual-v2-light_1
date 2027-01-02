import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  handleManagerAction,
  type B2BAccount,
  type B2BLocation,
  type LaundrySubscription,
  type LedgerState,
  type ManagerStore,
  type SubscriptionSkip,
} from "../../../packages/subscriptions/src/index.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

function asDiscount(row: { discount_bps: number; discount_cents: number }) {
  return { percentBps: row.discount_bps, cents: row.discount_cents };
}

async function loadMembers(db: SupabaseClient, subscriptionId: string) {
  const { data } = await db.from("subscription_members").select("user_id, role").eq("subscription_id", subscriptionId);
  return (data ?? []).map((row: { user_id: string; role: "owner" | "member" }) => ({ userId: row.user_id, role: row.role }));
}

function toSubscription(row: Record<string, unknown>, members: LaundrySubscription["members"]): LaundrySubscription {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    status: row.status as LaundrySubscription["status"],
    cadence: row.cadence as LaundrySubscription["cadence"],
    pickupWeekday: Number(row.pickup_weekday),
    windowId: row.window_id as LaundrySubscription["windowId"],
    bagsPerPickup: Number(row.bags_per_pickup),
    addressId: String(row.address_id ?? ""),
    zip: String(row.zip),
    discount: asDiscount({ discount_bps: Number(row.discount_bps ?? 0), discount_cents: Number(row.discount_cents ?? 0) }),
    pausedUntil: (row.paused_until as string | null) ?? null,
    anchorDate: String(row.anchor_date),
    members,
  };
}

function supabaseStore(db: SupabaseClient): ManagerStore {
  return {
    flagValue: async () => {
      const { data } = await db.from("app_settings").select("value").eq("key", "recurring_subscriptions").maybeSingle();
      return data?.value ?? { enabled: false };
    },
    getSubscription: async (id) => {
      const { data } = await db.from("laundry_subscriptions").select("*").eq("id", id).maybeSingle();
      if (!data) return null;
      return toSubscription(data as Record<string, unknown>, await loadMembers(db, id));
    },
    listSubscriptionsForUser: async (userId) => {
      const { data: owned } = await db.from("laundry_subscriptions").select("*").eq("user_id", userId);
      const { data: memberRows } = await db.from("subscription_members").select("subscription_id").eq("user_id", userId);
      const ids = new Set([
        ...(owned ?? []).map((row: { id: string }) => row.id),
        ...(memberRows ?? []).map((row: { subscription_id: string }) => row.subscription_id),
      ]);
      const out: LaundrySubscription[] = [];
      for (const id of ids) {
        const { data } = await db.from("laundry_subscriptions").select("*").eq("id", id).maybeSingle();
        if (data) out.push(toSubscription(data as Record<string, unknown>, await loadMembers(db, id)));
      }
      return out;
    },
    saveSubscription: async (row) => {
      await db.from("laundry_subscriptions").upsert({
        id: row.id,
        user_id: row.userId,
        status: row.status,
        cadence: row.cadence,
        pickup_weekday: row.pickupWeekday,
        window_id: row.windowId,
        bags_per_pickup: row.bagsPerPickup,
        address_id: row.addressId || null,
        zip: row.zip,
        discount_bps: row.discount.percentBps ?? 0,
        discount_cents: row.discount.cents ?? 0,
        paused_until: row.pausedUntil,
        anchor_date: row.anchorDate,
        updated_at: new Date().toISOString(),
      });
      await db.from("subscription_members").delete().eq("subscription_id", row.id);
      if (row.members.length > 0) {
        await db.from("subscription_members").insert(row.members.map((member) => ({
          subscription_id: row.id,
          user_id: member.userId,
          role: member.role,
        })));
      }
    },
    listSkips: async (subscriptionId) => {
      const { data } = await db.from("subscription_skips").select("subscription_id, pickup_on").eq("subscription_id", subscriptionId);
      return (data ?? []).map((row: { subscription_id: string; pickup_on: string }) => ({
        subscriptionId: row.subscription_id,
        pickupOn: row.pickup_on,
      })) as SubscriptionSkip[];
    },
    saveSkip: async (skip) => {
      await db.from("subscription_skips").upsert({
        subscription_id: skip.subscriptionId,
        pickup_on: skip.pickupOn,
      }, { onConflict: "subscription_id,pickup_on" });
    },
    getBundle: async (id) => {
      const { data } = await db.from("prepaid_bag_bundles").select("*").eq("id", id).maybeSingle();
      if (!data) return null;
      const { data: entries } = await db.from("prepaid_bag_ledger").select("*").eq("bundle_id", id).order("created_at");
      const state: LedgerState = {
        bundle: {
          id: data.id,
          userId: data.user_id,
          bagsPurchased: data.bags_purchased,
          bagsRemaining: data.bags_remaining,
          priceCents: data.price_cents,
          expiresOn: data.expires_on,
        },
        entries: (entries ?? []).map((entry: Record<string, unknown>) => ({
          id: String(entry.id),
          bundleId: String(entry.bundle_id),
          userId: String(entry.user_id),
          kind: entry.kind as LedgerState["entries"][number]["kind"],
          bagsDelta: Number(entry.bags_delta),
          remainingAfter: Number(entry.remaining_after),
          idempotencyKey: String(entry.idempotency_key),
          occurrenceId: (entry.occurrence_id as string | null) ?? null,
        })),
      };
      return state;
    },
    saveBundle: async (state) => {
      await db.from("prepaid_bag_bundles").upsert({
        id: state.bundle.id,
        user_id: state.bundle.userId,
        bags_purchased: state.bundle.bagsPurchased,
        bags_remaining: state.bundle.bagsRemaining,
        price_cents: state.bundle.priceCents,
        expires_on: state.bundle.expiresOn,
      });
      for (const entry of state.entries) {
        await db.from("prepaid_bag_ledger").upsert({
          id: entry.id,
          bundle_id: entry.bundleId,
          user_id: entry.userId,
          kind: entry.kind,
          bags_delta: entry.bagsDelta,
          remaining_after: entry.remainingAfter,
          idempotency_key: entry.idempotencyKey,
          occurrence_id: entry.occurrenceId ?? null,
        }, { onConflict: "bundle_id,idempotency_key" });
      }
    },
    getAccount: async (id) => {
      const { data } = await db.from("b2b_accounts").select("*").eq("id", id).maybeSingle();
      if (!data) return null;
      return {
        id: data.id,
        ownerUserId: data.owner_user_id,
        orgName: data.org_name,
        orgType: data.org_type,
        pricingKind: data.pricing_kind,
        perBagCents: data.per_bag_cents,
        flatMonthlyCents: data.flat_monthly_cents,
        terms: data.terms,
        stripeCustomerId: data.stripe_customer_id,
        status: data.status,
      } as B2BAccount;
    },
    saveAccount: async (account) => {
      await db.from("b2b_accounts").upsert({
        id: account.id,
        owner_user_id: account.ownerUserId,
        org_name: account.orgName,
        org_type: account.orgType,
        pricing_kind: account.pricingKind,
        per_bag_cents: account.perBagCents,
        flat_monthly_cents: account.flatMonthlyCents,
        terms: account.terms,
        stripe_customer_id: account.stripeCustomerId,
        status: account.status,
        updated_at: new Date().toISOString(),
      });
    },
    listLocations: async (accountId) => {
      const { data } = await db.from("b2b_locations").select("*").eq("account_id", accountId);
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
    saveLocation: async (location) => {
      await db.from("b2b_locations").upsert({
        id: location.id,
        account_id: location.accountId,
        label: location.label,
        line1: location.line1,
        city: location.city,
        zip: location.zip,
        pickup_weekday: location.pickupWeekday,
        window_id: location.windowId,
        bags_per_pickup: location.bagsPerPickup,
        cadence: location.cadence,
        anchor_date: location.anchorDate,
        active: location.active,
      });
    },
  };
}

serve("subscriptions-manager", async (req) => {
  const limited = await rateLimit(req, "subscriptions-manager");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, message: "POST only" }, 405);
  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const userDb = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false },
    });
    const token = authorization.replace(/^Bearer\s+/i, "");
    const { data: { user } } = await userDb.auth.getUser(token);
    if (!user) return json({ ok: false, code: "unauthorized", message: "Sign in to continue" }, 401);

    const admin = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body.action !== "string") return json({ ok: false, code: "bad_request", message: "action is required" }, 400);

    if (body.action === "redeem_bundle" && typeof body.bundleId === "string" && typeof body.idempotencyKey === "string") {
      const flag = await admin.from("app_settings").select("value").eq("key", "recurring_subscriptions").maybeSingle();
      const enabled = (flag.data?.value as { enabled?: boolean } | null)?.enabled === true;
      if (!enabled) return json({ ok: false, code: "off", message: "Recurring laundry isn't open yet." }, 409);
      const bundle = await admin.from("prepaid_bag_bundles").select("user_id").eq("id", body.bundleId).maybeSingle();
      if (!bundle.data || bundle.data.user_id !== user.id) {
        return json({ ok: false, code: "not_found", message: "That prepaid bundle isn't on this account." }, 404);
      }
      const redeemed = await admin.rpc("redeem_prepaid_bags", {
        p_bundle: body.bundleId,
        p_bags: Number(body.bags),
        p_idempotency: body.idempotencyKey,
        p_occurrence: typeof body.occurrenceId === "string" ? body.occurrenceId : null,
      });
      if (redeemed.error) return json({ ok: false, code: "unavailable", message: "Could not redeem bags right now" }, 500);
      return json(redeemed.data);
    }

    const result = await handleManagerAction(supabaseStore(admin), {
      action: body.action,
      userId: user.id,
      body,
    });
    if (!result.ok) {
      const status = result.code === "off" ? 409 : result.code === "not_found" ? 404 : result.code === "forbidden" ? 403 : 400;
      return json(result, status);
    }
    return json(result);
  } catch (error) {
    caught(req, error);
    console.error("subscriptions-manager failed", error instanceof Error ? error.message : "unknown");
    return json({ ok: false, code: "unavailable", message: "Could not update subscriptions right now" }, 500);
  }
});
