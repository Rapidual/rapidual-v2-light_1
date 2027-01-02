import { anonHeaders, describeResponse, fnUrl, request, saveAddress, svcHeaders, userHeaders } from "./lib.mjs";

/**
 * A driver's whole day, against the real rules: get stops, go online, accept, follow the order, pick up
 * laundry and a store order, drop it, hand laundry to WashHQ, take it back clean, take an offer, get paid.
 * Local only. It turns on switches that are off for everyone.
 *
 * The routing engine is on its own branch. When its functions are here, the day runs on its order and
 * arrival times too. When they aren't, this checks that the driver's route works without them.
 */
export async function runDriveFlow(ctx) {
  const { env } = ctx;
  const svc = svcHeaders(env);
  const back = { Prefer: "return=representation" };
  const rest = (path, init = {}, headers = svc) => request(`${env.url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } });
  const rpc = (name, body, headers) => rest(`rpc/${name}`, { method: "POST", body }, headers);
  const one = (res) => (Array.isArray(res.body) ? res.body[0] : null);

  const person = async (name, role) => {
    const email = `e2e+drive-${name}-${Date.now()}@rapidual-test.example`, password = `${crypto.randomUUID()}Aa1!`;
    const made = await request(`${env.url}/auth/v1/admin/users`, { method: "POST", headers: svc, body: { email, password, email_confirm: true, user_metadata: { full_name: `E2E ${name}` } } });
    const id = made.body?.id;
    if (!id) { ctx.assert(`drive: ${name} account`, false, describeResponse(made)); return null; }
    ctx.users.push({ id, email, password });
    if (role) await rest(`profiles?id=eq.${id}`, { method: "PATCH", body: { [role]: true } });
    const signed = await request(`${env.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: anonHeaders(env), body: { email, password } });
    return { id, h: userHeaders(env, signed.body?.access_token) };
  };
  const setting = async (value) => { const was = one(await rest("app_settings?key=eq.drive_routing&select=value"))?.value ?? {}; await rest("app_settings?key=eq.drive_routing", { method: "PATCH", body: { value: { ...was, ...value } } }); };

  const customer = await person("customer"), driver = await person("driver", "is_driver"), other = await person("other", "is_driver"), wash = await person("washhq", "is_washhq"), admin = await person("admin", "is_admin");
  if (!customer || !driver || !other || !wash || !admin) return;
  const addressId = await saveAddress(ctx, customer.h, customer.id);
  if (!addressId) return;
  const pacific = (at) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(at);
  const slots = (await rpc("available_pickup_days", { p_address: addressId, p_count: 6 }, customer.h)).body;
  // A night window would make the replay depend on the hour this runs. Book a morning one.
  const hour = (at) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", hourCycle: "h23" }).format(new Date(at)));
  const slot = (Array.isArray(slots) ? slots : []).find((row) => hour(row.starts_at) === 8) ?? (Array.isArray(slots) ? slots[0] : null);
  // The next day the server really works. This can run on a Sunday, or on Christmas.
  const day = pacific(new Date(slot?.starts_at ?? Date.now()));

  try {
    // ── The stops ──
    const booked = await rest("orders", { method: "POST", headers: back, body: { user_id: customer.id, address_id: addressId, bag_count: 2, scheduled_for: slot?.starts_at, route_id: slot?.route_id, preferences: {} } });
    const orderId = one(booked)?.id;
    ctx.assert("drive: a booking makes a pickup and a return", Boolean(orderId) && (await rest(`stops?order_id=eq.${orderId}&select=kind`)).body.length === 2, describeResponse(booked));
    if (!orderId) return;
    // Paid is what makes the stops, the way checkout does it.
    const store = async (name, lat, lng) => {
      const cart = await rest("retail_orders", { method: "POST", headers: back, body: { user_id: customer.id, address_id: addressId, status: "pending_payment", subtotal_cents: 4200 } });
      const id = one(cart)?.id;
      await rest("retail_order_items", { method: "POST", body: { retail_order_id: id, retailer_id: name, product_id: "e2e", name: "E2E item", qty: 1, unit_price_cents: 4200 } });
      const paid = await rest(`retail_orders?id=eq.${id}`, { method: "PATCH", headers: back, body: { status: "paid" } });
      // Somewhere real to drive to. The test store has no address of its own.
      await rest(`stops?retail_order_id=eq.${id}&kind=eq.retail_store_pickup`, { method: "PATCH", body: { lat, lng, coord_source: "admin" } }, admin.h);
      const made = await rest(`stops?retail_order_id=eq.${id}&select=id,kind`);
      ctx.assert(`drive: paying for ${name} makes a store pickup and a door`, made.body?.length === 2, `${paid.status} ${describeResponse(made)}`);
      return Array.isArray(made.body) ? made.body : [];
    };
    const shopStops = await store("Store one", 33.6154, -117.876);
    const of = (rows, kind) => rows.find((s) => s.kind === kind)?.id;
    const pickup = of((await rest(`stops?order_id=eq.${orderId}&select=id,kind`)).body, "laundry_pickup");
    const storePickup = of(shopStops, "retail_store_pickup"), storeDrop = of(shopStops, "retail_dropoff");
    // Dispatch hands them out drop first, which is the wrong order on purpose.
    let seq = 1;
    for (const id of [storeDrop, pickup, storePickup]) await rest(`stops?id=eq.${id}`, { method: "PATCH", body: { assigned_driver_id: driver.id, service_date: day, seq: seq++ } }, admin.h);
    const mine = await rest(`stops?assigned_driver_id=eq.${driver.id}&service_date=eq.${day}&select=id`, {}, driver.h);
    ctx.assert("drive: the driver sees their own three stops", mine.body?.length === 3, describeResponse(mine));
    ctx.assert("drive: another driver sees none of them", (await rest(`stops?id=in.(${[pickup, storePickup, storeDrop]})&select=id`, {}, other.h)).body?.length === 0);

    // ── Online, and accept ──
    ctx.assert("drive: the plan is off until it's switched on", (await rpc("my_route_plan", { p_date: day }, driver.h)).body?.enabled === false);
    await setting({ enabled: true });
    ctx.assert("drive: go online", (await rpc("go_online", {}, driver.h)).status === 200);
    const accepted = await rpc("accept_route", { p_date: day }, driver.h);
    ctx.assert("drive: accept all three at once", accepted.body === 3, describeResponse(accepted));

    // ── The order ──
    const call = (name, body, who = driver) => request(fnUrl(env, name), { method: "POST", headers: who.h, body });
    const again = (trigger) => call("reoptimize-driver-route", { driver_id: driver.id, service_date: day, trigger, now_min: 540, current_stop_id: null });
    const planned = await again("added");
    const engine = planned.status !== 404;
    if (engine) {
      const sequence = (planned.body?.plan?.sequence ?? []).map((s) => s.id);
      ctx.assert("drive: the engine plans all three, the store before the door", planned.status === 200 && [pickup, storePickup, storeDrop].every((id) => sequence.includes(id)) && sequence.indexOf(storePickup) < sequence.indexOf(storeDrop), describeResponse(planned));
      const saved = await rpc("my_route_plan", { p_date: day }, driver.h);
      ctx.assert("drive: the driver reads that same order back, with times", JSON.stringify(saved.body?.plan?.stops.map((s) => s.id).filter(Boolean)) === JSON.stringify(sequence.filter((id) => /^[0-9a-f-]{36}$/i.test(id))) && saved.body.plan.stops.every((s) => Number.isFinite(Number(s.eta_min))), describeResponse(saved));
      ctx.assert("drive: another driver can't plan or read it", (await call("reoptimize-driver-route", { driver_id: driver.id, service_date: day, trigger: "added", now_min: 600 }, other)).status === 401 && (await rpc("my_route_plan", { p_date: day }, other.h)).body?.plan === null);
      const event = { driver_id: driver.id, events: [{ stop_id: storePickup, kind: "arrive", source: "tap", client_event_id: crypto.randomUUID(), observed_at: new Date().toISOString() }] };
      const [first, second] = [await call("record-stop-event", event), await call("record-stop-event", event)];
      ctx.assert("drive: arriving is recorded once", first.body?.results?.[0]?.ok === true && second.body?.results?.[0]?.arrived_at === first.body.results[0].arrived_at, describeResponse(second));
    } else {
      ctx.assert("drive: without the engine there's no plan, and nothing breaks", (await rpc("my_route_plan", { p_date: day }, driver.h)).body?.plan === null);
    }

    // ── The work ──
    const move = (id, body, who = driver) => rest(`stops?id=eq.${id}`, { method: "PATCH", headers: back, body }, who.h);
    ctx.assert("drive: a door can't come before its store", (await move(storeDrop, { status: "completed" })).status === 400);
    ctx.assert("drive: another driver can't finish it", (await move(storePickup, { status: "completed" }, other)).body?.length === 0);
    await move(storePickup, { status: "enroute" });
    ctx.assert("drive: store pickup, then the door", (await move(storePickup, { status: "completed" })).status === 200 && (await move(storeDrop, { status: "completed" })).status === 200);

    const bags = (await rest(`bags?order_id=eq.${orderId}&select=id,tag_id&order=seq`)).body;
    const scan = (stop, tag) => rest("stop_scans", { method: "POST", body: { stop_id: stop, tag_id: tag } }, driver.h);
    await move(pickup, { status: "enroute" });
    ctx.assert("drive: a pickup can't finish before every bag is scanned", (await move(pickup, { status: "completed" })).status === 400);
    ctx.assert("drive: a tag from nowhere is refused", (await scan(pickup, "RPL-NOPE-B1")).status >= 400);
    for (const bag of bags) await scan(pickup, bag.tag_id);
    ctx.assert("drive: a second scan of the same bag is harmless", [201, 409].includes((await scan(pickup, bags[0].tag_id)).status));
    const picked = await move(pickup, { status: "completed" });
    ctx.assert("drive: pick up both bags", bags.length === 2 && picked.status === 200, describeResponse(picked));
    if (engine) {
      const after = await again("completed");
      ctx.assert("drive: finished stops don't come back", after.status === 200 && after.body.remaining_ids.every((id) => ![pickup, storePickup, storeDrop].includes(id)), describeResponse(after));
    }

    // ── WashHQ, and back ──
    for (const custody of ["at_washhq", "counted", "washing", "ready"]) {
      const moved = await rest(`bags?order_id=eq.${orderId}`, { method: "PATCH", headers: back, body: { custody } }, wash.h);
      if (moved.body?.length !== 2) ctx.assert(`drive: WashHQ moves the bags to ${custody}`, false, describeResponse(moved));
    }
    const ret = of((await rest(`stops?order_id=eq.${orderId}&select=id,kind`)).body, "laundry_return");
    await rest(`stops?id=eq.${ret}`, { method: "PATCH", body: { assigned_driver_id: driver.id, service_date: day, seq: 4 } }, admin.h);
    await rpc("accept_route", { p_date: day }, driver.h);
    await move(ret, { status: "enroute" });
    for (const bag of bags) await scan(ret, bag.tag_id);
    const returned = await move(ret, { status: "completed" });
    const order = one(await rest(`orders?id=eq.${orderId}&select=stage`));
    ctx.assert("drive: the return closes the order", returned.status === 200 && order?.stage === "delivered", `${describeResponse(returned)} stage ${order?.stage}`);

    // ── An offer for a group of stops ──
    const more = (await store("Store two", 33.617, -117.929)).map((s) => s.id);
    // A paid store order is for today. The rest of this route may be days away.
    await rest(`stops?id=in.(${more})`, { method: "PATCH", body: { service_date: day } }, admin.h);
    ctx.assert("drive: offers are off", (await rpc("offer_stops", { p_driver: driver.id, p_stops: more }, admin.h)).status === 400);
    await setting({ offers: true });
    // Only one is named. The other half of the order comes with it.
    const offered = await rpc("offer_stops", { p_driver: driver.id, p_stops: [more[0]], p_added_minutes: 14 }, admin.h);
    const card = (await rpc("my_route_offer", {}, driver.h)).body;
    ctx.assert("drive: the offer has both stops, no address, and no made-up pay", card?.id === offered.body && card.store_pickups === 1 && card.store_drops === 1 && card.pay_cents === null && !JSON.stringify(card).includes("Civic Center"), describeResponse(offered));
    ctx.assert("drive: another driver can't take it", (await rpc("answer_route_offer", { p_offer: card?.id, p_accept: true }, other.h)).status === 403);
    const took = await rpc("answer_route_offer", { p_offer: card?.id, p_accept: true }, driver.h);
    const theirs = (await rest(`stops?id=in.(${more})&select=assigned_driver_id,accepted_at`)).body;
    ctx.assert("drive: accept puts both on the route", took.body?.ok === true && theirs.every((s) => s.assigned_driver_id === driver.id && s.accepted_at), describeResponse(took));

    // ── What the admin sees ──
    // The app asks for a new plan when a driver takes on more.
    if (engine) await again("added");
    const board = (await rpc("admin_live_board", { p_date: day }, admin.h)).body;
    const seen = board?.drivers?.find((d) => d.id === driver.id);
    ctx.assert("admin: the board has this driver, four stops done and two to go", seen?.done === 4 && seen.stops.length === 6 && (!engine || seen.meters_left > 0), seen ? `${seen.done} done of ${seen.stops.length}: ${seen.stops.map((s) => `${s.kind} ${s.status}`).join(", ")}` : JSON.stringify(board).slice(0, 300));
    ctx.assert("admin: a driver can't open the board, the numbers, or an order", (await rpc("admin_live_board", {}, driver.h)).status === 403 && (await rpc("admin_daily", {}, driver.h)).status === 403 && (await rpc("admin_order", { p_order: orderId }, driver.h)).status === 403);
    const todays = one(await rpc("admin_daily", { p_days: 1 }, admin.h));
    ctx.assert("admin: today's numbers count that work", todays?.pickups >= 1 && todays.returns >= 1 && todays.store_drops >= 1, JSON.stringify(todays));
    const found = await rpc("admin_orders", { p_search: orderId.slice(-4) }, admin.h);
    ctx.assert("admin: the order is found by the number on its receipt", found.body?.some((o) => o.id === orderId && o.stage === "delivered"), describeResponse(found));
    const replay = await call("replay-route-day", { service_date: day }, admin);
    if (replay.status === 404) ctx.assert("admin: no replay without the engine", !engine);
    else ctx.assert("admin: the day replays from its real stops", replay.status === 200 && replay.body.fixture === false && replay.body.optimized.stops >= 6 && replay.body.optimized.miles <= replay.body.naive.miles + 0.01, describeResponse(replay));

    // ── The end of the day ──
    const earned = await rpc("driver_earnings", { p_from: pacific(new Date()), p_to: day }, driver.h);
    ctx.assert("drive: the day's work shows in earnings", earned.status === 200 && earned.body?.days?.flatMap((d) => d.stops).filter((s) => s.stop_status === "completed").length === 4, describeResponse(earned));
    await rpc("go_offline", {}, driver.h);
    ctx.assert("drive: off shift", (await rest(`driver_shifts?driver_id=eq.${driver.id}&ended_at=is.null&select=id`)).body?.length === 0);
  } finally {
    await setting({ enabled: false, offers: false });
  }
}
