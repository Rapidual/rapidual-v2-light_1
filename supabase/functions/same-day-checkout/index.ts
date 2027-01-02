import { recordBackendError } from "../_shared/backendErrors.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { adminClient, customerErrorResponse, ensureCustomer, stripe, stripeConfigured, userClient } from "../_shared/clients.ts";
import { hostedHubForStops, loadHostedHubs } from "../_shared/hubsHosted.ts";
import { rpc } from "../_shared/jobPayments.ts";
import { refuseIfCardBlocked, refuseIfGuarded } from "../_shared/paymentGuard.ts";
import { pickBranches, pointsFor, routesFor, type Branch } from "../_shared/pickBranch.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { createMatrixGate } from "../_shared/routingMatrix.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";
import { hubPoint, type RoutingStop } from "../../../packages/routing/src/index.ts";
import { caught, serve } from "../_shared/crash.ts";

// Same-day orders from big stores.
//
//   action "quote"  what it costs now, from the branches Routing would send a driver to.
//   action "order"  makes the order, and a payment that only holds the money: the
//                   estimate, delivery, and a buffer. The app confirms the card.
//
// shop-checkout's "confirm" and the Stripe webhook say when the hold went through, as for
// any store order. Ops can't see the order until then. Prices come from the database.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGES: Record<string, (name: string) => string> = {
  off: () => "Same-day stores aren't open yet.",
  area: () => "We don't deliver to this address yet.",
  address: () => "Check the pin on your address first.",
  closed: () => "We're closed today. We'll keep your cart.",
  early: () => "Same-day orders haven't opened yet today.",
  cutoff: () => "It's too late for today. We'll keep your cart.",
  run: () => "That laundry pickup isn't coming up anymore.",
  gone: () => "Something in your cart isn't for sale anymore.",
  qty: (name) => `That's more ${name || "of one thing"} than we can buy at once.`,
  retailers: () => "That's too many stores for one trip.",
  cap: () => "Your cart is over the most we can buy in one order.",
  minimum: () => "Your cart is under the smallest order.",
  branch: () => "No store near you is open for this. Try again tomorrow.",
  price: () => "The total changed. Check it and try again.",
  unpaid: () => "Your last order still needs a payment. Settle that first.",
  deleting: () => "This account is being deleted.",
  items: () => "Something's wrong with this cart. Go back and check it.",
  duplicate_order: () => "That order was just placed. Wait a moment and try again.",
};
interface Candidate { chain_id: string; store_id: string; lat: number; lng: number; door_lat: number; door_lng: number; day: string }
type Item = { item_id: string; qty: number };

/** Where a driver should pick each retailer up, given everything already planned that day. */
async function branchesFor(userId: string, addressId: string, items: Item[], bundle: boolean): Promise<Record<string, string>> {
  const open = await rpc<Candidate[]>("same_day_branches", { p_user: userId, p_address: addressId, p_items: items, p_bundle: bundle }) ?? [];
  const first = open[0];
  if (!first) return {};
  const door = { lat: first.door_lat, lng: first.door_lng };
  const { data: rows } = await adminClient.from("stops")
    .select("id,kind,lat,lng,seq,status,order_id,retail_order_id,shop_order_id,store_id,expected_bag_count,parcel_count,assigned_driver_id")
    .eq("service_date", first.day).in("status", ["pending", "enroute"]).order("seq");
  const planned = (rows ?? []).flatMap((r) => {
    if (r.lat == null || r.lng == null) return [];
    // A stop nobody has yet only matters when it's this door: that's their own laundry.
    if (!r.assigned_driver_id && (Math.abs(r.lat - door.lat) > 0.002 || Math.abs(r.lng - door.lng) > 0.002)) return [];
    const stop: RoutingStop = {
      id: r.id, kind: r.kind, lat: r.lat, lng: r.lng, units: r.expected_bag_count ?? r.parcel_count ?? 1, seq: r.seq, status: r.status,
      orderId: r.order_id ?? undefined, retailOrderId: r.retail_order_id ?? undefined, shopOrderId: r.shop_order_id ?? undefined, storeId: r.store_id ?? undefined,
    };
    return [{ driverId: r.assigned_driver_id as string | null, stop }];
  });
  const hubs = await loadHostedHubs(adminClient);
  const depot = hubPoint(hostedHubForStops(hubs, [door]));
  const routes = routesFor(planned, depot, first.day);
  const branches: Branch[] = open.map((b) => ({ chainId: b.chain_id, storeId: b.store_id, lat: b.lat, lng: b.lng }));
  const gate = createMatrixGate(adminClient), token = Deno.env.get("MAPBOX_SERVER_TOKEN")?.trim() || null;
  const matrices = Object.fromEntries(await Promise.all(routes.map(async (r) => [r.driverId, await gate.matrixFor(pointsFor(r, branches, door), token)] as const)));
  // One retailer with nowhere open leaves it out, and the price says so.
  const chains = [...new Set(branches.map((b) => b.chainId))];
  return pickBranches(chains, branches, door, routes, matrices)?.branches ?? {};
}

serve("same-day-checkout", async (req) => {
  const limited = await rateLimit(req, "same-day-checkout");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  let orderId = "";
  try {
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in to continue" }, 401);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || (body.action !== "quote" && body.action !== "order")) return json({ ok: false, message: "Bad request" }, 400);
    const addressId = String(body.addressId ?? ""), bundle = body.bundle === true;
    const items: Item[] = Array.isArray(body.items) ? body.items.slice(0, 41).map((i: { itemId?: unknown; qty?: unknown } | null) => ({ item_id: String(i?.itemId ?? ""), qty: Number(i?.qty) })) : [];
    if (!UUID.test(addressId) || items.length === 0 || items.length > 40 || items.some((i) => !UUID.test(i.item_id) || !Number.isInteger(i.qty))) return json({ ok: false, code: "items", message: MESSAGES.items!("") }, 400);
    const branches = await branchesFor(user.id, addressId, items, bundle);

    const code = typeof body.code === "string" ? body.code.trim().slice(0, 40) : "";
    const cart = { p_user: user.id, p_address: addressId, p_items: items, p_bundle: bundle, p_branches: branches };
    if (body.action === "quote") return json({ ok: true, quote: await (code ? rpc("quote_same_day_with_code", { ...cart, p_code: code }) : rpc("quote_same_day", cart)) });

    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Payments aren't set up yet" }, 503);
    const requestId = String(body.requestId ?? ""), seenCents = Number(body.seenCents);
    if (!UUID.test(requestId) || !Number.isInteger(seenCents)) return json({ ok: false, code: "items", message: MESSAGES.items!("") }, 400);
    const blocked = await refuseIfCardBlocked(user.id) ?? await refuseIfGuarded(user.id, "order", requestId);
    if (blocked) return json({ ok: false, code: blocked.code, message: blocked.message }, 429);
    const door = (body.door ?? {}) as Record<string, unknown>;
    const words = (v: unknown, most: number) => (typeof v === "string" ? v.slice(0, most) : null);
    const order = await rpc<{ order_id: string; state: string; payment_id: string; held_cents: number; intent_id: string | null }>(code ? "open_same_day_order_with_code" : "open_same_day_order", {
      ...cart, ...(code ? { p_code: code } : {}), p_seen_cents: seenCents, p_request: requestId,
      p_door: { note: words(door.note, 300), gate_code: words(door.gateCode, 40), handoff: words(door.handoff, 10) },
    });
    orderId = order.order_id;
    // A retry after the hold already went through, or after it ended. There's nothing left to pay.
    if (order.state !== "placing") return json({ ok: true, orderId, state: order.state });

    const customer = await ensureCustomer(user.id, user.email ?? undefined);
    let methodId: string | null = null;
    if (typeof body.paymentMethodId === "string" && body.paymentMethodId) {
      const method = await stripe.paymentMethods.retrieve(body.paymentMethodId);
      if (stripeIdOf(method.customer) !== customer) return json({ ok: false, message: "That card isn't on your account" }, 409);
      methodId = method.id;
    }
    const intent = order.intent_id
      ? await stripe.paymentIntents.retrieve(order.intent_id)
      : await stripe.paymentIntents.create({
        amount: order.held_cents,
        currency: "usd",
        customer,
        // Hold now. The receipt decides what's taken.
        capture_method: "manual",
        payment_method_types: ["card"],
        ...(methodId ? { payment_method: methodId } : {}),
        // The same kind as a local store order, so the webhook that's already live knows it.
        metadata: { kind: "shop_hold", shop_order_id: orderId, user_id: user.id, same_day: "true" },
        description: "Rapidual same-day stores",
      }, { idempotencyKey: `shop-hold:${orderId}` });
    // Whether Stripe calls it real money is written down before ops can ever see the order.
    await rpc("mark_shop_money", { p_payment: order.payment_id, p_live: intent.livemode === true });
    if (!order.intent_id) await rpc("attach_shop_payment", { p_payment: order.payment_id, p_intent: intent.id });
    const key = await stripe.ephemeralKeys.create({ customer }, { apiVersion: "2024-06-20" });
    return json({ ok: true, orderId, state: order.state, amountCents: order.held_cents, clientSecret: intent.client_secret, customer, ephemeralKey: key.secret });
  } catch (e) {
    caught(req, e);
    const customerError = customerErrorResponse(e);
    if (customerError) return json({ ok: false, code: customerError.code, message: customerError.message }, customerError.status);
    const hint = (e as { hint?: string | null }).hint ?? "";
    // The database's own words about a code.
    if (hint === "code") return json({ ok: false, code: hint, message: (e as Error).message }, 409);
    if (Object.hasOwn(MESSAGES, hint)) return json({ ok: false, code: hint, message: MESSAGES[hint]!((e as { details?: string | null }).details ?? "") }, 409);
    await recordBackendError("same-day-checkout", e instanceof Error ? e.message : "Error", { orderId }).catch(() => undefined);
    return json({ ok: false, message: "That didn't go through. You weren't charged. Try again." }, 500);
  }
});
