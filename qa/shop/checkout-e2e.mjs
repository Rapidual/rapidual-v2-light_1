// Store orders, end to end: the real Edge Functions and the real local database
// against a fake Stripe. Nothing here can reach Stripe.
//
// The fake keeps the rules that matter: an idempotency key does its work once, a hold
// can't be captured for more than it holds, and a refund can't pass what was taken. It
// can also do the work and then drop the connection, and forget its keys, as Stripe does
// after a day.
//
//   DB on 54322 with every migration applied, then:  node qa/shop/checkout-e2e.mjs
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
process.env.PGPORT ??= "54322";
process.env.PGPASSWORD ??= "postgres";
process.env.PGOPTIONS = "-c request.jwt.claim.role=service_role";
const { startShim, sql } = await import("../pr45-webhook/shim.mjs");
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SHIM = 24611, STRIPE = 24612, PORTS = { "shop-checkout": 24613, "settle-shop-orders": 24614, "stripe-webhook": 24615, "partner-payouts": 24616, "run-partner-payouts": 24617, "same-day-checkout": 24618 };
const WHSEC = "whsec_" + crypto.randomBytes(16).toString("hex"), JOB = crypto.randomBytes(16).toString("hex"), PAY = crypto.randomBytes(16).toString("hex");
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS  " : "FAIL  ") + name + (ok ? "" : "  -> " + detail)); };

// ── A fake Stripe ─────────────────────────────────────────
const intents = new Map(), refunds = new Map(), done = new Map(), accounts = new Map(), transfers = new Map();
let dropAfter = null, refuse = null, n = 0;
const back = (pi) => [...refunds.values()].filter((r) => r.payment_intent === pi && r.status !== "failed").reduce((s, r) => s + r.amount, 0);
const meta = (b) => Object.fromEntries([...b].flatMap(([k, v]) => { const m = /^metadata\[(.+)\]$/.exec(k); return m ? [[m[1], v]] : []; }));
const bad = (message) => [400, { error: { type: "invalid_request_error", message } }];
const stripeServer = http.createServer(async (req, res) => {
  let raw = ""; for await (const c of req) raw += c;
  const b = new URLSearchParams(raw), url = new URL(req.url, "http://x"), p = url.pathname, key = req.headers["idempotency-key"], get = req.method === "GET";
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (p === "/v1/ephemeral_keys") return send(200, { id: "ek", secret: "ek_test_x" });
  if (p === "/v1/customers") return send(200, { id: "cus_shop", object: "customer" });
  if (p === "/v1/customers/search") return send(200, { object: "search_result", data: [] });
  if (p.startsWith("/v1/payment_methods/")) return send(200, { id: p.split("/").at(-1), customer: p.endsWith("other") ? "cus_other" : "cus_shop" });
  if (p.startsWith("/v1/refunds/")) return send(200, refunds.get(p.split("/").at(-1)));
  if (p === "/v1/refunds" && get) return send(200, { object: "list", data: [...refunds.values()].filter((r) => r.payment_intent === url.searchParams.get("payment_intent")) });
  if (p === "/v1/accounts") {
    if (!done.has(key)) { const a = { id: "acct_shop_" + ++n, object: "account", business_type: b.get("business_type"), metadata: meta(b), payouts_enabled: false, details_submitted: false, capabilities: { transfers: "inactive" }, requirements: { currently_due: ["external_account"] } }; accounts.set(a.id, a); done.set(key, [200, a]); }
    return send(...done.get(key));
  }
  const am = /^\/v1\/accounts\/([^/]+)(\/login_links)?$/.exec(p);
  if (am) return am[2] ? send(200, { object: "login_link", url: "https://stripe.test/express/" + am[1] }) : send(200, accounts.get(am[1]));
  if (p === "/v1/account_links") return send(200, { object: "account_link", url: "https://stripe.test/setup/" + b.get("account") });
  if (p === "/v1/transfers") {
    if (get) return send(200, { object: "list", data: [...transfers.values()].filter((t) => t.transfer_group === url.searchParams.get("transfer_group")) });
    if (!done.has(key)) { const t = { id: "tr_shop_" + ++n, object: "transfer", amount: +b.get("amount"), destination: b.get("destination"), transfer_group: b.get("transfer_group") }; transfers.set(t.id, t); done.set(key, [200, t]); }
    if (dropAfter === "transfer") return req.socket.destroy();
    return send(...done.get(key));
  }
  const m = /^\/v1\/(?:(refunds)|payment_intents(?:\/([^/]+))?(?:\/(capture|cancel))?)$/.exec(p);
  if (!m) return send(404, { error: { message: "no such path " + p } });
  const [, refund, id, verb] = m;
  if (get) return send(200, intents.get(id));
  if (!key) return send(400, { error: { message: "no idempotency key" } });
  if (!done.has(key)) {
    const i = intents.get(refund ? b.get("payment_intent") : id), amt = +(b.get("amount") ?? b.get("amount_to_capture"));
    done.set(key, (() => {
      if (refund) {
        if (refuse || back(i.id) + amt > i.amount_received) return bad(refuse ?? "Refund amount is greater than unrefunded amount on charge");
        const r = { id: "re_shop_" + ++n, object: "refund", payment_intent: i.id, amount: amt, status: "pending", metadata: meta(b), failure_reason: null };
        refunds.set(r.id, r); return [200, r];
      }
      if (!id) {
        const made = { id: "pi_shop_" + crypto.randomBytes(5).toString("hex") + ++n, object: "payment_intent", amount: amt, amount_received: 0, currency: "usd", customer: b.get("customer"), status: "requires_payment_method", capture_method: b.get("capture_method"), metadata: meta(b), livemode: false, client_secret: "secret_" + n };
        intents.set(made.id, made); return [200, made];
      }
      if (verb === "cancel") return i.status === "succeeded" ? bad("already succeeded") : (i.status = "canceled", [200, i]);
      if (i.status !== "requires_capture" || amt > i.amount) return bad("cannot capture");
      i.status = "succeeded"; i.amount_received = amt; return [200, i];
    })());
  }
  if (dropAfter && (refund ?? verb ?? "create") === dropAfter) return req.socket.destroy();
  send(...done.get(key));
});
const customerPays = (id) => { intents.get(id).status = "requires_capture"; };

// ── Calling our functions ─────────────────────────────────
const u = (k) => "e6400000-0000-4000-8000-0000000000" + k;
const C = u("01"), C2 = u("02"), O = u("03"), B = u("04"), ADDR = u("aa"), S1 = u("51"), S2 = u("52"), MUG = u("61"), CARD = u("62"), BALL = u("63"), NEAR = u("71"), FAR = u("72"), LAMP = u("81"), RUG = u("82"), VASE = u("83");
const call = async (fn, body, headers = {}) => {
  const r = await fetch("http://127.0.0.1:" + PORTS[fn], { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const as = (id) => ({ authorization: "Bearer user-" + id });
const webhook = (type, object) => {
  const raw = JSON.stringify({ id: "evt_shop_" + crypto.randomBytes(8).toString("hex"), object: "event", created: Math.floor(Date.now() / 1000), livemode: false, type, data: { object } });
  const t = Math.floor(Date.now() / 1000), v1 = crypto.createHmac("sha256", WHSEC).update(t + "." + raw).digest("hex");
  return call("stripe-webhook", raw, { "stripe-signature": `t=${t},v1=${v1}` });
};
const settle = (secret = JOB) => { const raw = JSON.stringify({ requested_at: Math.floor(Date.now() / 1000) }); return call("settle-shop-orders", raw, { "x-job-signature": crypto.createHmac("sha256", secret).update(raw).digest("hex") }); };
const payday = (secret = PAY) => { const raw = JSON.stringify({ requested_at: Math.floor(Date.now() / 1000) }); return call("run-partner-payouts", raw, { "x-job-signature": crypto.createHmac("sha256", secret).update(raw).digest("hex") }); };
const unlease = () => sql("update private.shop_payments set leased_until = null; update private.shop_refunds set leased_until = null");
const one = async (q) => (await sql(q)).split("\n").at(-1);
const claims = (id) => `select set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', false), set_config('request.jwt.claim.sub', '${id}', false), set_config('request.jwt.claim.role', 'authenticated', false);`;
// 2 mugs at 19.99, a card at 5.01, balloons at 12.50: 57.49. Tax at 7.75% is 4.46. Delivery is 5.99.
const CART = [{ productId: MUG, qty: 2 }, { productId: CARD, qty: 1 }, { productId: BALL, qty: 1 }], TOTAL = 5749 + 446 + 599;
const order = (over = {}, who = C) => call("shop-checkout", { action: "order", requestId: crypto.randomUUID(), addressId: ADDR, items: CART, seenCents: TOTAL, ...over }, as(who));
const intentOf = (id) => one(`select stripe_payment_intent_id from private.shop_payments where order_id = '${id}'`);
const state = (id) => one(`select o.state || ' ' || p.status || ' ' || p.captured_cents from public.shop_orders o join private.shop_payments p on p.order_id = o.id where o.id = '${id}'`);
const placed = async () => { const r = await order(); const pi = await intentOf(r.body.orderId); customerPays(pi); await call("shop-checkout", { action: "confirm", orderId: r.body.orderId }, as(C)); return { id: r.body.orderId, pi }; };
/** has: product to how many the store has. */
const answer = (id, store, who, has) => one(`${claims(who)} select public.answer_shop_order('${id}', '${store}', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'qty', h.value::int)) from public.shop_order_items i join jsonb_each_text('${JSON.stringify(has)}') h on h.key = i.product_id::text where i.order_id = '${id}' and i.store_id = '${store}'), '[]'))`);
const confirmed = async () => { const o = await placed(); await answer(o.id, S1, O, { [MUG]: 1 }); await answer(o.id, S2, B, { [BALL]: 1 }); return o; };
const giveBack = (id, product, qty, storePays = true) => one(`${claims(O)} select public.refund_shop_order('${id}', (select jsonb_build_array(jsonb_build_object('id', i.id, 'qty', ${qty})) from public.shop_order_items i where i.order_id = '${id}' and i.product_id = '${product}'), 'arrived broken', ${storePays})`);

// ── Same-day orders from a big store ──────────────────────
async function sameDay() {
  const items = [{ itemId: LAMP, qty: 1 }, { itemId: RUG, qty: 1 }];
  const ask = (over = {}, who = C) => call("same-day-checkout", { action: "quote", addressId: ADDR, items, ...over }, as(who));
  const buy = (over = {}, who = C) => call("same-day-checkout", { action: "order", requestId: crypto.randomUUID(), addressId: ADDR, items, seenCents: 6912, ...over }, as(who));
  const ops = (sqlText, who = O) => sql(`${claims(who)} ${sqlText}`).then((r) => r.split("\n").at(-1), (e) => "REFUSED " + String(e.stderr ?? e).split("\n")[0]);
  const receipt = (id, lines, tax, total) => ops(`select public.ops_log_receipt('${id}', '${NEAR}', (select jsonb_agg(jsonb_build_object('id', i.id, 'qty', 1, 'cents', v.c)) from (values ${lines.map(([p, c]) => `('${p}'::uuid, ${c})`).join(", ")}) v(p, c) join public.shop_order_items i on i.chain_item_id = v.p and i.order_id = '${id}'), ${tax}, ${total}, 'W-100', 'Rapidual')`);
  const held = intents.size;
  await sql("update public.app_settings set value = value || '{\"enabled\": true, \"order_from\": \"00:00\", \"cutoff\": \"23:59:59\"}' where key = 'same_day'");
  const { body: { quote } } = await ask();
  // A lamp at 30.00 and a rug at 20.00. Tax is estimated at 7.75%, 3.88. Delivery is 5.99. The buffer is 15%, 7.50. Late at night the branch is about to close.
  if (quote.problem === "branch") { console.log("SKIP  same-day orders: it's within an hour of midnight"); return; }
  check("the quote: the estimate, and what's held", quote.problem === null && quote.total_cents === 5987 && quote.hold_cents === 6737, JSON.stringify(quote));
  check("Routing's branch, not the far one", quote.branches[0].store_id === NEAR);
  check("a total they didn't see is refused, and nothing is held", (await buy()).body.code === "price" && intents.size === held);
  check("the price can't be sent in", (await buy({ seenCents: 100, items: [{ itemId: LAMP, qty: 1, price_cents: 1 }] })).body.code === "price");
  check("someone else's address is refused", (await buy({ seenCents: 6737 }, C2)).status >= 400 && intents.size === held);
  check("not signed in: refused", (await call("same-day-checkout", { action: "order" })).status === 401);
  const rid = crypto.randomUUID(), [a, b] = await Promise.all([...[1, 2].map(() => buy({ requestId: rid, seenCents: 6737, door: { gateCode: "#12", handoff: "doorman" } }))]);
  const id = a.body.orderId, pi = await intentOf(id);
  check("a double tap is one order and one hold, for the hold they saw", b.body.orderId === id && intents.size === held + 1 && intents.get(pi).amount === 6737 && intents.get(pi).capture_method === "manual", JSON.stringify([a, b]));

  // The gate: nothing can be bought until Stripe says so
  check("unpaid: ops can't see it", JSON.parse(await ops("select public.same_day_queue()")).orders.length === 0);
  check("unpaid: ops can't start it", (await ops(`select public.ops_start_same_day('${id}')`)).includes("isn't secured"));
  check("the shopper can't say they paid", (await call("shop-checkout", { action: "confirm", orderId: id }, as(C))).status === 409 && (await sql(`${claims(C)} set role authenticated; select public.shop_hold_placed('${pi}', 6737)`).then(() => false, () => true)));
  customerPays(pi);
  await webhook("payment_intent.amount_capturable_updated", intents.get(pi));
  check("the webhook that's already live opens the gate", (await state(id)) === "placed held 0" && JSON.parse(await ops("select public.same_day_queue()")).orders.length === 1, await state(id));
  check("and ops is told it's test money", JSON.parse(await ops("select public.same_day_queue()")).orders[0].live_money === false);
  check("a shopper can't run ops", (await ops(`select public.ops_start_same_day('${id}')`, C)).startsWith("REFUSED"));
  await ops(`select public.ops_start_same_day('${id}')`);
  check("a store total over the hold is refused before anything's bought", (await ops(`select public.ops_clear_total('${id}', '${NEAR}', 6139)`)).includes("more than we're holding"));

  // Out of rugs. The vase is a dollar more.
  const offer = await ops(`select public.ops_offer_swap((select id from public.shop_order_items where order_id = '${id}' and chain_item_id = '${RUG}'), '${VASE}')`);
  check("no total is cleared while the customer's deciding", (await ops(`select public.ops_clear_total('${id}', '${NEAR}', 5500)`)).includes("hasn't answered"));
  check("one tap", (await ops(`select public.answer_swap('${offer}', true)`, C)) === "approved");
  await ops(`select public.ops_clear_total('${id}', '${NEAR}', 5495)`);
  await settle();
  check("still nothing charged", intents.get(pi).amount_received === 0);
  check("the receipt is logged", (await receipt(id, [[LAMP, 3000], [VASE, 2100]], 395, 5495)) === "confirmed");
  dropAfter = "capture"; await settle(); dropAfter = null; done.clear(); await unlease(); await settle();
  check("the receipt and delivery are charged, once, to the cent", intents.get(pi).amount_received === 5495 + 599 && (await state(id)) === "confirmed captured 6094", await state(id));
  check("no driver until it's ready", (await one(`select count(*) from public.stops where shop_order_id = '${id}'`)) === "0");
  await ops(`select public.ops_ready_same_day('${id}', '${NEAR}')`);
  check("then the driver has the branch, the pickup number, the way in, and what to collect", (await one(`select string_agg(replace(notes, chr(10), '|'), ' / ' order by seq) from public.stops where shop_order_id = '${id}'`)) === "Pickup number W-100|Name: Rapidual|1 × Lamp|1 × Vase / From Test Retailer|Leave with the doorman or front desk|Gate code #12");

  // Endings
  const next = async () => { const r = await buy({ seenCents: 6737 }), p = await intentOf(r.body.orderId); customerPays(p); await call("shop-checkout", { action: "confirm", orderId: r.body.orderId }, as(C)); return { id: r.body.orderId, pi: p }; };
  let o = await next();
  await ops(`select public.cancel_shop_order('${o.id}')`, C); await settle();
  check("canceled before we start: every cent of the hold goes back", intents.get(o.pi).status === "canceled" && (await state(o.id)) === "canceled released 0", await state(o.id));
  o = await next();
  await ops(`select public.ops_start_same_day('${o.id}')`);
  check("canceled while we're buying: refused", (await ops(`select public.cancel_shop_order('${o.id}')`, C)).startsWith("REFUSED"));
  await sql(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); update public.shop_orders set confirm_by = now() - interval '1 minute' where id = '${o.id}'; select public.same_day_tick()`);
  check("the clock never ends one that's being bought", (await state(o.id)) === "placed held 0", await state(o.id));
  await ops(`select public.ops_log_receipt('${o.id}', '${NEAR}', '[]', 0, 0, null, null)`); await settle();
  check("everything was out: nothing's charged, delivery included", intents.get(o.pi).status === "canceled" && (await state(o.id)) === "canceled released 0", await state(o.id));
  o = await next();
  await sql(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); update public.shop_orders set confirm_by = now() - interval '1 minute' where id = '${o.id}'; select public.same_day_tick()`); await settle();
  check("nobody got to it: the hold goes back by itself", intents.get(o.pi).status === "canceled" && (await one(`select end_reason from public.shop_orders where id = '${o.id}'`)) === "late");
}

async function main() {
  // Ordering
  const wrong = await order({ seenCents: 100 });
  check("a total they didn't see: refused, nothing held", wrong.status === 409 && wrong.body.code === "price" && intents.size === 0, JSON.stringify(wrong));
  check("not signed in: refused", (await call("shop-checkout", { action: "order" })).status === 401);
  const short = await order({ items: [{ productId: MUG, qty: 20 }] });
  check("more than they have: says which", short.status === 409 && short.body.message === "There aren't enough of Test Mug left.", JSON.stringify(short));
  check("made-up counts are refused", (await order({ items: [{ productId: MUG, qty: -1 }] })).body.code === "items" && (await order({ items: [{ productId: "x' or 1=1", qty: 1 }] })).status === 400);
  check("someone else's address is refused", (await order({}, C2)).status >= 400 && intents.size === 0);
  const id = crypto.randomUUID(), [first, again] = await Promise.all([order({ requestId: id }), order({ requestId: id })]);
  const oid = first.body.orderId, pi = await intentOf(oid);
  check("a double tap is one order and one hold", first.status === 200 && again.body.orderId === oid && again.body.clientSecret === first.body.clientSecret && intents.size === 1, JSON.stringify([first, again]));
  check("the hold is for exactly the total shown, and only a hold", intents.get(pi).amount === TOTAL && intents.get(pi).capture_method === "manual");
  const early = await call("shop-checkout", { action: "confirm", orderId: oid }, as(C));
  check("no store is told until the money is held", early.status === 409 && (await state(oid)) === "placing new 0");
  check("nobody else can confirm it", (await call("shop-checkout", { action: "confirm", orderId: oid }, as(C2))).status === 404);
  customerPays(pi);
  await webhook("payment_intent.amount_capturable_updated", intents.get(pi));
  const late = await call("shop-checkout", { action: "confirm", orderId: oid }, as(C));
  check("Stripe's webhook and the app both say so: placed once", late.body.state === "placed" && (await one(`select stock from public.products where id = '${MUG}'`)) === "8", JSON.stringify(late));
  check("someone else's card is refused", (await order({ paymentMethodId: "pm_other" })).status === 409);

  // The stores answer, and only what's coming is charged
  await settle();
  check("no money moves while the stores answer", intents.get(pi).status === "requires_capture");
  await answer(oid, S1, O, { [MUG]: 1 });
  await answer(oid, S2, B, { [BALL]: 1 });
  check("a stranger can't settle", (await settle("wrong")).status === 403 && intents.get(pi).amount_received === 0);
  dropAfter = "capture";
  const dropped = await settle();
  dropAfter = null;
  check("Stripe takes the money and the line drops: not written down yet", dropped.status === 500 && intents.get(pi).amount_received === 4100 && (await state(oid)) === "confirmed held 0", JSON.stringify(dropped) + await state(oid));
  done.clear(); await unlease();
  const next = await settle();
  check("the next run, a day later, finds it and charges nothing more", next.status === 200 && intents.get(pi).amount_received === 4100 && (await state(oid)) === "confirmed captured 4100", JSON.stringify(next) + await state(oid));
  await webhook("payment_intent.succeeded", intents.get(pi));
  await unlease(); await settle();
  check("the webhook and another run change nothing", (await state(oid)) === "confirmed captured 4100" && intents.get(pi).amount_received === 4100);

  // Refunds
  check("the refund is the item and its tax", (await giveBack(oid, MUG, 1)) === String(4100 - 1250 - 97 - 599));
  dropAfter = "refund";
  await settle();
  dropAfter = null; done.clear(); await unlease();
  await settle();
  check("a refund whose answer was lost is sent once, even after a day", refunds.size === 1 && back(pi) === 2154 && (await one(`select status from private.shop_refunds where order_id = '${oid}'`)) === "pending");
  const re = [...refunds.values()][0]; re.status = "succeeded";
  await webhook("refund.updated", re);
  check("Stripe's webhook finishes it", (await one(`select status from private.shop_refunds where order_id = '${oid}'`)) === "succeeded");
  refuse = "This charge is disputed";
  await giveBack(oid, BALL, 1); await settle();
  refuse = null;
  check("a refusal is written down, and someone is told", (await one(`select r.status || ' ' || r.failure from private.shop_refunds r where order_id = '${oid}' and r.status <> 'succeeded'`)) === "failed This charge is disputed" && (await one("select count(*) from private.backend_errors where source = 'shop-refund' and acknowledged_at is null")) === "1");
  await sql(`${claims(O)} select public.retry_shop_refund((select id from private.shop_refunds where status = 'failed' and order_id = '${oid}'))`);
  await settle();
  check("trying again works, and everything they paid is back, no more", back(pi) === 4100, String(back(pi)));

  // Endings
  let o = await placed();
  await one(`${claims(C)} select public.cancel_shop_order('${o.id}')`);
  await settle();
  check("canceled before a store packs: the hold is given back", intents.get(o.pi).status === "canceled" && (await state(o.id)) === "canceled released 0", await state(o.id));
  o = await placed();
  await answer(o.id, S1, O, {}); await answer(o.id, S2, B, {}); await settle();
  check("no store has any of it: nothing is charged, not even delivery", intents.get(o.pi).status === "canceled" && (await state(o.id)) === "canceled released 0", await state(o.id));
  // One mug is out. They said a swap is fine, so the store sends a dearer card in its place: they pay the mug's price at most.
  await sql("update public.app_settings set value = '{\"enabled\": true}' where key = 'shop_plus'");
  const sw = await order({ items: CART.map((i) => (i.productId === MUG ? { ...i, ifOut: "swap" } : i)) });
  o = { id: sw.body.orderId, pi: await intentOf(sw.body.orderId) };
  customerPays(o.pi);
  await call("shop-checkout", { action: "confirm", orderId: o.id }, as(C));
  const swapped = await one(`${claims(O)} select public.answer_shop_order('${o.id}', '${S1}', (select jsonb_agg(case when i.product_id = '${MUG}' then jsonb_build_object('id', i.id, 'qty', 1, 'swap', jsonb_build_object('product_id', '${CARD}', 'qty', 1)) else jsonb_build_object('id', i.id, 'qty', 1) end) from public.shop_order_items i where i.order_id = '${o.id}' and i.store_id = '${S1}'))`);
  await answer(o.id, S2, B, { [BALL]: 1 });
  await settle();
  // 19.99 + 5.01 + the swap at 5.01 + 12.50 = 42.51, tax 3.29, delivery 5.99.
  check("a swap is charged at the lower price, and never above the hold", intents.get(o.pi).amount_received === 4251 + 329 + 599 && (await state(o.id)) === `confirmed captured ${4251 + 329 + 599}`, `${swapped} ${await state(o.id)} ${intents.get(o.pi).amount_received}`);
  o = await confirmed();
  intents.get(o.pi).status = "canceled";
  await settle();
  check("the hold ran out: the order is canceled, not sent unpaid", (await state(o.id)) === "canceled released 0", await state(o.id));
  const slow = await order();
  const slowPi = await intentOf(slow.body.orderId);
  await one(`${claims(C)} select public.cancel_shop_order('${slow.body.orderId}')`);
  customerPays(slowPi);
  await webhook("payment_intent.amount_capturable_updated", intents.get(slowPi));
  await settle();
  check("canceled while the bank was still asking: the late hold is given back, and no store hears", intents.get(slowPi).status === "canceled" && (await one(`select count(*) from public.notifications where dedupe_key like 'shop-new-${slow.body.orderId}%'`)) === "0");
  await sameDay();
  // Paying the stores
  const setup = (action, who = O) => call("partner-payouts", { action }, as(who));
  check("payouts are off until they're turned on", (await setup("open")).body.code === "off" && (await payday()).body.sent === 0);
  await sql(`update public.app_settings set value = '{"mode": "test"}' where key = 'partner_payouts'`);
  check("a shopper can't set up a store's pay", (await setup("open", C)).status === 403);
  const [one1, two2] = await Promise.all([setup("open"), setup("open")]);
  check("two taps make one account, and Stripe asks what kind of business it is", one1.body.url === two2.body.url && accounts.size === 1 && [...accounts.values()][0].business_type === null, JSON.stringify([one1, two2]));
  const acct = [...accounts.values()][0];
  Object.assign(acct, { payouts_enabled: true, details_submitted: true, capabilities: { transfers: "active" }, requirements: { currently_due: [] } });
  check("Stripe says it's ready", (await setup("refresh")).body.ready === true && (await setup("open")).body.url.includes("/express/"));
  const sold = await confirmed(); await settle();
  await sql(`update public.shop_orders set closed_at = private.pay_week_start() - interval '1 day' where id = '${sold.id}'`);
  check("a stranger can't start a payday", (await payday("wrong")).status === 403 && transfers.size === 0);
  dropAfter = "transfer";
  const lost = await payday();
  dropAfter = null; done.clear();
  await sql("update private.partner_payouts set leased_until = null");
  const found = await payday();
  // One mug at 19.99, with no commission in the first 60 days. The mug refunded above was this store's fault, and it was sold and taken back in full.
  check("a payout whose answer was lost is sent once, even a day later", lost.body.unknown === 1 && found.body.sent === 1 && transfers.size === 1 && [...transfers.values()][0].amount === 1999 && [...transfers.values()][0].destination === acct.id, JSON.stringify([lost.body, found.body, [...transfers.values()]]));
  await payday();
  check("and never again", transfers.size === 1 && (await one(`select status || amount_cents from private.partner_payouts where partner_id = '${O}'`)) === "sent1999");
  check("in all, what was taken is what the orders say", [...intents.values()].reduce((s, i) => s + i.amount_received, 0) === +(await one(`select sum(p.captured_cents) from private.shop_payments p join public.shop_orders o on o.id = p.order_id where o.user_id = '${C}'`)));
}

const wipe = `
  delete from public.stops where shop_order_id in (select id from public.shop_orders where user_id = '${C}');
  select set_config('request.jwt.claims', '{"role":"service_role"}', false);
  alter table private.partner_ledger disable trigger partner_ledger_keep; delete from private.partner_ledger where partner_id in ('${O}', '${B}'); alter table private.partner_ledger enable trigger partner_ledger_keep;
  delete from private.partner_payouts where partner_id in ('${O}', '${B}'); delete from private.partner_payout_accounts where partner_id in ('${O}', '${B}');
  delete from private.shop_refunds where order_id in (select id from public.shop_orders where user_id = '${C}');
  delete from private.shop_payments where order_id in (select id from public.shop_orders where user_id = '${C}');
  delete from public.shop_orders where user_id = '${C}';
  delete from public.stores where chain_id = 'test_retailer'; delete from public.chains where id = 'test_retailer';
  delete from public.partners where id in ('${O}', '${B}');
  delete from auth.users where id in ('${C}', '${C2}', '${O}', '${B}');`;
const saved = JSON.parse(await one("select json_object_agg(key, value) from public.app_settings where key in ('shop', 'marketplace_open', 'closed_dates', 'partner_payouts', 'pickup_windows', 'same_day')"));
// The timers would race the test. They're turned back on at the end.
await sql(`${wipe} select cron.alter_job(jobid, active := false) from cron.job;
  update public.app_settings set value = 'true' where key = 'marketplace_open'; update public.app_settings set value = '[]' where key = 'closed_dates';
  update public.app_settings set value = value || '{"enabled": true, "tax_bps": {"92660": 775}, "order_from": "00:00", "order_until": "24:00"}' where key = 'shop'; update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key = 'pickup_windows';
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
    select '00000000-0000-0000-0000-000000000000', v::uuid, 'authenticated', 'authenticated', 'shop-' || right(v, 2) || '@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false from unnest(array['${C}', '${C2}', '${O}', '${B}']) v;
  update public.profiles set is_admin = true where id = '${O}';
  insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values ('${ADDR}', '${C}', 'Home', '1 Test Way', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
  insert into public.partners (id, name, contact_name, phone, status, approved_at) values ('${O}', 'Test One', 'Tess', '9495550100', 'approved', now()), ('${B}', 'Test Two', 'Rae', '9495550101', 'approved', now() - interval '90 days');
  insert into public.partner_members (partner_id, user_id) values ('${O}', '${O}'), ('${B}', '${B}');
  insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values ('${S1}', '${O}', 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, 'live'), ('${S2}', '${B}', 'Test Party', 'party', '2 Test Way', 'Costa Mesa', '92627', 33.63, -117.91, 'live');
  insert into public.store_hours select s::uuid, d, '00:00', '24:00' from unnest(array['${S1}', '${S2}']) s, generate_series(0, 6) d;
  insert into public.products (id, store_id, external_id, name, price_cents, stock, status) values ('${MUG}', '${S1}', '1', 'Test Mug', 1999, 10, 'live'), ('${CARD}', '${S1}', '2', 'Test Card', 501, null, 'live'), ('${BALL}', '${S2}', '3', 'Test Balloons', 1250, null, 'live');
  insert into public.chains (id, name, category, status, logo_path, logo_rights, launch) values ('test_retailer', 'Test Retailer', 'Home', 'live', 'logos/test.png', 'Made for this test', true);
  insert into public.stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values ('${NEAR}', 'test_retailer', 'Test Retailer Near', 'home', '3 Test Way', 'Newport Beach', '92660', 33.63, -117.88, 'live', now()), ('${FAR}', 'test_retailer', 'Test Retailer Far', 'home', '4 Test Way', 'Huntington Beach', '92648', 33.70, -118.02, 'live', now());
  insert into public.store_hours select s::uuid, d, '00:00', '24:00' from unnest(array['${NEAR}', '${FAR}']) s, generate_series(0, 6) d;
  insert into public.chain_items (id, chain_id, sku, name, price_cents, product_url, status, image_path, image_rights) select v.id::uuid, 'test_retailer', v.name, v.name, v.cents, 'https://example.test/x', 'live', 'items/test_retailer/' || v.name || '.png', 'Made for this test' from (values ('${LAMP}', 'Lamp', 3000), ('${RUG}', 'Rug', 2000), ('${VASE}', 'Vase', 2100)) v(id, name, cents);`);

const shim = await startShim(SHIM);
await new Promise((r) => stripeServer.listen(STRIPE, "127.0.0.1", r));
const logs = fs.mkdtempSync("/tmp/shop-pay-");
const env = { ...process.env, SUPABASE_URL: "http://127.0.0.1:" + SHIM, SUPABASE_SERVICE_ROLE_KEY: "local-dummy", SUPABASE_ANON_KEY: "local-dummy", STRIPE_SECRET_KEY: "sk_test_localdummy0000", STRIPE_WEBHOOK_SECRET: WHSEC, SHOP_ORDERS_SECRET: JOB, PARTNER_PAYOUTS_SECRET: PAY, FAKE_STRIPE_URL: "http://127.0.0.1:" + STRIPE, DENO_NO_PACKAGE_JSON: "1", NO_COLOR: "1" };
const children = Object.entries(PORTS).map(([fn, port]) => {
  const fd = fs.openSync(path.join(logs, fn + ".log"), "w");
  return spawn(process.env.DENO ?? "deno", ["run", "--allow-all", "--no-lock", "--preload", path.join(ROOT, "qa/pr45-webhook/fake-stripe-fetch.ts"), "--node-modules-dir=none", "--config", path.join(ROOT, "supabase/functions/deno.json"), path.join(ROOT, "supabase/functions", fn, "index.ts")], { env: { ...env, DENO_SERVE_ADDRESS: "tcp:127.0.0.1:" + port }, stdio: ["ignore", fd, fd] });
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
  await sql(`${Object.entries(saved).map(([k, v]) => `update public.app_settings set value = '${JSON.stringify(v).replaceAll("'", "''")}' where key = '${k}';`).join(" ")} update private.backend_errors set acknowledged_at = now() where acknowledged_at is null; select cron.alter_job(jobid, active := true) from cron.job;`);
}
console.log(`\n${pass} passed, ${fail} failed. Logs: ${logs}`);
process.exit(fail ? 1 : 0);
