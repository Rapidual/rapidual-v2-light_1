import { recordBackendError } from "../_shared/backendErrors.ts";
import { checkoutIntegrityOn, clientMoneyFields } from "../_shared/checkoutIntegrity.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { customerErrorResponse, ensureCustomer, stripe, stripeConfigured, userClient } from "../_shared/clients.ts";
import { rpc } from "../_shared/jobPayments.ts";
import { recordCardFailure, recoveryWhenGuarded, refuseIfCardBlocked, refuseIfGuarded } from "../_shared/paymentGuard.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// Ordering from local stores.
//
//   action "order"    makes the order and a payment that only holds the money, for
//                     exactly the total the shopper saw. The app confirms it, so any
//                     bank check happens while they're there.
//   action "confirm"  asks Stripe whether the hold went through, and tells the stores.
//                     The webhook says the same thing. Whichever is first wins.
//
// The same requestId always gets the same order and the same payment. Prices come
// from the database. Nothing the app says about money is used, except to check that
// the shopper saw the real total.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGES: Record<string, (name: string) => string> = {
  off: () => "Ordering from local stores isn't open yet.",
  area: () => "We don't deliver store orders to this address yet.",
  address: () => "Check the pin on your address first.",
  closed: () => "We're closed today. Your cart will be here tomorrow.",
  gone: () => "Something in your cart isn't for sale anymore.",
  stock: (name) => `There aren't enough of ${name || "one item"} left.`,
  stores: () => "That's too many stores for one trip.",
  far: () => "These stores are too far apart for one trip.",
  store_closed: (name) => `${name || "A store"} is closed or about to close.`,
  hours: () => "Ordering is closed for today. Your cart will be here tomorrow.",
  minimum: () => "Your cart is under the smallest order.",
  price: () => "The total changed. Check it and try again.",
  unpaid: () => "Your last order still needs a payment. Settle that first.",
  deleting: () => "This account is being deleted.",
  items: () => "Something's wrong with this cart. Go back and check it.",
};

serve("shop-checkout", async (req) => {
  const limited = await rateLimit(req, "shop-checkout");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  let orderId = "";
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Payments aren't set up yet" }, 503);
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in to continue" }, 401);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return json({ ok: false, message: "Bad request" }, 400);
    if (await checkoutIntegrityOn()) {
      const money = clientMoneyFields(body);
      if (money.length > 0) return json({ ok: false, code: "client_price_rejected", message: "The server sets the price." }, 400);
    }

    if (body.action === "confirm") {
      orderId = typeof body.orderId === "string" && UUID.test(body.orderId) ? body.orderId : "";
      const intentId = orderId ? await rpc<string | null>("shop_payment_intent", { p_user: user.id, p_order: orderId }) : null;
      if (!intentId) return json({ ok: false, message: "That order is gone" }, 404);
      const pi = await stripe.paymentIntents.retrieve(intentId);
      if (pi.status !== "requires_capture") {
        const recovery = await recoveryWhenGuarded(pi.status, pi.last_payment_error?.code ?? null);
        if (recovery) {
          if (recovery.recover === "use_another_card") await recordCardFailure(user.id, pi.id);
          return json({ ok: false, code: recovery.code, recover: recovery.recover, retryable: recovery.retryable, message: recovery.recover === "complete_authentication" ? "Finish the bank check to hold your card." : "Your card isn't confirmed yet" }, 409);
        }
        return json({ ok: false, code: "no_hold", message: "Your card isn't confirmed yet" }, 409);
      }
      return json({ ok: true, orderId, state: await rpc<string>("shop_hold_placed", { p_intent: pi.id, p_amount: pi.amount }) });
    }
    if (body.action !== "order") return json({ ok: false, message: "Unknown action" }, 400);

    const requestId = String(body.requestId ?? ""), addressId = String(body.addressId ?? "");
    const seenCents = Number(body.seenCents);
    const items = Array.isArray(body.items) ? body.items.slice(0, 51).map((i: { productId?: unknown; qty?: unknown; ifOut?: unknown } | null) => ({ product_id: i?.productId, qty: i?.qty, if_out: i?.ifOut === "swap" ? "swap" : "refund" })) : [];
    if (!UUID.test(requestId) || !UUID.test(addressId) || !Number.isInteger(seenCents) || items.length === 0
      || items.some((i) => typeof i.product_id !== "string" || !UUID.test(i.product_id) || !Number.isInteger(i.qty))) {
      return json({ ok: false, code: "items", message: MESSAGES.items!("") }, 400);
    }
    const blocked = await refuseIfCardBlocked(user.id) ?? await refuseIfGuarded(user.id, "order", requestId);
    if (blocked) return json({ ok: false, code: blocked.code, message: blocked.message }, 429);
    const order = await rpc<{ order_id: string; state: string; payment_id: string; held_cents: number; intent_id: string | null }>("open_shop_order", {
      p_user: user.id, p_address: addressId, p_items: items, p_seen_cents: seenCents, p_request: requestId,
      p_instructions: typeof body.instructions === "string" ? body.instructions.slice(0, 300) : null,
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
        // Hold now. What the stores have decides what's taken.
        capture_method: "manual",
        payment_method_types: ["card"],
        ...(methodId ? { payment_method: methodId } : {}),
        metadata: { kind: "shop_hold", shop_order_id: orderId, user_id: user.id },
        description: "Rapidual local stores",
      }, { idempotencyKey: `shop-hold:${orderId}` });
    if (!order.intent_id) await rpc("attach_shop_payment", { p_payment: order.payment_id, p_intent: intent.id });

    const key = await stripe.ephemeralKeys.create({ customer }, { apiVersion: "2024-06-20" });
    return json({ ok: true, orderId, state: order.state, amountCents: order.held_cents, clientSecret: intent.client_secret, customer, ephemeralKey: key.secret });
  } catch (e) {
    caught(req, e);
    const customerError = customerErrorResponse(e);
    if (customerError) return json({ ok: false, code: customerError.code, message: customerError.message }, customerError.status);
    const hint = (e as { hint?: string | null }).hint ?? "";
    if (Object.hasOwn(MESSAGES, hint)) return json({ ok: false, code: hint, message: MESSAGES[hint]!((e as { details?: string | null }).details ?? "") }, 409);
    await recordBackendError("shop-checkout", e instanceof Error ? e.message : "Error", { orderId }).catch(() => undefined);
    return json({ ok: false, message: "That didn't go through. You weren't charged. Try again." }, 500);
  }
});
