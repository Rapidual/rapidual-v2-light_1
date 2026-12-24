import {
  anonHeaders,
  describeResponse,
  fnUrl,
  request,
  stripeApi,
  svcHeaders,
  userHeaders,
} from "./lib.mjs";

/**
 * Tamper, unsigned webhook, and cart checks against the user created in-process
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

  const products = await request(
    `${env.url}/rest/v1/retail_products?id=eq.wm1&select=id,unit_price_cents`,
    { headers: svcHeaders(env) },
  );
  const milk = Array.isArray(products.body) ? products.body[0] : null;
  ctx.assert(
    "catalog price for wm1",
    products.status === 200 && milk?.unit_price_cents === 348,
    describeResponse(products),
  );
  if (milk?.unit_price_cents !== 348) return;

  const checkoutAttemptId = "11111111-1111-4111-8111-111111111111";
  const legacyBody = { items: [{ productId: "wm1", qty: 1 }] };
  const legacy = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: user,
    body: legacyBody,
  });
  const legacyRetry = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: user,
    body: legacyBody,
  });
  ctx.assert(
    "missing checkoutAttemptId is one charge",
    legacy.status === 200 && legacyRetry.status === 200
      && legacy.body?.retailOrderId
      && legacy.body.retailOrderId === legacyRetry.body?.retailOrderId,
    describeResponse(legacyRetry),
  );
  if (legacy.body?.retailOrderId) {
    const legacyRow = await request(
      `${env.url}/rest/v1/retail_orders?id=eq.${legacy.body.retailOrderId}&select=stripe_payment_intent_id`,
      { headers: svcHeaders(env) },
    );
    const legacyPi = Array.isArray(legacyRow.body) ? legacyRow.body[0]?.stripe_payment_intent_id : null;
    if (legacyPi) ctx.cancelIds.push(legacyPi);
  }

  const cart = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: user,
    body: { checkoutAttemptId, items: [{ productId: "wm1", qty: 2, unitPriceCents: 1, price: 0.01 }] },
  });
  const expectedCents = 348 * 2;
  ctx.assert(
    "cart ignores the client price",
    cart.status === 200 && cart.body?.ok === true && cart.body?.amountCents === expectedCents,
    describeResponse(cart),
  );
  if (cart.body?.retailOrderId) {
    const retail = await request(
      `${env.url}/rest/v1/retail_orders?id=eq.${cart.body.retailOrderId}&select=subtotal_cents,stripe_payment_intent_id`,
      { headers: svcHeaders(env) },
    );
    const retailRow = Array.isArray(retail.body) ? retail.body[0] : null;
    ctx.assert(
      "retail order stores the catalog subtotal",
      retail.status === 200 && retailRow?.subtotal_cents === expectedCents,
      describeResponse(retail),
    );
    if (retailRow?.stripe_payment_intent_id) ctx.cancelIds.push(retailRow.stripe_payment_intent_id);
    const replay = await request(fnUrl(env, "stripe-charge-cart"), {
      method: "POST",
      headers: user,
      body: { checkoutAttemptId, items: [{ productId: "wm1", qty: 2, unitPriceCents: 1 }] },
    });
    ctx.assert(
      "cart retry reuses the order",
      replay.status === 200 && replay.body?.retailOrderId === cart.body.retailOrderId,
      describeResponse(replay),
    );
  } else if (cart.status === 200) {
    ctx.assert("retail order stores the catalog subtotal", false, "no retailOrderId");
  }

  const conflictId = "33333333-3333-4333-8333-333333333333";
  const conflictFirst = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: user,
    body: { checkoutAttemptId: conflictId, items: [{ productId: "wm1", qty: 1 }] },
  });
  const conflict = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: user,
    body: { checkoutAttemptId: conflictId, items: [{ productId: "wm1", qty: 2 }] },
  });
  ctx.assert(
    "same checkout id with a different cart is 409",
    conflictFirst.status === 200
      && conflict.status === 409
      && conflict.body?.code === "checkout_conflict"
      && !Object.prototype.hasOwnProperty.call(conflict.body ?? {}, "clientSecret"),
    describeResponse(conflict),
  );
  if (conflictFirst.body?.retailOrderId) {
    const conflictRow = await request(
      `${env.url}/rest/v1/retail_orders?id=eq.${conflictFirst.body.retailOrderId}&select=stripe_payment_intent_id`,
      { headers: svcHeaders(env) },
    );
    const conflictPi = Array.isArray(conflictRow.body) ? conflictRow.body[0]?.stripe_payment_intent_id : null;
    if (conflictPi) ctx.cancelIds.push(conflictPi);
  }

  const concurrentId = "44444444-4444-4444-8444-444444444444";
  const concurrentBody = { checkoutAttemptId: concurrentId, items: [{ productId: "wm1", qty: 1 }] };
  const [concurrentA, concurrentB] = await Promise.all([
    request(fnUrl(env, "stripe-charge-cart"), { method: "POST", headers: user, body: concurrentBody }),
    request(fnUrl(env, "stripe-charge-cart"), { method: "POST", headers: user, body: concurrentBody }),
  ]);
  ctx.assert(
    "concurrent checkout of one id is one order",
    concurrentA.status === 200 && concurrentB.status === 200
      && concurrentA.body?.retailOrderId
      && concurrentA.body.retailOrderId === concurrentB.body?.retailOrderId,
    describeResponse(concurrentB),
  );
  if (concurrentA.body?.retailOrderId) {
    const concurrentRow = await request(
      `${env.url}/rest/v1/retail_orders?id=eq.${concurrentA.body.retailOrderId}&select=stripe_payment_intent_id`,
      { headers: svcHeaders(env) },
    );
    const concurrentPi = Array.isArray(concurrentRow.body) ? concurrentRow.body[0]?.stripe_payment_intent_id : null;
    if (concurrentPi) ctx.cancelIds.push(concurrentPi);
  }

  const paidId = "55555555-5555-4555-8555-555555555555";
  const paidFirst = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: { ...user, "Idempotency-Key": paidId },
    body: { checkoutAttemptId: paidId, items: [{ productId: "wm1", qty: 1 }] },
  });
  if (paidFirst.status === 200 && paidFirst.body?.retailOrderId) {
    const marked = await request(`${env.url}/rest/v1/retail_orders?id=eq.${paidFirst.body.retailOrderId}`, {
      method: "PATCH",
      headers: { ...svcHeaders(env), Prefer: "return=minimal" },
      body: { status: "paid" },
    });
    const paidAgain = await request(fnUrl(env, "stripe-charge-cart"), {
      method: "POST",
      headers: { ...user, "Idempotency-Key": paidId },
      body: { checkoutAttemptId: paidId, items: [{ productId: "wm1", qty: 1 }] },
    });
    ctx.assert(
      "already paid returns the order id and no client secret",
      marked.status < 300
        && paidAgain.status === 409
        && paidAgain.body?.code === "already_paid"
        && paidAgain.body?.retailOrderId === paidFirst.body.retailOrderId
        && !Object.prototype.hasOwnProperty.call(paidAgain.body, "clientSecret"),
      describeResponse(paidAgain),
    );
    const paidRow = await request(
      `${env.url}/rest/v1/retail_orders?id=eq.${paidFirst.body.retailOrderId}&select=stripe_payment_intent_id`,
      { headers: svcHeaders(env) },
    );
    const paidPi = Array.isArray(paidRow.body) ? paidRow.body[0]?.stripe_payment_intent_id : null;
    if (paidPi) ctx.cancelIds.push(paidPi);
  } else if (paidFirst.status === 200) {
    ctx.assert("already paid returns the order id and no client secret", false, "no retailOrderId");
  }

  const mismatchBodyId = "66666666-6666-4666-8666-666666666666";
  const mismatchHeaderId = "77777777-7777-4777-8777-777777777777";
  const mismatch = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: { ...user, "Idempotency-Key": mismatchHeaderId },
    body: { checkoutAttemptId: mismatchBodyId, items: [{ productId: "wm1", qty: 1 }] },
  });
  ctx.assert(
    "different Idempotency-Key and checkoutAttemptId is 400",
    mismatch.status === 400 && mismatch.body?.code === "idempotency_key_mismatch",
    describeResponse(mismatch),
  );

  const requireFlag = (process.env.REQUIRE_CHECKOUT_ATTEMPT_ID ?? "").trim().toLowerCase();
  if (requireFlag === "1" || requireFlag === "true") {
    const missing = await request(fnUrl(env, "stripe-charge-cart"), {
      method: "POST",
      headers: user,
      body: { items: [{ productId: "wm1", qty: 1 }] },
    });
    ctx.assert(
      "flag on rejects a missing checkoutAttemptId",
      missing.status === 400 && missing.body?.code === "idempotency_key_required",
      describeResponse(missing),
    );
  }

  const unknown = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: user,
    body: { checkoutAttemptId: "22222222-2222-4222-8222-222222222222", items: [{ productId: "nonexistent", qty: 1, unitPriceCents: 1 }] },
  });
  ctx.assert("unknown product is rejected", unknown.status === 400, describeResponse(unknown));

  const noAuth = await request(fnUrl(env, "stripe-charge-cart"), {
    method: "POST",
    headers: anonHeaders(env),
    body: { items: [{ productId: "wm1", qty: 1 }] },
  });
  ctx.assert("cart without a session is rejected", noAuth.status === 401, describeResponse(noAuth));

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
