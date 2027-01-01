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

const BAGS_DEFAULT = 3;

/** Throwaway auth user. Role flags are set later with the service role. */
export async function createUser(ctx, label) {
  const { env } = ctx;
  const email = `e2e+${label}+${Date.now()}+${crypto.randomUUID().slice(0, 8)}@rapidual-test.example`;
  const password = `${crypto.randomUUID()}Aa1!`;
  const created = await request(`${env.url}/auth/v1/admin/users`, {
    method: "POST",
    headers: svcHeaders(env),
    body: { email, password, email_confirm: true },
  });
  const userId = created.body?.id;
  ctx.assert(`create ${label}`, created.status === 200 && Boolean(userId), describeResponse(created));
  if (!userId) return null;
  ctx.users.push({ id: userId, email, password });
  return { id: userId, email, password };
}

export async function signIn(ctx, user, label) {
  const signedIn = await request(`${ctx.env.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: anonHeaders(ctx.env),
    body: { email: user.email, password: user.password },
  });
  const jwt = signedIn.body?.access_token;
  ctx.assert(`sign in ${label}`, signedIn.status === 200 && Boolean(jwt), `status ${signedIn.status}`);
  if (!jwt) return null;
  return { ...user, jwt };
}

export async function setRole(ctx, userId, flags, label) {
  const patched = await request(`${ctx.env.url}/rest/v1/profiles?id=eq.${userId}`, {
    method: "PATCH",
    headers: { ...svcHeaders(ctx.env), Prefer: "return=representation" },
    body: flags,
  });
  const row = Array.isArray(patched.body) ? patched.body[0] : null;
  const ok = patched.status === 200 && row?.id === userId
    && Object.entries(flags).every(([key, value]) => row[key] === value);
  ctx.assert(`set ${label} role`, ok, describeResponse(patched));
  return ok;
}

/**
 * A pickup address in the Irvine pilot ZIP, with the Mapbox confirmation the
 * booking trigger requires. Coordinates sit inside the Orange County box.
 */
export async function createAddress(ctx, jwt, userId) {
  const inserted = await request(`${ctx.env.url}/rest/v1/addresses`, {
    method: "POST",
    headers: { ...userHeaders(ctx.env, jwt), Prefer: "return=representation" },
    body: {
      user_id: userId,
      label: "Home",
      line1: "100 Spectrum Center Drive",
      city: "Irvine",
      state: "CA",
      zip: "92618",
      lat: 33.6505,
      lng: -117.7437,
      verified_source: "mapbox_search",
      geocoded_lat: 33.6505,
      geocoded_lng: -117.7437,
      mapbox_id: "e2e.spectrum",
    },
  });
  const row = Array.isArray(inserted.body) ? inserted.body[0] : inserted.body;
  ctx.assert("insert pickup address", inserted.status === 201 && Boolean(row?.id), describeResponse(inserted));
  return row?.id ?? null;
}

/** First open pickup window for this address, including closed days and weekdays. */
export async function nextPickupSlot(ctx, jwt, addressId) {
  const listed = await request(`${ctx.env.url}/rest/v1/rpc/available_pickup_days`, {
    method: "POST",
    headers: userHeaders(ctx.env, jwt),
    body: { p_address: addressId, p_count: 6 },
  });
  const rows = Array.isArray(listed.body) ? listed.body : [];
  const slot = rows.find((row) => row?.starts_at && row?.service_date) ?? null;
  ctx.assert(
    "open pickup day",
    listed.status === 200 && Boolean(slot),
    slot ? `${slot.service_date} ${slot.window_label ?? ""}`.trim() : describeResponse(listed),
  );
  return slot;
}

export async function bookOrder(ctx, jwt, userId, addressId, slot, bags = BAGS_DEFAULT, orderId = crypto.randomUUID()) {
  const inserted = await request(`${ctx.env.url}/rest/v1/orders`, {
    method: "POST",
    headers: { ...userHeaders(ctx.env, jwt), Prefer: "return=representation" },
    body: {
      id: orderId,
      user_id: userId,
      bag_count: bags,
      per_bag_price: 6,
      scheduled_for: slot.starts_at,
      route_id: slot.route_id ?? null,
      address_id: addressId,
      preferences: {},
      rush: false,
      promo_code: null,
      estimated_bag_count: bags,
    },
  });
  const order = Array.isArray(inserted.body) ? inserted.body[0] : null;
  ctx.assert(
    "insert order",
    inserted.status === 201 && Boolean(order?.id) && order.paid === false && order.payment_status === "unpaid",
    describeResponse(inserted),
  );
  return order;
}

export async function saveLaundryCard(ctx, jwt, orderId) {
  const user = userHeaders(ctx.env, jwt);
  const setup = await request(fnUrl(ctx.env, "stripe-setup-laundry"), {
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
  if (!setupIntentId) return null;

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
  const confirmAction = await request(fnUrl(ctx.env, "stripe-setup-laundry"), {
    method: "POST",
    headers: user,
    body: { orderId, action: "confirm", setupIntentId },
  });
  ctx.assert("setup confirm action", confirmAction.status === 200 && confirmAction.body?.ok === true, describeResponse(confirmAction));

  const confirmAgain = await request(fnUrl(ctx.env, "stripe-setup-laundry"), {
    method: "POST",
    headers: user,
    body: { orderId, action: "confirm", setupIntentId },
  });
  ctx.assert(
    "setup confirm retry is the same card",
    confirmAgain.status === 200 && confirmAgain.body?.ok === true,
    describeResponse(confirmAgain),
  );

  const saved = await waitForOrder(ctx, orderId, (row) => row?.payment_status === "method_saved", 4);
  ctx.assert(
    "card saved",
    Boolean(saved) && saved.payment_status === "method_saved" && saved.paid === false && Boolean(saved.stripe_payment_method_id),
    saved ? `payment_status ${saved.payment_status} paid ${saved.paid}` : "method was not saved",
  );
  return saved;
}

export async function readOrder(ctx, orderId, select = "id,stage,paid,payment_status,amount_cents,stripe_payment_intent_id,stripe_payment_method_id,bag_count,counted_at") {
  const res = await request(
    `${ctx.env.url}/rest/v1/orders?id=eq.${orderId}&select=${select}`,
    { headers: svcHeaders(ctx.env) },
  );
  return Array.isArray(res.body) ? res.body[0] : null;
}

export async function waitForOrder(ctx, orderId, ready, attempts = 12) {
  let last = null;
  for (let i = 0; i < attempts; i++) {
    last = await readOrder(ctx, orderId);
    if (ready(last)) return last;
    await sleep(2000);
  }
  return ready(last) ? last : null;
}

export async function readBags(ctx, orderId) {
  const res = await request(
    `${ctx.env.url}/rest/v1/bags?order_id=eq.${orderId}&select=id,tag_id,seq,custody&order=seq.asc`,
    { headers: svcHeaders(ctx.env) },
  );
  return Array.isArray(res.body) ? res.body : [];
}

export async function readStops(ctx, orderId) {
  const res = await request(
    `${ctx.env.url}/rest/v1/stops?order_id=eq.${orderId}&select=id,kind,status,service_date,assigned_driver_id,seq`,
    { headers: svcHeaders(ctx.env) },
  );
  return Array.isArray(res.body) ? res.body : [];
}
