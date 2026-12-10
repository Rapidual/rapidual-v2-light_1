import {
  anonHeaders,
  describeResponse,
  fnUrl,
  request,
  sleep,
  stripeApi,
  svcHeaders,
  userHeaders,
} from "./lib.mjs";

const BAGS = 3;
/** 3 bags × $6.00 tier (700 − 50 × 2). The client per_bag_price is ignored. */
const AMOUNT_CENTS = 1800;

/**
 * Create a user, schedule an order, save a test card, and charge after the bag count.
 * State stays on ctx for the tamper flow. Nothing is written under a secrets directory.
 */
export async function runOrderFlow(ctx) {
  const { env } = ctx;
  const email = `e2e+${Date.now()}@rapidual-test.example`;
  const password = `${crypto.randomUUID()}Aa1!`;

  const created = await request(`${env.url}/auth/v1/admin/users`, {
    method: "POST",
    headers: svcHeaders(env),
    body: { email, password, email_confirm: true },
  });
  const userId = created.body?.id;
  ctx.assert("create user", created.status === 200 && Boolean(userId), describeResponse(created));
  if (!userId) return;
  ctx.users.push({ id: userId, email, password });

  const signedIn = await request(`${env.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: anonHeaders(env),
    body: { email, password },
  });
  const jwt = signedIn.body?.access_token;
  ctx.assert("sign in", signedIn.status === 200 && Boolean(jwt), `status ${signedIn.status}`);
  if (!jwt) return;
  ctx.session = { id: userId, email, password, jwt };
  const user = userHeaders(env, jwt);

  const profile = await request(
    `${env.url}/rest/v1/profiles?id=eq.${userId}&select=id,is_washhq,is_driver`,
    { headers: svcHeaders(env) },
  );
  const row = Array.isArray(profile.body) ? profile.body[0] : null;
  ctx.assert(
    "profile is not staff",
    profile.status === 200 && row?.id === userId && row.is_washhq === false && row.is_driver === false,
    describeResponse(profile),
  );

  const scheduledFor = new Date(Date.now() + 86_400_000).toISOString();
  const inserted = await request(`${env.url}/rest/v1/orders`, {
    method: "POST",
    headers: { ...user, Prefer: "return=representation" },
    body: {
      user_id: userId,
      bag_count: BAGS,
      per_bag_price: 6,
      scheduled_for: scheduledFor,
      route_id: null,
      address_id: null,
      preferences: {},
      rush: false,
      promo_code: null,
      estimated_bag_count: BAGS,
    },
  });
  const order = Array.isArray(inserted.body) ? inserted.body[0] : null;
  const orderId = order?.id;
  ctx.assert(
    "insert order",
    inserted.status === 201 && Boolean(orderId) && order.paid === false && order.payment_status === "unpaid",
    describeResponse(inserted),
  );
  if (!orderId) return;
  ctx.orderId = orderId;

  await assertPaymentIgnored(ctx, user, orderId, {
    name: "client tamper before payment is ignored",
    paid: false,
    payment_status: "unpaid",
    amount_cents: null,
    stripe_payment_intent_id: null,
  });

  const setup = await request(fnUrl(env, "stripe-setup-laundry"), {
    method: "POST",
    headers: user,
    body: { orderId },
  });
  const setupIntentId = setup.body?.setupIntentId;
  ctx.assert(
    "setup-laundry",
    setup.status === 200 && setup.body?.ok === true && typeof setupIntentId === "string" && setupIntentId.startsWith("seti_"),
    describeResponse(setup),
  );
  if (!setupIntentId) return;

  const confirmed = await stripeApi(ctx, `/setup_intents/${setupIntentId}/confirm`, {
    method: "POST",
    form: { payment_method: "pm_card_visa", return_url: "https://example.com/return" },
  });
  ctx.assert(
    "setup intent confirm",
    confirmed.status === 200 && confirmed.body?.status === "succeeded" && confirmed.body?.livemode === false,
    `status ${confirmed.status} intent ${confirmed.body?.status ?? ""} livemode ${confirmed.body?.livemode}`,
  );

  await waitForOrder(ctx, orderId, (row) => row?.payment_status === "method_saved", 4);
  const confirmAction = await request(fnUrl(env, "stripe-setup-laundry"), {
    method: "POST",
    headers: user,
    body: { orderId, action: "confirm", setupIntentId },
  });
  ctx.assert("setup confirm action", confirmAction.status === 200 && confirmAction.body?.ok === true, describeResponse(confirmAction));
  const saved = await waitForOrder(ctx, orderId, (row) => row?.payment_status === "method_saved", 4);
  ctx.assert(
    "card saved",
    Boolean(saved) && saved.payment_status === "method_saved" && saved.paid === false && Boolean(saved.stripe_payment_method_id),
    saved ? `payment_status ${saved.payment_status} paid ${saved.paid}` : "method was not saved",
  );
  if (!saved?.stripe_payment_method_id) return;

  await assertPaymentIgnored(ctx, user, orderId, {
    name: "client tamper after card save is ignored",
    paid: false,
    payment_status: "method_saved",
    amount_cents: null,
    stripe_payment_intent_id: null,
  });

  const wrongSecret = await request(fnUrl(env, "stripe-record-bag-count"), {
    method: "POST",
    headers: { ...anonHeaders(env), "x-washhq-secret": "wrong" },
    body: { orderId, bagCount: BAGS },
  });
  ctx.assert("bag count rejects a wrong secret", wrongSecret.status === 403, describeResponse(wrongSecret));

  const asCustomer = await request(fnUrl(env, "stripe-record-bag-count"), {
    method: "POST",
    headers: user,
    body: { orderId, bagCount: BAGS },
  });
  ctx.assert("bag count rejects the customer", asCustomer.status === 403, describeResponse(asCustomer));

  const counted = await request(fnUrl(env, "stripe-record-bag-count"), {
    method: "POST",
    headers: { ...anonHeaders(env), "x-washhq-secret": env.washhq },
    body: { orderId, bagCount: BAGS },
  });
  ctx.assert(
    "bag count charges the ladder",
    counted.status === 200 && counted.body?.ok === true && counted.body?.amountCents === AMOUNT_CENTS,
    describeResponse(counted),
  );
  const paymentIntentId = counted.body?.paymentIntentId;
  if (paymentIntentId) ctx.refundIds.push(paymentIntentId);

  const paid = await waitForOrder(
    ctx,
    orderId,
    (row) => row?.paid === true && row?.payment_status === "charged" && row?.amount_cents === AMOUNT_CENTS,
  );
  ctx.assert(
    "webhook marks the order paid",
    Boolean(paid) && paid.paid === true && paid.payment_status === "charged" && paid.amount_cents === AMOUNT_CENTS && paid.bag_count === BAGS,
    paid
      ? `paid ${paid.paid} payment_status ${paid.payment_status} amount_cents ${paid.amount_cents} bag_count ${paid.bag_count}`
      : "order was not marked paid",
  );

  const intentId = paid?.stripe_payment_intent_id || paymentIntentId;
  if (intentId && !ctx.refundIds.includes(intentId)) ctx.refundIds.push(intentId);
  if (!intentId) {
    ctx.assert("payment intent succeeded in test mode", false, "no payment intent id");
  } else {
    const intent = await stripeApi(ctx, `/payment_intents/${intentId}`);
    const events = await stripeApi(
      ctx,
      `/events?limit=10&types[]=${encodeURIComponent("payment_intent.succeeded")}`,
    );
    const mine = (events.body?.data ?? []).find((event) => event.data?.object?.id === intentId);
    const pending = mine ? mine.pending_webhooks : "not-listed";
    ctx.assert(
      "payment intent succeeded in test mode",
      intent.status === 200 && intent.body?.status === "succeeded" && intent.body?.amount === AMOUNT_CENTS && intent.body?.livemode === false && intent.body?.currency === "usd",
      `status ${intent.body?.status} amount ${intent.body?.amount} livemode ${intent.body?.livemode} pending_webhooks ${pending} (other endpoints may stay pending; the order paid state is the assertion)`,
    );
  }

  const recount = await request(fnUrl(env, "stripe-record-bag-count"), {
    method: "POST",
    headers: { ...anonHeaders(env), "x-washhq-secret": env.washhq },
    body: { orderId, bagCount: BAGS },
  });
  ctx.assert(
    "recount is already charged",
    recount.status === 200 && recount.body?.alreadyCharged === true,
    describeResponse(recount),
  );
}

async function assertPaymentIgnored(ctx, user, orderId, expected) {
  const patched = await request(`${ctx.env.url}/rest/v1/orders?id=eq.${orderId}`, {
    method: "PATCH",
    headers: { ...user, Prefer: "return=representation" },
    body: { paid: true, amount_cents: 1, payment_status: "charged", stripe_payment_intent_id: "pi_fake" },
  });
  const stored = await readOrder(ctx, orderId);
  const unchanged =
    stored?.paid === expected.paid &&
    stored?.payment_status === expected.payment_status &&
    (stored?.amount_cents ?? null) === expected.amount_cents &&
    (stored?.stripe_payment_intent_id ?? null) === expected.stripe_payment_intent_id;
  ctx.assert(expected.name, patched.status === 200 && unchanged, `patch ${describeResponse(patched)} db ${JSON.stringify(stored ?? null)}`);
}

async function readOrder(ctx, orderId) {
  const res = await request(
    `${ctx.env.url}/rest/v1/orders?id=eq.${orderId}&select=paid,payment_status,amount_cents,stripe_payment_intent_id,stripe_payment_method_id,bag_count`,
    { headers: svcHeaders(ctx.env) },
  );
  return Array.isArray(res.body) ? res.body[0] : null;
}

async function waitForOrder(ctx, orderId, ready, attempts = 12) {
  let last = null;
  for (let i = 0; i < attempts; i++) {
    last = await readOrder(ctx, orderId);
    if (ready(last)) return last;
    await sleep(2000);
  }
  return ready(last) ? last : null;
}
