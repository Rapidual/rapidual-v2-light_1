import { priceCartLines, type CartRequestLine, type PricedCartLine } from "../../../packages/utils/src/billing.ts";
import {
  classifyClaimError,
  readCheckoutAttemptFlag,
  cartCheckoutHttpBody,
  decideCheckoutAttempt,
  parseCheckoutAttemptId,
  paymentIntentForCheckoutAttempt,
  runCartCheckout,
  type CartCheckoutIo,
  type CanceledPaymentNote,
  type CheckoutOrder,
} from "../../../packages/utils/src/cartCheckout.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { stripe, userClient, ensureCustomer, adminClient, stripeConfigured, customerErrorResponse } from "../_shared/clients.ts";
import { checkoutIntegrityOn, clientMoneyFields } from "../_shared/checkoutIntegrity.ts";
import { refuseIfDeletionPending } from "../_shared/deletionPending.ts";
import { refuseIfCardBlocked, refuseIfGuarded } from "../_shared/paymentGuard.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

// One checkoutAttemptId, one retail order, one PaymentIntent. The id is a
// UUID the client creates once and sends again on every retry. Build 6 omits
// it. REQUIRE_CHECKOUT_ATTEMPT_ID is read on every request.
// 1 or true requires the UUID. 0, false, or unset derives a key.
// Any other value is a misconfiguration: it is logged, written to
// private.backend_errors, and the request is 500.
// While it is off, a missing id is derived inside claim_retail_checkout as
// drv:<sha256> (user, cart, route, and the last terminal or expired order).
// That string is the unique key. The Stripe key is cart-<user>-<attempt>.
// Remove the compat path on 2027-02-01. A malformed id is always 400.
// Each derived call is counted in private.legacy_checkout_uses.
const checkoutFlagAtBoot = readCheckoutAttemptFlag(Deno.env.get("REQUIRE_CHECKOUT_ATTEMPT_ID"));
if (!checkoutFlagAtBoot.ok) console.error(checkoutFlagAtBoot.message);

Deno.serve(async (req) => {
  const limited = await rateLimit(req, "stripe-charge-cart");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" });

    const body = await req.json() as { items?: CartRequestLine[]; routeId?: string; checkoutAttemptId?: unknown };
    if (await checkoutIntegrityOn()) {
      const money = clientMoneyFields(body as Record<string, unknown>);
      if (money.length > 0) return json({ ok: false, code: "client_price_rejected", message: "The server sets the price." }, 400);
    }
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
    const checkoutFlag = readCheckoutAttemptFlag(Deno.env.get("REQUIRE_CHECKOUT_ATTEMPT_ID"));
    if (!checkoutFlag.ok) {
      console.error(checkoutFlag.message);
      try {
        await recordBackendError("stripe-charge-cart", checkoutFlag.message, {
          flag: "REQUIRE_CHECKOUT_ATTEMPT_ID",
        });
      } catch (error) {
        console.error("checkout flag was not recorded", error);
      }
      return json({ ok: false, code: "checkout_flag_invalid", message: "Checkout is misconfigured." }, 500);
    }
    const decision = decideCheckoutAttempt(
      parseCheckoutAttemptId(body.checkoutAttemptId, req.headers.get("Idempotency-Key")),
      checkoutFlag.required,
    );
    if (!decision.ok) return json({ ok: false, code: decision.code, message: decision.message }, 400);

    const items = body.items;
    const ids = [...new Set((items ?? []).map((l) => l?.productId).filter((id): id is string => typeof id === "string" && id.length > 0))];
    const { data: products, error: catalogError } = ids.length
      ? await adminClient.from("retail_products").select("id, retailer_id, name, unit_price_cents, active").in("id", ids)
      : { data: [], error: null };
    if (catalogError) return json({ ok: false, message: "Could not load prices" }, 500);

    const priced = priceCartLines(items, (products ?? []).map((p) => ({
      id: p.id as string,
      retailerId: p.retailer_id as string,
      name: p.name as string,
      unitPriceCents: p.unit_price_cents as number,
      active: p.active !== false,
    })));
    if (!priced.ok) return json({ ok: false, message: priced.message }, 400);

    const pending = await refuseIfDeletionPending(user.id);
    if (pending) return pending;

    const attemptDetail = decision.mode === "client" ? decision.id : `cart:${user.id}:${[...ids].sort().join(",")}`;
    const blocked = await refuseIfCardBlocked(user.id) ?? await refuseIfGuarded(user.id, "order", attemptDetail);
    if (blocked) return json({ ok: false, code: blocked.code, message: blocked.message }, 429);

    const customer = await ensureCustomer(user.id, user.email ?? undefined);
    const routeId = typeof body.routeId === "string" ? body.routeId : null;
    const result = await runCartCheckout({
      userId: user.id,
      attemptId: decision.mode === "client" ? decision.id : null,
      customerId: customer,
      routeId,
      subtotalCents: priced.subtotalCents,
      items: priced.items,
    }, checkoutIo(user.id, customer));

    return json(cartCheckoutHttpBody(result), result.status);
  } catch (e) {
    const customerError = customerErrorResponse(e);
    if (customerError) return json({ ok: false, code: customerError.code, message: customerError.message }, customerError.status);
    return json({ ok: false, message: e instanceof Error ? e.message : "Error" }, 500);
  }
});

function checkoutIo(userId: string, customerId: string): CartCheckoutIo {
  return {
    async claim(input: {
      userId: string;
      attemptId: string | null;
      routeId: string | null;
      subtotalCents: number;
      fingerprint: string;
      items: PricedCartLine[];
    }) {
      const { data, error } = await adminClient.rpc("claim_retail_checkout", {
        p_user: input.userId,
        p_attempt: input.attemptId,
        p_route: input.routeId,
        p_subtotal: input.subtotalCents,
        p_fingerprint: input.fingerprint,
        p_items: input.items.map((line) => ({
          product_id: line.productId,
          retailer_id: line.retailerId,
          name: line.name,
          qty: line.qty,
          unit_price_cents: line.unitPriceCents,
        })),
      });
      if (error) {
        const kind = classifyClaimError(error.code);
        const message = error.message || "checkout claim failed";
        if (kind === "conflict") return { outcome: "conflict" as const };
        if (kind === "route_invalid") return { outcome: "route_invalid" as const };
        if (kind === "unavailable") return { outcome: "unavailable" as const, message };
        return { outcome: "failed" as const, message };
      }
      if (!data || typeof data !== "object") return { outcome: "failed" as const, message: "checkout claim returned nothing" };
      const row = data as {
        outcome?: string;
        order_id?: string;
        status?: string;
        subtotal_cents?: number;
        stripe_payment_intent_id?: string | null;
        checkout_pi_attempt?: number;
        attempt_id?: string;
        route_id?: string | null;
      };
      if (row.outcome === "conflict") return { outcome: "conflict" as const };
      if (row.outcome === "route_invalid") return { outcome: "route_invalid" as const };
      if (row.outcome === "invalid") return { outcome: "invalid" as const };
      if (row.outcome !== "created" && row.outcome !== "existing") {
        return { outcome: "failed" as const, message: "checkout claim returned an unknown result" };
      }
      const outcome: "created" | "existing" = row.outcome === "created" ? "created" : "existing";
      return { outcome, order: readOrder(row, input.attemptId) };
    },
    async createPaymentIntent(input: {
      amount: number;
      customerId: string;
      metadata: Record<string, string>;
      idempotencyKey: string;
    }) {
      const pi = await stripe.paymentIntents.create({
        amount: input.amount,
        currency: "usd",
        customer: input.customerId,
        metadata: input.metadata,
        automatic_payment_methods: { enabled: true },
      }, { idempotencyKey: input.idempotencyKey });
      return { id: pi.id, clientSecret: pi.client_secret, status: pi.status, amount: pi.amount };
    },
    async retrievePaymentIntent(id: string) {
      const pi = await stripe.paymentIntents.retrieve(id);
      return { id: pi.id, clientSecret: pi.client_secret, status: pi.status, amount: pi.amount };
    },
    async findPaymentIntent(idempotencyKey: string) {
      try {
        // List, not Search. Search can lag behind a PaymentIntent created moments ago.
        let startingAfter: string | undefined;
        for (let page = 0; page < 5; page += 1) {
          const listed = await stripe.paymentIntents.list({
            customer: customerId,
            limit: 100,
            ...(startingAfter ? { starting_after: startingAfter } : {}),
          });
          const pi = paymentIntentForCheckoutAttempt(listed.data, idempotencyKey);
          if (pi) return { id: pi.id, clientSecret: pi.client_secret, status: pi.status, amount: pi.amount };
          const last = listed.data[listed.data.length - 1];
          if (!listed.has_more || !last) return null;
          startingAfter = last.id;
        }
        return null;
      } catch (error) {
        console.error("checkout orphan lookup failed", error);
        return null;
      }
    },
    async linkPaymentIntent(orderId: string, paymentIntentId: string) {
      const { data, error } = await adminClient.rpc("attach_retail_payment_intent", {
        p_order: orderId,
        p_user: userId,
        p_intent: paymentIntentId,
      });
      if (error) return { error: error.message };
      if (data !== true) return { error: "payment was not linked" };
      return { error: null };
    },
    async readCheckout(orderId: string) {
      const { data, error } = await adminClient.from("retail_orders")
        .select("id, status, subtotal_cents, stripe_payment_intent_id, checkout_pi_attempt, checkout_attempt_id, route_id")
        .eq("id", orderId)
        .maybeSingle();
      if (error || !data) return null;
      return readOrder({
        order_id: data.id as string,
        status: data.status as string,
        subtotal_cents: data.subtotal_cents as number,
        stripe_payment_intent_id: data.stripe_payment_intent_id as string | null,
        checkout_pi_attempt: data.checkout_pi_attempt as number,
        attempt_id: data.checkout_attempt_id as string,
        route_id: data.route_id as string | null,
      });
    },
    async noteCanceledPaymentIntent(orderId: string, expectedPaymentIntentId: string, expectedAttempt: number): Promise<CanceledPaymentNote> {
      const { data, error } = await adminClient.rpc("note_canceled_retail_payment", {
        p_order: orderId,
        p_user: userId,
        p_expected: expectedPaymentIntentId,
        p_expected_attempt: expectedAttempt,
      });
      if (error || !data || typeof data !== "object") return { recorded: false };
      const row = data as { cleared?: boolean; payment_intent_id?: string | null; pi_attempt?: number; terminal?: boolean };
      const piAttempt = typeof row.pi_attempt === "number" ? row.pi_attempt : 0;
      if (row.cleared === true) return { recorded: true, cleared: true, piAttempt };
      return {
        recorded: true,
        cleared: false,
        paymentIntentId: typeof row.payment_intent_id === "string" ? row.payment_intent_id : null,
        piAttempt,
        terminal: row.terminal === true,
      };
    },
    async cancelPaymentIntent(id: string) {
      const canceled = await stripe.paymentIntents.cancel(id);
      if (canceled.status !== "canceled") {
        await recordBackendError("stripe-charge-cart", `cancel returned ${canceled.status}`, {
          order_user_id: userId,
          payment_intent_id: id,
          cancel_status: canceled.status,
        });
      }
      return { status: canceled.status };
    },
    async recordError(message: string, context: Record<string, string>) {
      await recordBackendError("stripe-charge-cart", message, context);
    },
  };
}

function readOrder(row: {
  order_id?: string;
  status?: string;
  subtotal_cents?: number;
  stripe_payment_intent_id?: string | null;
  checkout_pi_attempt?: number;
  attempt_id?: string;
  route_id?: string | null;
}, fallbackAttempt: string | null = null): CheckoutOrder {
  return {
    id: row.order_id ?? "",
    status: row.status ?? "pending_payment",
    subtotalCents: row.subtotal_cents ?? 0,
    paymentIntentId: row.stripe_payment_intent_id ?? null,
    piAttempt: row.checkout_pi_attempt ?? 1,
    attemptId: row.attempt_id || fallbackAttempt || "",
    routeId: row.route_id ?? null,
  };
}
