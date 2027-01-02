import {
  describeResponse,
  fnUrl,
  request,
  stripeApi,
  svcHeaders,
  userHeaders,
} from "./lib.mjs";

/**
 * Tamper, unsigned webhook, and saved card checks against the user created in-process
 * by the order flow. Does not read a user json from a secrets directory.
 */
export async function runTamperFlow(ctx) {
  if (!ctx.session?.jwt || !ctx.booking) {
    ctx.assert("tamper flow", false, "not run: sign-in or booking did not succeed");
    return;
  }
  const { env, session } = ctx;
  const user = userHeaders(env, session.jwt);

  const inserted = await request(`${env.url}/rest/v1/orders`, {
    method: "POST",
    headers: { ...user, Prefer: "return=representation" },
    body: {
      user_id: session.id,
      bag_count: 2,
      per_bag_price: 6.5,
      scheduled_for: ctx.booking.slot.starts_at,
      route_id: ctx.booking.slot.route_id,
      address_id: ctx.booking.addressId,
      preferences: {},
    },
  });
  const order = Array.isArray(inserted.body) ? inserted.body[0] : null;
  ctx.assert("insert tamper order", inserted.status === 201 && Boolean(order?.id), describeResponse(inserted));
  if (!order?.id) return;

  const patched = await request(`${env.url}/rest/v1/orders?id=eq.${order.id}`, {
    method: "PATCH",
    headers: { ...user, Prefer: "return=representation" },
    body: { paid: true, amount_cents: 1, payment_status: "charged", stripe_payment_intent_id: "pi_fake" },
  });
  const stored = await request(
    `${env.url}/rest/v1/orders?id=eq.${order.id}&select=paid,amount_cents,payment_status,stripe_payment_intent_id`,
    { headers: svcHeaders(env) },
  );
  const db = Array.isArray(stored.body) ? stored.body[0] : null;
  ctx.assert(
    "tamper patch leaves the database unchanged",
    patched.status === 200 &&
      db?.paid === false &&
      (db?.amount_cents ?? null) === null &&
      db?.payment_status === "unpaid" &&
      (db?.stripe_payment_intent_id ?? null) === null,
    `patch ${describeResponse(patched)} db ${JSON.stringify(db)}`,
  );

  const webhook = await request(fnUrl(env, "stripe-webhook"), {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: env.anon },
    body: '{"type":"payment_intent.succeeded"}',
  });
  ctx.assert("unsigned webhook is rejected", webhook.status === 400, describeResponse(webhook));

  const methods = await request(fnUrl(env, "stripe-payment-methods"), {
    method: "POST",
    headers: user,
    body: { action: "list" },
  });
  ctx.assert(
    "payment methods list",
    methods.status === 200 && methods.body?.ok === true && Array.isArray(methods.body?.cards),
    describeResponse(methods),
  );

  const push = await request(fnUrl(env, "send-push"), {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: env.anon },
    body: {},
  });
  ctx.assert("send-push without the secret is rejected", push.status === 403, describeResponse(push));

  const retired = await request(fnUrl(env, "stripe-charge-bag"), {
    method: "POST",
    headers: user,
    body: {},
  });
  const retiredOk = retired.status === 404 || retired.status === 410;
  ctx.assert(
    "stripe-charge-bag does not charge",
    retiredOk && retired.body?.ok !== true && !retired.body?.paymentIntentId,
    describeResponse(retired),
  );

  // Drop any PaymentIntent the retired endpoint might have created.
  const leaked = retired.body?.paymentIntentId;
  if (typeof leaked === "string" && leaked.startsWith("pi_")) {
    const cancel = await stripeApi(ctx, `/payment_intents/${leaked}/cancel`, { method: "POST" });
    ctx.assert("canceled unexpected charge-bag intent", cancel.status < 300, `status ${cancel.status}`);
  }
}
