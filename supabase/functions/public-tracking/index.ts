import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import {
  handlePublicTracking,
  neighborhoodForZip,
  readSigningSecret,
  type TokenRow,
  type TrackingStore,
} from "./handler.ts";
import { stripeConfigured } from "../_shared/clients.ts";
import { linkTipDeps } from "../_shared/linkTipsLive.ts";
import type { LinkTip } from "../../../packages/tracking-link/src/tips.ts";
import type { TrackingKind, TrackingSource } from "../../../packages/tracking-link/src/index.ts";
import { caught, serve } from "../_shared/crash.ts";

const BAG_RANK: Record<string, number> = {
  tagged: 0,
  picked_up: 1,
  at_washhq: 2,
  counted: 3,
  washing: 4,
  ready: 5,
  out_for_delivery: 6,
  delivered: 7,
};

function slowestCustody(rows: { custody: string }[]): string | null {
  if (rows.length === 0) return null;
  return rows.reduce((slow, row) => ((BAG_RANK[row.custody] ?? 99) < (BAG_RANK[slow] ?? 99) ? row.custody : slow), rows[0]!.custody);
}

async function signedPhoto(db: SupabaseClient, path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await db.storage.from("custody-photos").createSignedUrl(path, 120);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

async function sustainabilityFor(db: SupabaseClient, orderId: string) {
  const [{ data: ready }, { data: confirmed }, { data: enabled }, telemetry] = await Promise.all([
    db.rpc("carbon_customer_ready"),
    db.rpc("washhq_confirmed"),
    db.rpc("carbon_telemetry_enabled"),
    db.from("carbon_order_telemetry").select("miles_saved, co2_kg, depot_placeholder").eq("order_id", orderId).eq("depot_placeholder", false).maybeSingle(),
  ]);
  const row = telemetry.data as { miles_saved: number; co2_kg: number; depot_placeholder: boolean } | null;
  return {
    washHqTelemetryPresent: Boolean(row),
    washHqConfirmed: confirmed === true,
    telemetryEnabled: enabled === true,
    depotPlaceholder: confirmed !== true,
    milesSaved: row ? Number(row.miles_saved) : null,
    co2Kg: row ? Number(row.co2_kg) : null,
  };
}

async function driverName(db: SupabaseClient, driverId: string | null | undefined): Promise<string | null> {
  if (!driverId) return null;
  const { data } = await db.from("profiles").select("full_name").eq("id", driverId).maybeSingle();
  return typeof data?.full_name === "string" ? data.full_name : null;
}

function storeFrom(db: SupabaseClient): TrackingStore {
  return {
    async flagEnabled() {
      const { data } = await db.rpc("public_tracking_links_enabled");
      return data === true;
    },
    async allow(tokenHash, ipHash, kind) {
      const { data, error } = await db.rpc("tracking_link_allow", { p_token_hash: tokenHash, p_ip_hash: ipHash, p_kind: kind });
      return !error && data === true;
    },
    async findToken(tokenHash) {
      const { data } = await db.from("order_tracking_tokens").select("id, token_hash, order_id, order_kind, address_scope, expires_at, revoked_at").eq("token_hash", tokenHash).maybeSingle();
      return (data as TokenRow | null) ?? null;
    },
    async markViewed(tokenId) {
      const { data } = await db.from("order_tracking_tokens").select("view_count").eq("id", tokenId).maybeSingle();
      const next = (typeof data?.view_count === "number" ? data.view_count : 0) + 1;
      await db.from("order_tracking_tokens").update({ view_count: next, last_viewed_at: new Date().toISOString() }).eq("id", tokenId);
    },
    async existingFeedback(tokenId) {
      const { data } = await db.from("tracking_link_feedback").select("id").eq("token_id", tokenId).maybeSingle();
      return Boolean(data?.id);
    },
    async tipState(tokenId) {
      const { data, error } = await db.rpc("tracking_tip_state", { p_token: tokenId });
      const t = data as { state: LinkTip["state"]; tip_id?: string; amount_cents?: number; paid_at?: string; ref?: string } | null;
      return error || !t ? { state: "off" } : { state: t.state, tipId: t.tip_id, amountCents: t.amount_cents, paidAt: t.paid_at, ref: t.ref };
    },
    async saveFeedback(input) {
      const { error } = await db.from("tracking_link_feedback").insert({
        token_id: input.tokenId,
        order_id: input.orderId,
        rating: input.rating,
        comment: input.comment,
        support_requested: input.supportRequested,
      });
      if (error) throw new Error("feedback_save_failed");
    },
    async loadSource(row) {
      if (row.order_kind === "laundry") return loadLaundry(db, row.order_id);
      if (row.order_kind === "shop") return loadShop(db, row.order_id);
      return loadRetail(db, row.order_id);
    },
  };
}

async function loadLaundry(db: SupabaseClient, orderId: string): Promise<TrackingSource | null> {
  const { data: order } = await db.from("orders").select("id, user_id, address_id, stage, bag_count, scheduled_for").eq("id", orderId).maybeSingle();
  if (!order) return null;
  const [{ data: profile }, { data: address }, { data: bags }, { data: stops }] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", order.user_id).maybeSingle(),
    order.address_id ? db.from("addresses").select("line1, line2, city, zip").eq("id", order.address_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("bags").select("custody").eq("order_id", orderId),
    db.from("stops").select("kind, status, assigned_driver_id, proof_photo_path, completed_at").eq("order_id", orderId),
  ]);
  const stopRows = (stops ?? []) as { kind: string; status: string; assigned_driver_id: string | null; proof_photo_path: string | null; completed_at: string | null }[];
  const live = stopRows.find((stop) => stop.status === "enroute") ?? stopRows.find((stop) => stop.status === "pending") ?? stopRows.find((stop) => stop.kind === "laundry_return");
  const deliveredStop = stopRows.find((stop) => stop.kind === "laundry_return" && stop.status === "completed");
  const zip = typeof address?.zip === "string" ? address.zip : null;
  const city = typeof address?.city === "string" ? address.city : null;
  return {
    kind: "laundry",
    stage: order.stage,
    customerName: typeof profile?.full_name === "string" ? profile.full_name : null,
    address: {
      line1: typeof address?.line1 === "string" ? address.line1 : null,
      line2: typeof address?.line2 === "string" ? address.line2 : null,
      city,
      zip,
      neighborhood: neighborhoodForZip(zip, city),
    },
    bagCount: typeof order.bag_count === "number" ? order.bag_count : (bags ?? []).length,
    bagCustody: slowestCustody((bags ?? []) as { custody: string }[]),
    driverName: await driverName(db, live?.assigned_driver_id),
    etaStart: typeof order.scheduled_for === "string" ? order.scheduled_for : null,
    etaLabel: typeof order.scheduled_for === "string" ? "Scheduled window" : null,
    proofPhotoUrl: await signedPhoto(db, deliveredStop?.proof_photo_path),
    deliveredAt: deliveredStop?.completed_at ?? null,
    sustainability: await sustainabilityFor(db, orderId),
  };
}

async function loadShop(db: SupabaseClient, orderId: string): Promise<TrackingSource | null> {
  const { data: order } = await db.from("shop_orders").select("id, user_id, state, delivery, line1, line2, city, zip, delivered_at").eq("id", orderId).maybeSingle();
  if (!order) return null;
  const [{ data: profile }, { data: stops }] = await Promise.all([
    order.user_id ? db.from("profiles").select("full_name").eq("id", order.user_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("stops").select("kind, status, assigned_driver_id, proof_photo_path").eq("shop_order_id", orderId),
  ]);
  const stopRows = (stops ?? []) as { kind: string; status: string; assigned_driver_id: string | null; proof_photo_path: string | null }[];
  const dropoff = stopRows.find((stop) => stop.kind === "retail_dropoff");
  return {
    kind: "shop" as TrackingKind,
    shopState: order.state,
    shopDelivery: order.delivery,
    customerName: typeof profile?.full_name === "string" ? profile.full_name : null,
    address: {
      line1: order.line1,
      line2: order.line2,
      city: order.city,
      zip: order.zip,
      neighborhood: neighborhoodForZip(order.zip, order.city),
    },
    driverName: await driverName(db, dropoff?.assigned_driver_id),
    proofPhotoUrl: await signedPhoto(db, dropoff?.proof_photo_path),
    deliveredAt: order.delivered_at,
    sustainability: await sustainabilityFor(db, orderId),
  };
}

async function loadRetail(db: SupabaseClient, orderId: string): Promise<TrackingSource | null> {
  const { data: order } = await db.from("retail_orders").select("id, user_id, status, zip").eq("id", orderId).maybeSingle();
  if (!order) return null;
  const [{ data: profile }, { data: stops }] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", order.user_id).maybeSingle(),
    db.from("stops").select("kind, status, assigned_driver_id, proof_photo_path, address_line").eq("retail_order_id", orderId),
  ]);
  const stopRows = (stops ?? []) as { kind: string; status: string; assigned_driver_id: string | null; proof_photo_path: string | null; address_line: string | null }[];
  const dropoff = stopRows.find((stop) => stop.kind === "retail_dropoff");
  return {
    kind: "retail",
    retailStatus: order.status,
    customerName: typeof profile?.full_name === "string" ? profile.full_name : null,
    address: {
      line1: dropoff?.address_line ?? null,
      city: null,
      zip: order.zip,
      neighborhood: neighborhoodForZip(order.zip, null),
    },
    driverName: await driverName(db, dropoff?.assigned_driver_id),
    proofPhotoUrl: await signedPhoto(db, dropoff?.proof_photo_path),
    sustainability: await sustainabilityFor(db, orderId),
  };
}

serve("public-tracking", async (req) => {
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) {
      return new Response(JSON.stringify({ ok: false, code: "unconfigured", message: "Tracking is not connected." }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    const db = createClient(url, key, { auth: { persistSession: false } });
    return await handlePublicTracking(req, storeFrom(db), {
      signingSecret: readSigningSecret({ TRACKING_LINK_SECRET: Deno.env.get("TRACKING_LINK_SECRET") ?? undefined }),
      tips: stripeConfigured() ? linkTipDeps : null,
    });
  } catch (error) {
    caught(req, error);
    return new Response(JSON.stringify({ ok: false, code: "error", message: "Tracking is unavailable right now." }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
