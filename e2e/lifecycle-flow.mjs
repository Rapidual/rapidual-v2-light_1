import {
  describeResponse,
  fnUrl,
  request,
  stripeApi,
  svcHeaders,
  userHeaders,
} from "./lib.mjs";
import {
  bookOrder,
  createAddress,
  createUser,
  nextPickupSlot,
  readBags,
  readOrder,
  readStops,
  saveLaundryCard,
  setRole,
  signIn,
  waitForOrder,
} from "./session.mjs";

const BAGS = 3;
/** 3 bags × $6.00 (700 − 50 × 2). */
const AMOUNT_CENTS = 1800;
/** Count corrected from 3 bags to 2: 1800 − 1300. */
const CLAIMED_BAGS = 2;
const REFUND_CENTS = 500;
/** The charge function says "charged" when Stripe answers. The webhook says "paid". */
const SETTLED = new Set(["charged", "paid"]);

/**
 * Scheduled laundry, end to end, on the hosted project:
 * order, pickup, wash, return, pay, refund, and the retries that must not
 * charge or refund twice. Staff flags stay on throwaway users. No switch is
 * turned on.
 */
export async function runLifecycleFlow(ctx) {
  const customerUser = await createUser(ctx, "life-customer");
  const driverUser = await createUser(ctx, "life-driver");
  const washUser = await createUser(ctx, "life-wash");
  const adminUser = await createUser(ctx, "life-admin");
  if (!customerUser || !driverUser || !washUser || !adminUser) return;

  const customer = await signIn(ctx, customerUser, "lifecycle customer");
  const driver = await signIn(ctx, driverUser, "lifecycle driver");
  const wash = await signIn(ctx, washUser, "lifecycle washhq");
  const admin = await signIn(ctx, adminUser, "lifecycle admin");
  if (!customer || !driver || !wash || !admin) return;

  if (!(await setRole(ctx, driver.id, { is_driver: true }, "driver"))) return;
  if (!(await setRole(ctx, wash.id, { is_washhq: true }, "washhq"))) return;
  if (!(await setRole(ctx, admin.id, { is_admin: true }, "admin"))) return;

  const addressId = await createAddress(ctx, customer.jwt, customer.id);
  if (!addressId) return;
  const slot = await nextPickupSlot(ctx, customer.jwt, addressId);
  if (!slot) return;

  const order = await bookOrder(ctx, customer.jwt, customer.id, addressId, slot, BAGS);
  const orderId = order?.id;
  if (!orderId) return;
  ctx.lifecycleOrderId = orderId;

  const bags = await readBags(ctx, orderId);
  const stops = await readStops(ctx, orderId);
  const pickup = stops.find((stop) => stop.kind === "laundry_pickup");
  const drop = stops.find((stop) => stop.kind === "laundry_return");
  ctx.assert(
    "order provisions bags and stops",
    bags.length === BAGS && Boolean(pickup?.id) && Boolean(drop?.id) && bags.every((bag) => bag.custody === "tagged"),
    `bags ${bags.length} pickup ${pickup?.id ?? "none"} return ${drop?.id ?? "none"}`,
  );
  if (!pickup?.id || !drop?.id || bags.length !== BAGS) return;

  const saved = await saveLaundryCard(ctx, customer.jwt, orderId);
  if (!saved?.stripe_payment_method_id) return;

  if (!(await assignStop(ctx, pickup.id, driver.id, pickup.service_date, pickup.seq))) return;
  if (!(await assignStop(ctx, drop.id, driver.id, drop.service_date, drop.seq))) return;

  const driverAuth = userHeaders(ctx.env, driver.jwt);
  await acceptDay(ctx, driverAuth, pickup.service_date, "pickup");
  if (drop.service_date !== pickup.service_date) {
    await acceptDay(ctx, driverAuth, drop.service_date, "return");
  }

  const customerScan = await request(`${ctx.env.url}/rest/v1/stop_scans`, {
    method: "POST",
    headers: { ...userHeaders(ctx.env, customer.jwt), Prefer: "return=representation" },
    body: { stop_id: pickup.id, tag_id: bags[0].tag_id },
  });
  const stillTagged = await readBags(ctx, orderId);
  ctx.assert(
    "customer cannot scan a pickup bag",
    (customerScan.status === 400 || customerScan.status === 401 || customerScan.status === 403 || customerScan.status === 404 || customerScan.status === 201)
      && stillTagged.every((bag) => bag.custody === "tagged")
      && !(Array.isArray(customerScan.body) && customerScan.body.length > 0),
    describeResponse(customerScan),
  );

  for (const bag of bags) {
    const scanned = await scanBag(ctx, driverAuth, pickup.id, bag.tag_id);
    ctx.assert(`pickup scan ${bag.seq}`, scanned, bag.tag_id);
  }
  const pickupRetry = await scanBag(ctx, driverAuth, pickup.id, bags[0].tag_id);
  ctx.assert("pickup scan retry is already scanned", pickupRetry, bags[0].tag_id);

  const picked = await readBags(ctx, orderId);
  ctx.assert(
    "pickup moves every bag",
    picked.length === BAGS && picked.every((bag) => bag.custody === "picked_up"),
    picked.map((bag) => bag.custody).join(","),
  );
  const pickupDone = await completeStop(ctx, driverAuth, pickup.id);
  ctx.assert("pickup stop completes", pickupDone, pickup.id);
  const afterPickup = await readOrder(ctx, orderId);
  ctx.assert("order stage is picked_up", afterPickup?.stage === "picked_up", `stage ${afterPickup?.stage ?? "none"}`);

  const washAuth = userHeaders(ctx.env, wash.jwt);
  for (const bag of picked) {
    const moved = await patchBag(ctx, washAuth, bag.id, "at_washhq");
    ctx.assert(`wash intake ${bag.seq}`, moved, bag.tag_id);
  }
  const atPlant = await readOrder(ctx, orderId);
  ctx.assert("order stage is at_washhq", atPlant?.stage === "at_washhq", `stage ${atPlant?.stage ?? "none"}`);

  const counted = await request(fnUrl(ctx.env, "stripe-record-bag-count"), {
    method: "POST",
    headers: washAuth,
    body: { orderId, bagCount: BAGS },
  });
  ctx.assert(
    "wash count charges the ladder",
    counted.status === 200 && counted.body?.ok === true && counted.body?.amountCents === AMOUNT_CENTS,
    describeResponse(counted),
  );
  const paymentIntentId = counted.body?.paymentIntentId;
  if (paymentIntentId) ctx.refundIds.push(paymentIntentId);

  const paid = await waitForOrder(
    ctx,
    orderId,
    (row) => row?.paid === true && SETTLED.has(row?.payment_status) && row?.amount_cents === AMOUNT_CENTS,
  );
  ctx.assert(
    "pay marks the order charged",
    Boolean(paid) && paid.paid === true && SETTLED.has(paid.payment_status) && paid.amount_cents === AMOUNT_CENTS && Boolean(paid.counted_at),
    paid
      ? `paid ${paid.paid} payment_status ${paid.payment_status} amount_cents ${paid.amount_cents}`
      : `order was not marked paid: ${JSON.stringify(await readOrder(ctx, orderId))}`,
  );
  const intentId = paid?.stripe_payment_intent_id || paymentIntentId;
  if (intentId && !ctx.refundIds.includes(intentId)) ctx.refundIds.push(intentId);

  const recount = await request(fnUrl(ctx.env, "stripe-record-bag-count"), {
    method: "POST",
    headers: washAuth,
    body: { orderId, bagCount: BAGS },
  });
  ctx.assert(
    "count retry is already charged",
    recount.status === 200 && recount.body?.alreadyCharged === true && recount.body?.paymentIntentId == null,
    describeResponse(recount),
  );

  const retryPay = await request(fnUrl(ctx.env, "stripe-retry-laundry"), {
    method: "POST",
    headers: userHeaders(ctx.env, customer.jwt),
    body: { orderId },
  });
  ctx.assert(
    "pay retry is already charged",
    retryPay.status === 200 && retryPay.body?.ok === true && retryPay.body?.alreadyCharged === true,
    describeResponse(retryPay),
  );
  const retryAgain = await request(fnUrl(ctx.env, "stripe-retry-laundry"), {
    method: "POST",
    headers: userHeaders(ctx.env, customer.jwt),
    body: { orderId },
  });
  ctx.assert(
    "second pay retry stays already charged",
    retryAgain.status === 200 && retryAgain.body?.alreadyCharged === true,
    describeResponse(retryAgain),
  );
  if (intentId) {
    const intent = await stripeApi(ctx, `/payment_intents/${intentId}`);
    ctx.assert(
      "pay retry leaves one succeeded intent",
      intent.status === 200 && intent.body?.status === "succeeded" && intent.body?.amount === AMOUNT_CENTS && intent.body?.livemode === false,
      `status ${intent.body?.status} amount ${intent.body?.amount} livemode ${intent.body?.livemode}`,
    );
  }

  for (const bag of await readBags(ctx, orderId)) {
    if (bag.custody === "at_washhq") {
      ctx.assert(`count bag ${bag.seq}`, await patchBag(ctx, washAuth, bag.id, "counted"), bag.tag_id);
    }
  }
  for (const bag of await readBags(ctx, orderId)) {
    ctx.assert(`wash bag ${bag.seq}`, await patchBag(ctx, washAuth, bag.id, "washing"), bag.tag_id);
  }
  const washing = await readOrder(ctx, orderId);
  ctx.assert("order stage is washing", washing?.stage === "washing", `stage ${washing?.stage ?? "none"}`);
  for (const bag of await readBags(ctx, orderId)) {
    ctx.assert(`ready bag ${bag.seq}`, await patchBag(ctx, washAuth, bag.id, "ready"), bag.tag_id);
  }

  const readyBags = await readBags(ctx, orderId);
  for (const bag of readyBags) {
    const scanned = await scanBag(ctx, driverAuth, drop.id, bag.tag_id);
    ctx.assert(`return scan ${bag.seq}`, scanned, bag.tag_id);
  }
  const returnRetry = await scanBag(ctx, driverAuth, drop.id, readyBags[0].tag_id);
  ctx.assert("return scan retry is already scanned", returnRetry, readyBags[0].tag_id);
  const returnDone = await completeStop(ctx, driverAuth, drop.id);
  ctx.assert("return stop completes", returnDone, drop.id);
  const delivered = await readBags(ctx, orderId);
  const deliveredOrder = await readOrder(ctx, orderId);
  ctx.assert(
    "return delivers every bag",
    delivered.every((bag) => bag.custody === "delivered") && deliveredOrder?.stage === "delivered",
    `stage ${deliveredOrder?.stage ?? "none"} bags ${delivered.map((bag) => bag.custody).join(",")}`,
  );

  const claim = await request(`${ctx.env.url}/rest/v1/claims`, {
    method: "POST",
    headers: { ...userHeaders(ctx.env, customer.jwt), Prefer: "return=representation" },
    body: { order_id: orderId, user_id: customer.id, issue: "bag_count", claimed_bags: CLAIMED_BAGS },
  });
  const claimRow = Array.isArray(claim.body) ? claim.body[0] : claim.body;
  ctx.assert("customer reports the bag count", claim.status === 201 && Boolean(claimRow?.id), describeResponse(claim));
  if (!claimRow?.id) return;

  const claimRetry = await request(`${ctx.env.url}/rest/v1/claims`, {
    method: "POST",
    headers: { ...userHeaders(ctx.env, customer.jwt), Prefer: "return=representation" },
    body: { order_id: orderId, user_id: customer.id, issue: "bag_count", claimed_bags: CLAIMED_BAGS },
  });
  ctx.assert("bag count report retry is refused", claimRetry.status === 409 || claimRetry.status === 400, describeResponse(claimRetry));

  const refunded = await request(fnUrl(ctx.env, "resolve-bag-count"), {
    method: "POST",
    headers: userHeaders(ctx.env, admin.jwt),
    body: { claimId: claimRow.id, bags: CLAIMED_BAGS },
  });
  ctx.assert(
    "refund returns the count difference",
    refunded.status === 200 && refunded.body?.ok === true && refunded.body?.refundedCents === REFUND_CENTS,
    describeResponse(refunded),
  );

  const refundRetry = await request(fnUrl(ctx.env, "resolve-bag-count"), {
    method: "POST",
    headers: userHeaders(ctx.env, admin.jwt),
    body: { claimId: claimRow.id, bags: CLAIMED_BAGS },
  });
  ctx.assert(
    "refund retry returns the same amount",
    refundRetry.status === 200 && refundRetry.body?.ok === true && refundRetry.body?.refundedCents === REFUND_CENTS,
    describeResponse(refundRetry),
  );

  if (intentId) {
    const listed = await stripeApi(ctx, `/refunds?payment_intent=${encodeURIComponent(intentId)}&limit=10`);
    const rows = listed.body?.data ?? [];
    const refunds = rows.filter((row) => row?.livemode === false);
    const matching = refunds.filter((row) => row.amount === REFUND_CENTS);
    ctx.assert(
      "refund retry leaves one Stripe refund",
      listed.status === 200 && matching.length === 1 && matching[0].status !== "failed",
      `listed ${rows.length} refunds ${refunds.length} matching ${matching.length} status ${matching[0]?.status ?? "none"} livemode ${rows[0]?.livemode ?? "none"}`,
    );
  }

  const report = await request(`${ctx.env.url}/rest/v1/rpc/my_bag_count_report`, {
    method: "POST",
    headers: userHeaders(ctx.env, customer.jwt),
    body: { p_order: orderId },
  });
  ctx.assert(
    "receipt shows the refund",
    report.status === 200 && report.body?.answered === true && report.body?.refund_cents === REFUND_CENTS && report.body?.to_bags === CLAIMED_BAGS,
    describeResponse(report),
  );
}

async function assignStop(ctx, stopId, driverId, serviceDate, seq) {
  const patched = await request(`${ctx.env.url}/rest/v1/stops?id=eq.${stopId}`, {
    method: "PATCH",
    headers: { ...svcHeaders(ctx.env), Prefer: "return=representation" },
    body: { assigned_driver_id: driverId, service_date: serviceDate, seq: seq ?? 1 },
  });
  const row = Array.isArray(patched.body) ? patched.body[0] : null;
  return ctx.assert(
    `assign stop ${stopId.slice(0, 8)}`,
    patched.status === 200 && row?.assigned_driver_id === driverId,
    describeResponse(patched),
  );
}

async function acceptDay(ctx, driverAuth, serviceDate, label) {
  const accepted = await request(`${ctx.env.url}/rest/v1/rpc/accept_route`, {
    method: "POST",
    headers: driverAuth,
    body: { p_date: serviceDate },
  });
  ctx.assert(
    `driver accepts ${label} day`,
    accepted.status === 200 && Number(accepted.body) >= 1,
    describeResponse(accepted),
  );
}

async function scanBag(ctx, driverAuth, stopId, tagId) {
  const scanned = await request(`${ctx.env.url}/rest/v1/stop_scans`, {
    method: "POST",
    headers: { ...driverAuth, Prefer: "return=representation" },
    body: { stop_id: stopId, tag_id: tagId },
  });
  if (scanned.status === 201 || scanned.status === 200) return true;
  // Unique (stop_id, tag_id): a retry after a lost response is already scanned.
  return scanned.status === 409 || scanned.body?.code === "23505";
}

async function completeStop(ctx, driverAuth, stopId) {
  const patched = await request(`${ctx.env.url}/rest/v1/stops?id=eq.${stopId}`, {
    method: "PATCH",
    headers: { ...driverAuth, Prefer: "return=representation" },
    body: { status: "completed" },
  });
  const row = Array.isArray(patched.body) ? patched.body[0] : null;
  if (patched.status === 200 && row?.status === "completed") return true;
  const again = await request(
    `${ctx.env.url}/rest/v1/stops?id=eq.${stopId}&select=status`,
    { headers: svcHeaders(ctx.env) },
  );
  return Array.isArray(again.body) && again.body[0]?.status === "completed";
}

async function patchBag(ctx, washAuth, bagId, custody) {
  const patched = await request(`${ctx.env.url}/rest/v1/bags?id=eq.${bagId}`, {
    method: "PATCH",
    headers: { ...washAuth, Prefer: "return=representation" },
    body: { custody },
  });
  const row = Array.isArray(patched.body) ? patched.body[0] : null;
  return patched.status === 200 && row?.custody === custody;
}
