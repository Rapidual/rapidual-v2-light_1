// "Pick up now" money, end to end: the real Edge Functions and the real local
// database against a fake Stripe. Nothing here can reach Stripe.
//
// The fake keeps Stripe's rules that matter: an idempotency key does its work once,
// a hold can't be captured for more than it holds, and money moves only on capture
// or a confirmed charge. It can also do the work and then drop the connection.
//
//   DB on 54322 with every migration applied, then:  node qa/on-demand/payments-e2e.mjs
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PGPORT ??= "54322";
process.env.PGPASSWORD ??= "postgres";
// The functions call the database as the service role, so the harness does too.
process.env.PGOPTIONS = "-c request.jwt.claim.role=service_role";
const { startShim, sql, faults } = await import("../pr45-webhook/shim.mjs");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DENO = process.env.DENO ?? "deno";
// Below 32768, where Linux doesn't hand out ports on its own.
const SHIM = 24511, STRIPE = 24512, PORTS = { "request-pickup": 24513, "cancel-pickup": 24514, "settle-job-holds": 24515, "stripe-record-bag-count": 24516, "stripe-webhook": 24517, "stripe-retry-laundry": 24518, "resolve-bag-count": 24519, "driver-payouts": 24521, "run-driver-payouts": 24522, "refund-order": 24523 };
const WHSEC = "whsec_" + crypto.randomBytes(16).toString("hex"), JOB = crypto.randomBytes(16).toString("hex"), HQ = crypto.randomBytes(16).toString("hex"), PAY = crypto.randomBytes(16).toString("hex");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  -> " + detail)); };

// ── A fake Stripe ─────────────────────────────────────────
const intents = new Map(), refunds = new Map(), done = new Map();
const accounts = new Map(), transfers = new Map();
let broke = false, decline = null, down = false, dropAfter = null, refundWall = null, n = 0;
const back = (intent) => [...refunds.values()].filter((r) => r.payment_intent === intent && r.status !== "failed").reduce((s, r) => s + r.amount, 0);
const sentBack = (job) => [...intents.values()].filter((i) => i.metadata.job_id === job).reduce((s, i) => s + back(i.id), 0);
const taken = (job) => [...intents.values()].filter((i) => i.metadata.job_id === job).reduce((s, i) => s + i.amount_received, 0);
const out = (i) => ({ ...i, object: "payment_intent" });
const stripeServer = http.createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const b = new URLSearchParams(raw), url = new URL(req.url, "http://x"), p = url.pathname, key = req.headers["idempotency-key"];
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (down) return req.socket.destroy();
  if (p === "/v1/ephemeral_keys") return send(200, { id: "ek", secret: "ek_test_x" });
  if (p === "/v1/customers") return send(200, { id: "cus_e2e", object: "customer" });
  if (p === "/v1/customers/search") return send(200, { object: "search_result", data: [] });
  if (p.startsWith("/v1/payment_methods/")) return send(200, { id: p.split("/").at(-1), customer: p.endsWith("other") ? "cus_other" : "cus_e2e", card: { brand: "visa", last4: "4242" } });
  if (p === "/v1/accounts") {
    if (!done.has(key)) { const a = { id: "acct_e2e_" + ++n, object: "account", type: b.get("type"), payouts_enabled: false, details_submitted: false, capabilities: { transfers: "inactive" }, requirements: { currently_due: ["external_account"] } }; accounts.set(a.id, a); done.set(key, [200, a]); }
    return send(...done.get(key));
  }
  const am = /^\/v1\/accounts\/([^/]+)(\/login_links)?$/.exec(p);
  if (am) return am[2] ? send(200, { object: "login_link", url: "https://stripe.test/express/" + am[1] }) : send(200, accounts.get(am[1]));
  if (p === "/v1/account_links") return send(200, { object: "account_link", url: "https://stripe.test/setup/" + b.get("account") });
  if (p === "/v1/transfers") {
    if (req.method === "GET") return send(200, { object: "list", data: [...transfers.values()].filter((t) => t.transfer_group === url.searchParams.get("transfer_group")) });
    if (!key) return send(400, { error: { message: "no idempotency key" } });
    if (!done.has(key)) {
      if (broke) done.set(key, [400, { error: { type: "invalid_request_error", code: "balance_insufficient", message: "Insufficient funds in Stripe account" } }]);
      else { const t = { id: "tr_e2e_" + ++n, object: "transfer", amount: +b.get("amount"), destination: b.get("destination"), transfer_group: b.get("transfer_group") }; transfers.set(t.id, t); done.set(key, [200, t]); }
    }
    if (dropAfter === "transfer") return req.socket.destroy();
    return send(...done.get(key));
  }
  if (p.startsWith("/v1/refunds/")) return refunds.has(p.split("/").at(-1)) ? send(200, refunds.get(p.split("/").at(-1))) : send(404, { error: { message: "missing" } });
  if (p === "/v1/refunds" && req.method === "GET") return send(200, { object: "list", data: [...refunds.values()].filter((r) => r.payment_intent === url.searchParams.get("payment_intent")) });
  if (p === "/v1/refunds") {
    if (!key) return send(400, { error: { message: "no idempotency key" } });
    if (!done.has(key)) {
      const i = intents.get(b.get("payment_intent")), amt = +b.get("amount");
      if (!i || refundWall || back(i.id) + amt > i.amount_received) done.set(key, [400, { error: { type: "invalid_request_error", message: refundWall ?? "Refund amount is greater than unrefunded amount on charge" } }]);
      else {
        const r = { id: "re_e2e_" + ++n, object: "refund", payment_intent: i.id, amount: amt, status: "pending", metadata: { rapidual_order_refund: b.get("metadata[rapidual_order_refund]"), rapidual_attempt: b.get("metadata[rapidual_attempt]") }, failure_reason: null };
        refunds.set(r.id, r); done.set(key, [200, { ...r }]);
      }
    }
    if (dropAfter === "refund") return req.socket.destroy();
    return send(...done.get(key));
  }
  const m = /^\/v1\/payment_intents(?:\/([^/]+))?(?:\/(capture|cancel|confirm))?$/.exec(p);
  if (!m) return send(404, { error: { message: "no such path " + p } });
  const [, id, verb] = m;
  if (req.method === "GET") return intents.has(id) ? send(200, out({ ...intents.get(id), latest_charge: { payment_method_details: { card: { capture_before: Math.floor(Date.now() / 1000) + 7 * 86400 } } } })) : send(404, { error: { message: "missing" } });
  if (!key) return send(400, { error: { message: "no idempotency key" } });
  if (!done.has(key)) {
    let answer;
    if (!id) {
      const meta = {}; for (const [k, v] of b) { const mm = /^metadata\[(.+)\]$/.exec(k); if (mm) meta[mm[1]] = v; }
      const i = { id: "pi_e2e_" + crypto.randomBytes(5).toString("hex") + ++n, amount: +b.get("amount"), amount_received: 0, currency: "usd", customer: b.get("customer"), payment_method: b.get("payment_method"), status: b.get("payment_method") ? "requires_confirmation" : "requires_payment_method", capture_method: b.get("capture_method") ?? "automatic", metadata: meta, client_secret: "secret_" + n, last_payment_error: null };
      intents.set(i.id, i); answer = [200, i.id];
    } else {
      const i = intents.get(id);
      if (verb === "cancel") {
        if (i.status === "succeeded") answer = [400, { error: { type: "invalid_request_error", message: "already succeeded" } }]; else { i.status = "canceled"; answer = [200, id]; }
      } else if (verb === "capture") {
        const amt = +b.get("amount_to_capture");
        if (i.status !== "requires_capture" || amt > i.amount) answer = [400, { error: { type: "invalid_request_error", message: "cannot capture" } }]; else { i.status = "succeeded"; i.amount_received = amt; answer = [200, id]; }
      } else if (decline) {
        i.status = "requires_payment_method"; i.last_payment_error = { code: decline }; answer = [402, { error: { type: "card_error", code: decline, message: "declined", payment_intent: { id } } }];
      } else { i.status = "succeeded"; i.amount_received = i.amount; answer = [200, id]; }
    }
    done.set(key, answer);
  }
  if (dropAfter && (verb ?? "create") === dropAfter) return req.socket.destroy();
  const [code, body] = done.get(key);
  send(code, typeof body === "string" ? out(intents.get(body)) : body);
});
/** The customer finishes Stripe's sheet. */
const customerPays = (id) => { const i = intents.get(id); i.payment_method = "pm_mine"; i.status = "requires_capture"; };

// ── Calling our functions ─────────────────────────────────
const C = "e5800000-0000-4000-8000-000000000001", C2 = "e5800000-0000-4000-8000-000000000002", D = "e5800000-0000-4000-8000-000000000004", A = "e5800000-0000-4000-8000-0000000000aa";
const call = async (fn, body, headers = {}) => {
  const r = await fetch("http://127.0.0.1:" + PORTS[fn], { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const as = (id) => ({ authorization: "Bearer user-" + id });
/** `as` sends the intent the way it was, for an event that arrives late. `id` sends the same event again. */
const webhook = (type, intent, { as: was = {}, id = "evt_e2e_" + crypto.randomBytes(8).toString("hex") } = {}) => {
  const object = { ...(refunds.get(intent) ?? out(intents.get(intent))), ...was };
  const raw = JSON.stringify({ id, object: "event", created: Math.floor(Date.now() / 1000), livemode: false, type, data: { object } });
  const t = Math.floor(Date.now() / 1000), v1 = crypto.createHmac("sha256", WHSEC).update(t + "." + raw).digest("hex");
  return call("stripe-webhook", raw, { "stripe-signature": `t=${t},v1=${v1}` });
};
const payday = (secret = PAY) => { const raw = JSON.stringify({ requested_at: Math.floor(Date.now() / 1000) }); return call("run-driver-payouts", raw, { "x-job-signature": crypto.createHmac("sha256", secret).update(raw).digest("hex") }); };
const signed = (secret) => { const raw = JSON.stringify({ requested_at: Math.floor(Date.now() / 1000) }); return call("settle-job-holds", raw, { "x-job-signature": crypto.createHmac("sha256", secret).update(raw).digest("hex") }); };
const count = (order, bags) => call("stripe-record-bag-count", { orderId: order, bagCount: bags }, { "x-washhq-secret": HQ });
const one = async (q) => (await sql(q)).split("\n").at(-1);
const state = (job) => one(`select state from public.jobs where id = '${job}'`);
const night = async () => +(await one(`${claims(C, "service_role")} select public.on_demand_status('${A}') ->> 'night_fee_cents'`));
let extra = 0;
const ask = (over = {}) => call("request-pickup", { action: "request", requestId: crypto.randomUUID(), addressId: A, bags: 2, seenCents: 2799 + extra, handoff: "leave_at_door", ...over }, as(C));
const intentOf = (job) => one(`select stripe_payment_intent_id from public.job_charges where job_id = '${job}' and kind = 'hold'`);
/** A pickup whose hold went through. */
const held = async () => { const r = await ask(); const pi = await intentOf(r.body.jobId); customerPays(pi); await call("request-pickup", { action: "confirm", jobId: r.body.jobId }, as(C)); return { job: r.body.jobId, pi }; };
/** The same, with a driver, and the bags at WashHQ. */
const claims = (id, role) => `select set_config('request.jwt.claims', '{"sub":"${id}","role":"${role}"}', false), set_config('request.jwt.claim.sub', '${id}', false), set_config('request.jwt.claim.role', '${role}', false);`;
const match = async (job) => {
  await sql(`insert into public.driver_locations (driver_id, spot, lat, lng) values ('${D}', extensions.st_setsrid(extensions.st_makepoint(-117.87, 33.62), 4326)::extensions.geography, 33.62, -117.87) on conflict (driver_id) do update set seen_at = now(); select public.dispatch_tick();`);
  await sql(`${claims(D, "authenticated")} select public.accept_offer((select id from public.job_offers where job_id = '${job}' and state = 'open'));`);
  return one(`select order_id from public.jobs where id = '${job}'`);
};
const toWashhq = (order) => sql(`${claims(D, "service_role")} update public.bags set custody = 'picked_up' where order_id = '${order}'; update public.bags set custody = 'at_washhq' where order_id = '${order}';`);
const atWashhq = async () => { const h = await held(); const order = await match(h.job); await toWashhq(order); return { ...h, order }; };
const orderNow = (order) => one(`select payment_status || ' ' || paid || ' ' || coalesce(amount_cents::text, '-') || ' ' || bag_count from public.orders where id = '${order}'`);
const clear = () => sql(`${claims(C, "service_role")} update public.job_offers set state = 'withdrawn' where state = 'open'; delete from public.job_charges where job_id in (select id from public.jobs where user_id = '${C}'); delete from public.jobs where user_id = '${C}'; delete from public.orders where user_id = '${C}';`);

async function main() {
  extra = await night();

  // Asking
  const wrong = await ask({ seenCents: 100 });
  check("a price they didn't see: refused, nothing held", wrong.status === 409 && wrong.body.code === "price" && intents.size === 0, JSON.stringify(wrong));
  check("not signed in: refused", (await call("request-pickup", { action: "request" })).status === 401);
  const id = crypto.randomUUID(), first = await ask({ requestId: id }), again = await ask({ requestId: id });
  check("the same request twice is one job and one hold", first.status === 200 && again.body.jobId === first.body.jobId && again.body.clientSecret === first.body.clientSecret && intents.size === 1, JSON.stringify([first, again]));
  const pi = await intentOf(first.body.jobId);
  check("the hold is for exactly the price shown, and only a hold", intents.get(pi).amount === 2799 + extra && intents.get(pi).capture_method === "manual");
  const early = await call("request-pickup", { action: "confirm", jobId: first.body.jobId }, as(C));
  check("no search until the money is held", early.status === 409 && (await state(first.body.jobId)) === "requested", JSON.stringify(early));
  check("nobody else can confirm it", (await call("request-pickup", { action: "confirm", jobId: first.body.jobId }, as(C2))).status === 404);
  customerPays(pi);
  const hook = await webhook("payment_intent.amount_capturable_updated", pi);
  check("Stripe's webhook starts the search", hook.status === 200 && (await state(first.body.jobId)) === "offering", JSON.stringify(hook));
  const late = await call("request-pickup", { action: "confirm", jobId: first.body.jobId }, as(C));
  check("the app saying so too changes nothing", late.status === 200 && late.body.state === "offering" && (await one(`select count(*) from public.job_events where job_id = '${first.body.jobId}' and to_state = 'offering'`)) === "1", JSON.stringify(late));

  // Canceling free
  check("someone else can't cancel it", (await call("cancel-pickup", { jobId: first.body.jobId }, as(C2))).status === 404);
  const free = await call("cancel-pickup", { jobId: first.body.jobId }, as(C));
  check("canceling before a match is free, and the hold is gone", free.status === 200 && free.body.feeCents === 0 && intents.get(pi).status === "canceled" && taken(first.body.jobId) === 0, JSON.stringify(free));
  check("someone else's card is refused", (await ask({ paymentMethodId: "pm_other" })).status === 409);
  await clear();

  // The count matches
  let j = await atWashhq();
  let r = await count(j.order, 2);
  check("2 bags booked, 2 counted: takes the hold", r.status === 200 && taken(j.job) === 2799 + extra && (await orderNow(j.order)) === `charged true ${2799 + extra} 2`, JSON.stringify(r) + await orderNow(j.order));
  await webhook("payment_intent.succeeded", j.pi); await webhook("payment_intent.succeeded", j.pi);
  check("Stripe's webhook, twice: nothing changes, and one receipt push", taken(j.job) === 2799 + extra && (await one(`select count(*) from public.push_dispatches where dedupe_key like 'laundry:${j.order}:counted:%'`)) === "1");
  // All at once, and out of order: the same "paid" three times, and old news about the hold after it.
  const before = `${await orderNow(j.order)} ${taken(j.job)} ${await one(`select string_agg(status || captured_cents, ',') from public.job_charges where job_id = '${j.job}'`)}`;
  const storm = await Promise.all([
    ...[1, 2, 3].map(() => webhook("payment_intent.succeeded", j.pi, { id: `evt_storm_${j.job}` })),
    webhook("payment_intent.amount_capturable_updated", j.pi, { as: { status: "requires_capture", amount_received: 0 } }),
    webhook("payment_intent.payment_failed", j.pi, { as: { status: "requires_payment_method", amount_received: 0 } }),
    webhook("payment_intent.canceled", j.pi, { as: { status: "canceled", amount_received: 0 } }),
  ]);
  const after = `${await orderNow(j.order)} ${taken(j.job)} ${await one(`select string_agg(status || captured_cents, ',') from public.job_charges where job_id = '${j.job}'`)}`;
  check("Stripe's messages all at once, twice, and late: still paid, once, and one receipt push", after === before && storm.filter((x) => x.body.applied && !x.body.duplicate).length >= 1 && (await one(`select count(*) from public.push_dispatches where dedupe_key like 'laundry:${j.order}:counted:%'`)) === "1", JSON.stringify([before, after, storm]));
  check("and the same event isn't worked on twice", (await webhook("payment_intent.succeeded", j.pi, { id: `evt_storm_${j.job}` })).body.duplicate === true);
  check("counted again: still paid once", (await count(j.order, 2)).status === 200 && taken(j.job) === 2799 + extra);
  await clear();

  j = await atWashhq(); r = await count(j.order, 1);
  check("2 booked, 1 counted: takes less", r.status === 200 && taken(j.job) === 2199 + extra, JSON.stringify(r));
  await clear();

  j = await atWashhq(); r = await count(j.order, 3);
  check("2 booked, 3 counted: the hold plus $5.00", r.status === 200 && taken(j.job) === 3299 + extra && (await orderNow(j.order)) === `charged true ${3299 + extra} 3`, JSON.stringify(r) + await orderNow(j.order));
  await clear();

  // The second charge fails, then works
  j = await atWashhq(); decline = "card_declined"; r = await count(j.order, 3);
  check("the extra $5.00 is declined: the hold is kept, and the order says payment needed", r.status === 402 && r.body.amountCents === 500 && taken(j.job) === 2799 + extra && (await orderNow(j.order)).startsWith("payment_needed false"), JSON.stringify(r) + await orderNow(j.order));
  const still = await call("stripe-retry-laundry", { orderId: j.order }, as(C));
  check("trying again with the same bad card: still only the hold", still.status === 402 && taken(j.job) === 2799 + extra, JSON.stringify(still));
  decline = null;
  const fixed = await call("stripe-retry-laundry", { orderId: j.order, cardUpdated: true }, as(C));
  check("trying again with a good one: $5.00 more, and paid", fixed.status === 200 && taken(j.job) === 3299 + extra && (await orderNow(j.order)) === `charged true ${3299 + extra} 3`, JSON.stringify(fixed) + await orderNow(j.order));
  await clear();

  // The connection drops after Stripe did the work
  for (const step of ["capture", "create", "confirm"]) {
    j = await atWashhq(); dropAfter = step; const lost = await count(j.order, 3); dropAfter = null;
    const retry = await count(j.order, 3);
    check(`the answer to "${step}" is lost, then WashHQ taps again: charged once`, lost.status >= 500 && retry.status === 200 && taken(j.job) === 3299 + extra, JSON.stringify([lost, retry, taken(j.job)]));
    await clear();
  }
  j = await atWashhq();
  await Promise.all([count(j.order, 3), count(j.order, 3), count(j.order, 3), count(j.order, 3)]);
  r = await count(j.order, 3);
  check("four taps at once: charged once", taken(j.job) === 3299 + extra && r.status === 200, String(taken(j.job)) + JSON.stringify(r));
  let refused = "";
  try { await sql(`insert into public.payments (order_id, status, amount_cents) values ('${j.order}', 'processing', 1300)`); } catch (e) { refused = String(e.stderr); }
  check("the scheduled ledger refuses an on-demand order", refused.includes("charged through its hold"), refused);
  await clear();

  // The hold ran out before the count
  j = await atWashhq(); intents.get(j.pi).status = "canceled"; r = await count(j.order, 2);
  check("the hold ran out: the saved card is charged once for all of it", r.status === 200 && taken(j.job) === 2799 + extra, JSON.stringify(r));
  await clear();

  // Late cancel
  j = await held(); await match(j.job); await sql(`update public.jobs set matched_at = now() - interval '3 minutes' where id = '${j.job}'`);
  const surprise = await call("cancel-pickup", { jobId: j.job, agreedCents: 0 }, as(C));
  check("a fee they didn't agree to: asks, and cancels nothing", surprise.status === 409 && surprise.body.feeCents === 600 && (await state(j.job)) === "accepted", JSON.stringify(surprise));
  const agreed = await call("cancel-pickup", { jobId: j.job, agreedCents: 600 }, as(C));
  check("agreed: keeps $6.00 of the hold, and Stripe gives back the rest", agreed.status === 200 && taken(j.job) === 600 && (await one(`select count(*) from public.orders where user_id = '${C}'`)) === "0", JSON.stringify(agreed) + taken(j.job));
  await clear();

  // Stripe is down while canceling
  j = await held(); down = true; const away = await call("cancel-pickup", { jobId: j.job }, as(C)); down = false;
  check("Stripe is down: the cancel still counts, and the hold waits", away.status === 200 && (await state(j.job)) === "canceled" && intents.get(j.pi).status === "requires_capture", JSON.stringify(away));
  check("a forged call to release holds: refused", (await signed("wrong")).status === 403);
  await sql(`update public.job_charges set leased_until = null where job_id = '${j.job}'`);
  const swept = await signed(JOB);
  check("the minute job gives it back", swept.status === 200 && swept.body.settled === 1 && intents.get(j.pi).status === "canceled", JSON.stringify(swept));
  await clear();

  // Nobody took it
  j = await held(); await sql(`delete from public.driver_locations; update public.jobs set search_started_at = now() - interval '6 minutes' where id = '${j.job}'; select public.dispatch_tick(); update public.jobs set updated_at = now() - interval '31 minutes' where id = '${j.job}'; select public.dispatch_tick();`);
  await signed(JOB);
  check("nobody took it: the hold is given back", (await state(j.job)) === "expired" && intents.get(j.pi).status === "canceled" && taken(j.job) === 0, await state(j.job));
  await clear();

  // The bag count is wrong. C2 is an admin from here on.
  await sql(`update public.profiles set is_admin = true where id = '${C2}'`);
  const claim = (order, said) => one(`${claims(C, "service_role")} insert into public.claims (order_id, user_id, issue, claimed_bags) values ('${order}', '${C}', 'bag_count', ${said}); select id from public.claims where order_id = '${order}'`);
  const decide = (claimId, bags, who = C2) => call("resolve-bag-count", { claimId, bags }, as(who));
  const told = (claimId) => one(`select count(*) || ' ' || coalesce(max(title), '-') from public.notifications where dedupe_key = 'bag-count-${claimId}'`);
  j = await atWashhq(); await count(j.order, 3); let c = await claim(j.order, 1);
  check("only an admin can decide a count", (await decide(c, 2, C)).status === 403 && refunds.size === 0);
  dropAfter = "refund"; const lost = await decide(c, 1); dropAfter = null;
  // A day later. Stripe has forgotten its keys.
  for (const k of done.keys()) if (k.startsWith("order-refund:")) done.delete(k);
  check("Stripe sent it and the answer was lost: we say we don't know, and tell nobody", lost.status === 503 && (await told(c)) === "0 -", JSON.stringify(lost) + await told(c));
  r = await decide(c, 1);
  check("3 counted, 1 was right: $11.00 back, once, across both charges", r.status === 200 && r.body.refundedCents === 1100 && sentBack(j.job) === 1100 && refunds.size === 2, JSON.stringify(r) + [...refunds.values()].map((x) => x.amount));
  check("the customer is told once", (await told(c)) === "1 $11.00 is on its way back", await told(c));
  r = await decide(c, 1);
  check("asking again sends nothing more", r.status === 200 && sentBack(j.job) === 1100, JSON.stringify(r));
  check("and the count can't change now", (await decide(c, 2)).status === 409 && sentBack(j.job) === 1100);
  const [reId] = refunds.keys(); refunds.get(reId).status = "succeeded";
  const landed = await webhook("refund.updated", reId);
  check("Stripe's webhook marks it done", landed.status === 200 && (await one(`select status from private.order_refunds where stripe_refund_id = '${reId}'`)) === "succeeded", JSON.stringify(landed));
  await clear();
  j = await atWashhq(); await count(j.order, 2); c = await claim(j.order, 1); refundWall = "This card can't be refunded"; r = await decide(c, 1); refundWall = null;
  check("Stripe refuses: the report stays open with the reason", r.status === 502 && (await one(`select c.status || ' ' || r.status || ' ' || r.failure from public.claims c join private.order_refunds r on r.claim_id = c.id where c.id = '${c}'`)) === "reviewing failed This card can't be refunded", JSON.stringify(r));
  r = await decide(c, 1);
  check("trying again works", r.status === 200 && sentBack(j.job) === 600, JSON.stringify(r) + sentBack(j.job));
  await clear();
  j = await atWashhq(); await count(j.order, 2); c = await claim(j.order, 1); r = await decide(c, null);
  check("the count was right: nothing goes back, and they're told", r.status === 200 && sentBack(j.job) === 0 && (await told(c)) === "1 We checked your bag count", JSON.stringify(r) + await told(c));
  await clear();

  // An admin sends money back for another reason
  const refund = (order, cents, requestId, extra = {}, who = C2) => call("refund-order", { orderId: order, cents, reason: "quality", note: "Still dirty", requestId, ...extra }, as(who));
  const heard = (id) => one(`select count(*) || ' ' || coalesce(max(title), '-') from public.notifications where dedupe_key = 'order-refund-${id}'`);
  j = await atWashhq(); await count(j.order, 3); const all = taken(j.job); let rid = crypto.randomUUID();
  check("refunds are off until the console is on", (await refund(j.order, 500, rid)).status === 409 && sentBack(j.job) === 0);
  await sql(`update public.app_settings set value = '{"enabled": true}' where key = 'admin_console'`);
  check("a customer can't refund themselves", (await refund(j.order, 500, rid, {}, C)).status === 403 && sentBack(j.job) === 0);
  check("not more than was paid", (await refund(j.order, all + 1, rid)).status === 409 && sentBack(j.job) === 0);
  dropAfter = "refund"; const gone = await refund(j.order, 500, rid); dropAfter = null;
  for (const k of done.keys()) if (k.startsWith("order-refund:")) done.delete(k);
  check("the answer was lost: we say so, and tell nobody", gone.status === 503 && (await heard(rid)) === "0 -", JSON.stringify(gone));
  r = await refund(j.order, 500, rid);
  check("the same refund again: found, sent once, and the customer hears once", r.status === 200 && sentBack(j.job) === 500 && (await heard(rid)) === "1 $5.00 is on its way back", JSON.stringify(r) + sentBack(j.job) + await heard(rid));
  await refund(j.order, 500, rid);
  check("a third tap sends nothing", sentBack(j.job) === 500);
  rid = crypto.randomUUID(); refundWall = "This card can't be refunded"; r = await refund(j.order, all - 500, rid, { reason: "late", note: "A day late" }); refundWall = null;
  check("Stripe refuses: the admin sees why", r.status === 502 && r.body.message.includes("can't be refunded") && (await heard(rid)) === "0 -", JSON.stringify(r));
  r = await refund(j.order, all - 500, rid, { reason: "late", note: "A day late" });
  check("the rest goes back across every charge, and no more", r.status === 200 && sentBack(j.job) === all && (await refund(j.order, 1, crypto.randomUUID())).status === 409, `${sentBack(j.job)} of ${all} ${JSON.stringify(r)}`);
  await sql(`update public.app_settings set value = '{"enabled": false}' where key = 'admin_console'`);
  await clear();

  // Paying drivers
  const setup = (action, who = D) => call("driver-payouts", { action }, as(who));
  const sent = () => [...transfers.values()].reduce((s, t) => s + t.amount, 0);
  check("payouts are off: a driver can't start setup", (await setup("open")).status === 409 && accounts.size === 0);
  await sql(`update public.app_settings set value = '{"mode": "live"}' where key = 'driver_payouts'`);
  check("switched to live with a test key: refused", (await setup("open")).status === 503 && accounts.size === 0);
  await sql(`update public.app_settings set value = '{"mode": "test"}' where key = 'driver_payouts'`);
  check("a customer can't set up pay", (await setup("open", C)).status === 403);
  const [s1, s2] = await Promise.all([setup("open"), setup("open")]);
  const acct = await one(`select stripe_account_id from private.driver_payout_accounts where driver_id = '${D}'`);
  check("two taps make one account, and open Stripe's setup page", accounts.size === 1 && s1.body.url === "https://stripe.test/setup/" + acct && s2.body.url === s1.body.url, JSON.stringify([s1, s2]));
  // Earned two weeks ago.
  await sql(`insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at) values ('${D}', 'trip', 1150, 'trip:e2e-1', now() - interval '14 days'), ('${D}', 'tip', 500, 'tip:e2e-1', now() - interval '14 days')`);
  check("a forged payday: refused", (await payday("wrong")).status === 403);
  let day = await payday();
  check("setup isn't finished: nobody is paid", day.status === 200 && day.body.sent === 0 && transfers.size === 0, JSON.stringify(day));
  Object.assign(accounts.get(acct), { payouts_enabled: true, details_submitted: true, capabilities: { transfers: "active" }, requirements: { currently_due: [] } });
  check("back from Stripe, the app sees it's ready", (await setup("refresh")).body.ready === true);
  check("and setup now opens their Stripe page", (await setup("open")).body.url === "https://stripe.test/express/" + acct);
  broke = true; day = await payday(); broke = false;
  check("Stripe has no money to send: it says why, and stays owed", day.status === 500 && day.body.failed === 1 && (await one(`select status || ' ' || failure from private.driver_payouts where driver_id = '${D}'`)) === "failed Insufficient funds in Stripe account", JSON.stringify(day));
  dropAfter = "transfer"; day = await payday(); dropAfter = null;
  check("the next day it's sent, and the answer is lost", day.body.unknown === 1 && sent() === 1650, JSON.stringify(day));
  // A day later. Stripe has forgotten its keys, and our claim has run out.
  for (const k of done.keys()) if (k.startsWith("driver-payout:")) done.delete(k);
  await sql(`update private.driver_payouts set leased_until = null where driver_id = '${D}'`);
  day = await payday();
  check("the day after: found in Stripe, not sent again", day.status === 200 && day.body.sent === 1 && transfers.size === 1 && sent() === 1650 && (await one(`select status from private.driver_payouts where driver_id = '${D}'`)) === "sent", JSON.stringify(day));
  day = await payday();
  check("nothing left to pay", day.body.sent === 0 && transfers.size === 1, JSON.stringify(day));

  // Scheduled orders don't come near any of this.
  check("no call to Stripe went out without a fixed key", [...done.keys()].every((k) => /^(hold|capture|difference|confirm|cancel|cancel-fee|release|order-refund|driver-payout|driver-account):/.test(k)), [...done.keys()].join(" ").slice(0, 300));
}

// ── Set up, run, clean up ─────────────────────────────────
const before = await one("select value from public.app_settings where key = 'on_demand'");
const beforePay = await one("select value from public.app_settings where key = 'driver_payouts'");
const beforeClosed = (await one("select value from public.app_settings where key = 'closed_dates'")).replaceAll("'", "''");
await sql("select cron.alter_job(jobid, active := false) from cron.job");
const wipe = `${claims(C, "service_role")} delete from public.job_charges where job_id in (select id from public.jobs where user_id = '${C}'); delete from public.jobs where user_id = '${C}'; delete from public.orders where user_id = '${C}'; delete from auth.users where id in ('${C}', '${C2}', '${D}'); delete from public.stripe_events where id like 'evt_e2e_%'; alter table private.driver_ledger disable trigger driver_ledger_keep; delete from private.driver_ledger where driver_id = '${D}'; delete from private.driver_payouts where driver_id = '${D}'; delete from private.driver_payout_accounts where driver_id = '${D}'; alter table private.driver_ledger enable trigger driver_ledger_keep;`;
await sql(wipe).catch(() => {});
await sql(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
  select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', 'od-pay-' || right(id, 1) || '@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Pay Test"}', now(), now(), '', '', '', '', false, false from unnest(array['${C}', '${C2}', '${D}']) id;
  update public.profiles set is_driver = true where id = '${D}'; update public.profiles set stripe_customer_id = 'cus_e2e' where id = '${C}';
  insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values ('${A}', '${C}', 'Home', '1 Pay St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
  insert into public.driver_shifts (driver_id) values ('${D}');
  -- These run at night and on Christmas too.
  update public.on_demand_areas set opens = '00:00', closes = '24:00'; update public.app_settings set value = '[]' where key = 'closed_dates';
  update public.app_settings set value = value || jsonb_build_object('enabled', true, 'driver_offers', 'test', 'offer_drivers', jsonb_build_array('${D}')) where key = 'on_demand';`);
const shim = await startShim(SHIM);
await new Promise((ok) => stripeServer.listen(STRIPE, "127.0.0.1", ok));
const logs = fs.mkdtempSync("/tmp/od-pay-");
const env = { ...process.env, SUPABASE_URL: "http://127.0.0.1:" + SHIM, SUPABASE_SERVICE_ROLE_KEY: "local-dummy", SUPABASE_ANON_KEY: "local-dummy", STRIPE_SECRET_KEY: "sk_test_localdummy0000", STRIPE_WEBHOOK_SECRET: WHSEC, WASHHQ_FN_SECRET: HQ, JOB_HOLDS_SECRET: JOB, DRIVER_PAYOUTS_SECRET: PAY, LAUNDRY_RETRY_SECRET: "x", FAKE_STRIPE_URL: "http://127.0.0.1:" + STRIPE, DENO_NO_PACKAGE_JSON: "1", NO_COLOR: "1" };
const children = Object.entries(PORTS).map(([fn, port]) => {
  const fd = fs.openSync(path.join(logs, fn + ".log"), "w");
  return spawn(DENO, ["run", "--allow-all", "--no-lock", "--preload", path.join(ROOT, "qa/pr45-webhook/fake-stripe-fetch.ts"), "--node-modules-dir=none", "--config", path.join(ROOT, "supabase/functions/deno.json"), path.join(ROOT, "supabase/functions", fn, "index.ts")], { env: { ...env, DENO_SERVE_ADDRESS: "tcp:127.0.0.1:" + port }, stdio: ["ignore", fd, fd] });
});
try {
  for (const [fn, port] of Object.entries(PORTS)) {
    let up = false;
    for (let i = 0; i < 480 && !up; i++) { try { await fetch("http://127.0.0.1:" + port, { method: "OPTIONS" }); up = true; } catch { await new Promise((r) => setTimeout(r, 500)); } }
    if (!up) throw new Error(fn + " did not start:\n" + fs.readFileSync(path.join(logs, fn + ".log"), "utf8").slice(-1500));
  }
  await main();
} catch (e) {
  fail++; console.log("FAIL  the harness stopped:", e.stack ?? e);
} finally {
  children.forEach((c) => c.kill()); shim.close(); stripeServer.close();
  await sql(wipe).catch((e) => { fail++; console.log("FAIL  clean up:", String(e.stderr ?? e).slice(0, 400)); });
  await sql(`update public.app_settings set value = '${before}' where key = 'on_demand'; update public.app_settings set value = '${beforePay}' where key = 'driver_payouts'; update public.app_settings set value = '${beforeClosed}' where key = 'closed_dates'; update public.on_demand_areas set opens = '08:00', closes = '20:00'; update private.backend_errors set acknowledged_at = now() where acknowledged_at is null; select cron.alter_job(jobid, active := true) from cron.job;`);
}
console.log(`\n${pass} passed, ${fail} failed. Logs: ${logs}`);
process.exit(fail ? 1 : 0);
