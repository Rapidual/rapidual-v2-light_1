import { anonHeaders, describeResponse, request, saveAddress, svcHeaders, userHeaders } from "./lib.mjs";

/**
 * Pick up now, against the real dispatch rules. Local only: it turns on switches
 * that stay off on the hosted project.
 *
 * The nearest online driver is asked first. The first to accept wins. A decline
 * or a timeout asks the next driver. When nobody accepts before the search ends,
 * the customer is told no driver took it.
 */
export async function runPickupNowFlow(ctx) {
  const { env } = ctx;
  const svc = svcHeaders(env);
  const rest = (path, init = {}, headers = svc) => request(`${env.url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...init.headers } });
  const rpc = (name, body, headers) => rest(`rpc/${name}`, { method: "POST", body }, headers);
  const one = (res) => (Array.isArray(res.body) ? res.body[0] : res.body);

  const person = async (name, role) => {
    const email = `e2e+now-${name}-${Date.now()}-${Math.random().toString(16).slice(2)}@rapidual-test.example`;
    const password = `${crypto.randomUUID()}Aa1!`;
    const made = await request(`${env.url}/auth/v1/admin/users`, { method: "POST", headers: svc, body: { email, password, email_confirm: true, user_metadata: { full_name: `E2E ${name}` } } });
    const id = made.body?.id;
    if (!id) { ctx.assert(`now: ${name} account`, false, describeResponse(made)); return null; }
    ctx.users.push({ id, email, password });
    if (role) await rest(`profiles?id=eq.${id}`, { method: "PATCH", body: { [role]: true } });
    const signed = await request(`${env.url}/auth/v1/token?grant_type=password`, { method: "POST", headers: anonHeaders(env), body: { email, password } });
    return { id, h: userHeaders(env, signed.body?.access_token) };
  };

  const was = one(await rest("app_settings?key=eq.on_demand&select=value"))?.value ?? {};
  const closedWas = one(await rest("app_settings?key=eq.closed_dates&select=value"))?.value ?? [];
  const setDemand = (patch) => rest("app_settings?key=eq.on_demand", { method: "PATCH", body: { value: { ...was, ...patch } } });

  const customer = await person("customer");
  const near = await person("near", "is_driver");
  const far = await person("far", "is_driver");
  if (!customer || !near || !far) return;
  const addressId = await saveAddress(ctx, customer.h, customer.id);
  if (!addressId) return;

  const online = async (driver, lat, lng) => {
    const on = await rpc("go_online", {}, driver.h);
    const beat = await rpc("heartbeat", { p_lat: lat, p_lng: lng }, driver.h);
    return on.status === 200 && beat.status === 200;
  };
  const offerFor = async (driver) => one(await rpc("my_offer", {}, driver.h));
  const tick = () => rpc("dispatch_tick", {}, svc);

  const open = async () => {
    const status = one(await rpc("on_demand_status", { p_address: addressId }, customer.h));
    const bags = 2;
    const bagCents = 1300;
    const seen = bagCents + Number(status?.trip_fee_cents ?? 1499) + Number(status?.night_fee_cents ?? 0);
    const opened = await rpc("open_job", {
      p_user: customer.id, p_address: addressId, p_bags: bags, p_bag_cents: bagCents, p_seen_cents: seen,
      p_client_request: crypto.randomUUID(), p_handoff: "leave_at_door", p_return_mode: "scheduled",
    }, svc);
    const job = one(opened);
    if (!job?.id) { ctx.assert("now: a pickup can be asked for", false, describeResponse(opened)); return { job: null, status }; }
    await rpc("confirm_job_hold", { p_job: job.id }, svc);
    await tick();
    return { job, status };
  };
  const stateOf = async (id) => one(await rest(`jobs?id=eq.${id}&select=state,driver_id`));

  try {
    // The clock can't decide this. New Year's Day stays a closed date in the real setting.
    await rest("app_settings?key=eq.closed_dates", { method: "PATCH", body: { value: [] } });
    await setDemand({ enabled: true, driver_offers: "live", search_seconds: 30, offer_seconds: 20 });
    ctx.assert("now: both drivers are online", await online(near, 33.616, -117.875) && await online(far, 33.640, -117.870));

    // Accept: the nearer driver is asked, and taking it wins.
    const accepted = await open();
    if (!accepted.job?.id) return;
    const nearOffer = await offerFor(near);
    const farOffer = await offerFor(far);
    ctx.assert("now: the nearer driver is asked first", Boolean(nearOffer?.id) && !farOffer?.id, JSON.stringify({ nearOffer, farOffer, status: accepted.status }));
    const took = await rpc("accept_offer", { p_offer: nearOffer?.id }, near.h);
    ctx.assert("now: the first driver to accept wins", took.body?.ok === true, describeResponse(took));
    const won = await stateOf(accepted.job?.id);
    ctx.assert("now: the customer has that driver", won?.state === "accepted" && won?.driver_id === near.id, JSON.stringify(won));
    const dropped = await rpc("drop_job", { p_job: accepted.job.id, p_reason: "e2e" }, near.h);
    ctx.assert("now: the driver can hand it back before pickup", dropped.status === 200 || dropped.status === 204, describeResponse(dropped));
    // Handing it back starts the search again. Cancel so the next case can ask.
    await rpc("cancel_job", { p_job: accepted.job.id, p_actor: "customer", p_actor_id: customer.id, p_agreed_cents: 0, p_reason: "e2e" }, svc);

    // Decline: the next driver is asked at once.
    await online(near, 33.616, -117.875);
    const declined = await open();
    const first = await offerFor(near);
    ctx.assert("now: decline starts with the nearer driver", Boolean(first?.id), JSON.stringify(first));
    await rpc("decline_offer", { p_offer: first.id }, near.h);
    const second = await offerFor(far);
    ctx.assert("now: a decline asks the next driver", Boolean(second?.id), JSON.stringify(second));
    await rpc("decline_offer", { p_offer: second.id }, far.h);
    if (declined.job?.id) await rpc("cancel_job", { p_job: declined.job.id, p_actor: "customer", p_actor_id: customer.id, p_agreed_cents: 0, p_reason: "e2e" }, svc);

    // Timeout: an offer that runs out moves on.
    await online(near, 33.616, -117.875);
    await online(far, 33.640, -117.870);
    await setDemand({ enabled: true, driver_offers: "live", search_seconds: 30, offer_seconds: 2 });
    const timed = await open();
    const waiting = await offerFor(near);
    ctx.assert("now: a fresh search asks the nearer driver", Boolean(waiting?.id), JSON.stringify(waiting));
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await tick();
    const after = await offerFor(far);
    ctx.assert("now: a timeout asks the next driver", Boolean(after?.id), JSON.stringify({ waiting, after, state: await stateOf(timed.job?.id) }));
    if (after?.id) await rpc("decline_offer", { p_offer: after.id }, far.h);
    if (timed.job?.id) await rpc("cancel_job", { p_job: timed.job.id, p_actor: "customer", p_actor_id: customer.id, p_agreed_cents: 0, p_reason: "e2e" }, svc);

    // No driver: nobody online, and the search ends.
    await rpc("go_offline", {}, near.h);
    await rpc("go_offline", {}, far.h);
    await setDemand({ enabled: true, driver_offers: "live", search_seconds: 2, offer_seconds: 2 });
    const empty = await open();
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await tick();
    const ended = await stateOf(empty.job?.id);
    ctx.assert("now: no driver ends the search", ended?.state === "no_driver", JSON.stringify(ended));
  } finally {
    await rest("app_settings?key=eq.on_demand", { method: "PATCH", body: { value: was } });
    await rest("app_settings?key=eq.closed_dates", { method: "PATCH", body: { value: closedWas } });
  }
}
