// B-213 / PR #31 integration test: the real supabase/functions/stripe-webhook/index.ts under Deno,
// real Postgres (migrations applied), PostgREST stand-in (shim.mjs), locally signed Stripe events.
// No Stripe API key is used and nothing reaches Stripe: constructEventAsync only checks the HMAC,
// and refund calls go to the fake below (see fake-stripe-fetch.ts).
// usage: WT=/tmp/pr31wt/a node run-webhook-e2e.mjs [outfile.json]
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { startShim, faults, sql } from "./shim.mjs";

const WT = process.env.WT ?? "/tmp/pr31wt/a";
const DENO = "/workspace/rapidual-deploy/qa/deno-tool/node_modules/.bin/deno";
// Below 32768. Linux gives higher ports to outgoing connections, and a package download once took one of these.
const SHIM = 24501, FN = 24502, STRIPE = 24503;
const WHSEC = "whsec_" + crypto.randomBytes(16).toString("hex"); // throwaway, local only
const results = [];
const check = (id, name, ok, detail = "") => { results.push({ id, name, ok: !!ok, detail }); console.log((ok ? "PASS " : "FAIL ") + id + " " + name + (detail ? "  -> " + detail : "")); };

const uuid = () => crypto.randomUUID();
const U = uuid(), U2 = uuid();
const R1 = uuid(), R2 = uuid(), RC = uuid(), O1 = uuid(), O2 = uuid(), OT = uuid(), OPAID = uuid();

function sign(payload, secret = WHSEC, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac("sha256", secret).update(t + "." + payload).digest("hex");
  return "t=" + t + ",v1=" + v1;
}
let seq = 0;
function pi({ id, amount, received = amount, currency = "usd", customer = "cus_QA1", metadata = {}, evt, type = "payment_intent.succeeded" }) {
  const eid = evt ?? "evt_qa_" + Date.now() + "_" + (seq++);
  return { eid, body: JSON.stringify({ id: eid, object: "event", api_version: "2024-12-18.acacia", created: Math.floor(Date.now() / 1000), livemode: false, type,
    data: { object: { id, object: "payment_intent", amount, amount_received: received, currency, customer, status: "succeeded", metadata } } }) };
}
async function post(body, sig) {
  const headers = { "content-type": "application/json" };
  if (sig !== null) headers["stripe-signature"] = sig ?? sign(body);
  const r = await fetch("http://127.0.0.1:" + FN, { method: "POST", headers, body });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
}
const one = async (q) => (await sql(q)).split("\n")[0];
const evStatus = (id) => one("select coalesce((select status from public.stripe_events where id='" + id + "'),'<none>')");
const nRows = (id) => one("select count(*) from private.backend_errors where stripe_event_id='" + id + "'");
const snap = (o) => one("select md5(coalesce((select row_to_json(t)::text from (select * from public." + o.t + " where id='" + o.id + "') t),'<none>'))");

// Fake Stripe refunds API. Repeating an idempotency key returns the same refund, as Stripe does.
const stripe = { down: true, calls: [], refunds: new Map() };
const fakeStripe = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => { body += d; });
  req.on("end", () => {
    const key = req.headers["idempotency-key"] ?? "";
    stripe.calls.push({ path: req.method + " " + req.url, key, body: new URLSearchParams(body) });
    res.setHeader("content-type", "application/json");
    if (stripe.down) { res.statusCode = 503; res.end(JSON.stringify({ error: { type: "api_error", message: "fake outage" } })); return; }
    if (req.method !== "POST" || req.url !== "/v1/refunds") { res.statusCode = 404; res.end(JSON.stringify({ error: { type: "invalid_request_error", message: "not faked" } })); return; }
    if (!stripe.refunds.has(key)) stripe.refunds.set(key, { id: "re_QA" + (stripe.refunds.size + 1), object: "refund", status: "succeeded", amount: 1500, currency: "usd", payment_intent: new URLSearchParams(body).get("payment_intent") });
    res.end(JSON.stringify(stripe.refunds.get(key)));
  });
});

async function main() {
  // ---- seed ----
  const psql = (q) => sql(q);
  await psql("insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token,is_sso_user,is_anonymous) values " +
    [U, U2].map((u, i) => "('00000000-0000-0000-0000-000000000000','" + u + "','authenticated','authenticated','qa-pr31-" + i + "@rapidual.test','x',now(),'{\"provider\":\"email\",\"providers\":[\"email\"]}','{\"full_name\":\"QA " + i + "\"}',now(),now(),'','','','',false,false)").join(","));
  await psql("update public.profiles set stripe_customer_id='cus_QA1' where id='" + U + "'");
  await psql("update public.profiles set stripe_customer_id='cus_QA2' where id='" + U2 + "'");
  // retail orders
  await psql("insert into public.retail_orders (id,user_id,status,subtotal_cents,stripe_payment_intent_id) values ('" + R1 + "','" + U + "','pending_payment',1500,'pi_QA_cart1'),('" + R2 + "','" + U + "','pending_payment',1500,'pi_QA_cart2'),('" + RC + "','" + U + "','canceled',1500,'pi_QA_cartc')");
  // laundry orders (bags + tip + paid)
  await psql("insert into public.orders (id,user_id,stage,bag_count,scheduled_for,amount_cents,stripe_payment_intent_id,paid,payment_status) values ('" + O1 + "','" + U + "','delivered',3,now(),1800,'pi_QA_bag1',false,'charging'),('" + O2 + "','" + U + "','delivered',3,now(),1800,'pi_QA_bag2',false,'charging'),('" + OPAID + "','" + U + "','delivered',3,now(),1800,'pi_QA_bagpaid',true,'charged')");
  await psql("insert into public.orders (id,user_id,stage,bag_count,scheduled_for,amount_cents,paid,payment_status,pending_tip_cents,stripe_tip_payment_intent_id,tip_status) values ('" + OT + "','" + U + "','delivered',3,now(),1800,true,'charged',500,'pi_QA_tip1','pending')");
  const tables = { R1: { t: "retail_orders", id: R1 }, R2: { t: "retail_orders", id: R2 }, RC: { t: "retail_orders", id: RC }, O1: { t: "orders", id: O1 }, O2: { t: "orders", id: O2 }, OT: { t: "orders", id: OT }, OPAID: { t: "orders", id: OPAID } };
  const before = {}; for (const [k, v] of Object.entries(tables)) before[k] = await snap(v);
  const unchanged = async (...ks) => { for (const k of ks) if ((await snap(tables[k])) !== before[k]) return k; return null; };

  // ---- P31-6 / PR #45 through the real function: mismatch -> requeue -> resend ----
  const rowq = (id) => one("select coalesce((select 'acked='||(acknowledged_at is not null)||' seen='||seen_count||' first='||coalesce(first_amount_cents::text,'-')||' last='||coalesce(last_amount_cents::text,'-') from private.backend_errors where stripe_event_id='" + id + "'),'<no row>')");
  // Case A: bag charge 1500 vs order 1800 -> mismatch; requeue; Stripe resends; still mismatched -> reopens
  const a = pi({ id: "pi_QA_bag1", amount: 1500, metadata: { kind: "bags", order_id: O1 } });
  const a1 = await post(a.body);
  check("E1", "first delivery mismatch: 200, event=mismatch, 1 open row, seen 1", a1.status === 200 && (await evStatus(a.eid)) === "mismatch" && (await rowq(a.eid)) === "acked=false seen=1 first=1500 last=1500", a1.text + " " + await rowq(a.eid));
  await sql("update private.backend_errors set acknowledged_at=now() where stripe_event_id='" + a.eid + "'"); // human ack (refund pending)
  const rq = await one("select public.requeue_stripe_event('" + a.eid + "','qa')");
  check("E2", "requeue after a human ack returns true, row stays acked (no reopen yet), event=failed", rq === "t" && (await evStatus(a.eid)) === "failed" && (await rowq(a.eid)).startsWith("acked=true"), await rowq(a.eid));
  const a2 = await post(a.body);
  check("E3", "Stripe resend, still mismatched: 200, event=mismatch, row REOPENED, seen 2", a2.status === 200 && (await evStatus(a.eid)) === "mismatch" && (await rowq(a.eid)) === "acked=false seen=2 first=1500 last=1500", a2.text + " " + await rowq(a.eid));
  check("E3b", "check-backend-errors raises while the reopened row is open", (await one("select (select count(*) from private.backend_errors where acknowledged_at is null and source='stripe-webhook')>0")) === "t");
  // no redelivery: requeue again, nothing resent
  await one("select public.requeue_stripe_event('" + a.eid + "','qa2')");
  check("E4", "requeue with no resend leaves the row open", (await rowq(a.eid)).startsWith("acked=false"), await rowq(a.eid));
  // operator corrects the order, Stripe resends, settles
  await sql("update public.orders set amount_cents=1500 where id='" + O1 + "'");
  const a3 = await post(a.body);
  check("E5", "after the order is corrected, the resend settles: 200, event=processed, order paid, row acked", a3.status === 200 && (await evStatus(a.eid)) === "processed" && (await one("select paid from public.orders where id='" + O1 + "'")) === "t" && (await rowq(a.eid)).startsWith("acked=true"), a3.text + " " + await rowq(a.eid));
  const a4 = await post(a.body);
  check("E6", "a further resend of the settled event is a duplicate and does not reopen", a4.json?.duplicate === true && (await rowq(a.eid)).startsWith("acked=true seen=2"), a4.text + " " + await rowq(a.eid));
  // Case B: a different outcome on replay (amount differs) keeps first, stores last
  const b = pi({ id: "pi_QA_bag2", amount: 1500, metadata: { kind: "bags", order_id: O2 } });
  await post(b.body);
  await one("select public.requeue_stripe_event('" + b.eid + "','qa')");
  const b2 = { eid: b.eid, body: b.body.replace('"amount":1500','"amount":1700').replace('"amount_received":1500','"amount_received":1700') };
  const rb2 = await post(b2.body);
  check("E7", "replay with a different amount: still mismatch, first=1500 last=1700, seen 2", rb2.status === 200 && (await rowq(b.eid)) === "acked=false seen=2 first=1500 last=1700", await rowq(b.eid));
  // Case C: cart mismatch on a canceled order (the #36 auto-refund path shape) is recorded with the lease
  const c = pi({ id: "pi_QA_cartc", amount: 1500, metadata: { kind: "cart", retail_order_id: RC } });
  const rc = await post(c.body);
  // The refund did not happen, so the webhook must not say 200: Stripe would never send it again and the customer would stay charged.
  const rcStatus = () => one("select status from public.retail_orders where id='" + RC + "'");
  check("E8", "charge for a CANCELED cart order while Stripe is down: 500 so Stripe resends, mismatch row recorded, order untouched, no refund", rc.status === 500 && (await evStatus(c.eid)) !== "mismatch" && (await evStatus(c.eid)) !== "processed" && (await nRows(c.eid)) === "1" && (await rcStatus()) === "canceled" && stripe.refunds.size === 0, "http=" + rc.status + " event=" + (await evStatus(c.eid)) + " " + await rowq(c.eid));
  stripe.down = false;
  const rc2 = await post(c.body);
  const made = [...stripe.refunds.values()];
  check("E8b", "Stripe recovers and resends: 200, one full refund of that payment, event=mismatch, order still canceled", rc2.status === 200 && made.length === 1 && made[0].payment_intent === "pi_QA_cartc" && (await evStatus(c.eid)) === "mismatch" && (await nRows(c.eid)) === "1" && (await rcStatus()) === "canceled", "http=" + rc2.status + " refunds=" + made.length + " event=" + (await evStatus(c.eid)) + " " + await rowq(c.eid));
  await one("select public.requeue_stripe_event('" + c.eid + "','qa')");
  const rc3 = await post(c.body);
  const keys = new Set(stripe.calls.map((x) => x.key));
  check("E8c", "requeue + resend reuses the idempotency key: 200, still one refund, never a partial amount", rc3.status === 200 && stripe.refunds.size === 1 && keys.size === 1 && !keys.has("") && stripe.calls.every((x) => !x.body.has("amount")), "http=" + rc3.status + " calls=" + stripe.calls.length + " keys=" + keys.size);
  // Case D: setup_intent mismatch (P45-9)
  const si = (o) => { const eid = "evt_qa_si_" + (seq++); return { eid, body: JSON.stringify({ id: eid, object: "event", created: Math.floor(Date.now() / 1000), livemode: false, type: "setup_intent.succeeded", data: { object: { id: "seti_QA" + seq, object: "setup_intent", status: "succeeded", customer: o.customer ?? "cus_QA1", payment_method: "pm_QA", metadata: o.metadata ?? {} } } }) }; };
  const sb = si({ metadata: { kind: "laundry_setup", order_id: O2, user_id: U }, customer: "cus_QA2" });
  const rs = await post(sb.body);
  check("E9", "SetupIntent for the wrong customer: 200, mismatch row recorded", rs.status === 200 && (await nRows(sb.eid)) === "1" && (await evStatus(sb.eid)) === "mismatch", "http=" + rs.status + " rows=" + (await nRows(sb.eid)) + " event=" + (await evStatus(sb.eid)));
  const sm = si({ metadata: { kind: "laundry_setup", user_id: U } });
  const rsm = await post(sm.body);
  check("E10", "SetupIntent with no order id: 200, mismatch row recorded", rsm.status === 200 && (await nRows(sm.eid)) === "1" && (await evStatus(sm.eid)) === "mismatch", "http=" + rsm.status + " rows=" + (await nRows(sm.eid)) + " event=" + (await evStatus(sm.eid)));
  // P45-8 round 2: replay and idempotency of the setup mismatch
  const rs2 = await post(sb.body);
  check("E11", "replay of the same wrong-customer SetupIntent event: duplicate 200, still 1 row, seen 1, event stays mismatch", rs2.status === 200 && rs2.json?.duplicate === true && (await nRows(sb.eid)) === "1" && (await rowq(sb.eid)).includes("seen=1") && (await evStatus(sb.eid)) === "mismatch", rs2.text + " " + await rowq(sb.eid));
  const rsm2 = await post(sm.body);
  check("E12", "replay of the same no-order-id SetupIntent event: duplicate 200, still 1 row, seen 1", rsm2.status === 200 && rsm2.json?.duplicate === true && (await nRows(sm.eid)) === "1" && (await rowq(sm.eid)).includes("seen=1"), rsm2.text + " " + await rowq(sm.eid));
  await one("select public.requeue_stripe_event('" + sb.eid + "','qa')");
  const rs3 = await post(sb.body);
  check("E13", "requeue + Stripe resend of the setup mismatch: 200, event=mismatch, still ONE row, reopened, seen 2", rs3.status === 200 && (await nRows(sb.eid)) === "1" && (await rowq(sb.eid)).startsWith("acked=false seen=2") && (await evStatus(sb.eid)) === "mismatch", rs3.text + " " + await rowq(sb.eid));
  const sn = si({ metadata: { kind: "laundry_setup", order_id: uuid(), user_id: U } });
  const rn = await post(sn.body);
  check("E14", "SetupIntent for an order that does not exist: 200, mismatch row recorded", rn.status === 200 && (await nRows(sn.eid)) === "1" && (await evStatus(sn.eid)) === "mismatch", "http=" + rn.status + " rows=" + (await nRows(sn.eid)) + " event=" + (await evStatus(sn.eid)));
  const sw = si({ metadata: {} });
  const rw = await post(sw.body);
  check("E15", "wallet SetupIntent (no metadata) is ignored: 200, no mismatch row", rw.status === 200 && (await nRows(sw.eid)) === "0" && (await evStatus(sw.eid)) === "processed", "http=" + rw.status + " rows=" + (await nRows(sw.eid)) + " event=" + (await evStatus(sw.eid)));

}

const shim = await startShim(SHIM);
await new Promise((ok) => fakeStripe.listen(STRIPE, "127.0.0.1", ok));
const env = { ...process.env, SUPABASE_URL: "http://127.0.0.1:" + SHIM, SUPABASE_SERVICE_ROLE_KEY: "local-dummy", SUPABASE_ANON_KEY: "local-dummy",
  STRIPE_SECRET_KEY: "sk_test_localdummy0000", STRIPE_WEBHOOK_SECRET: WHSEC, FAKE_STRIPE_URL: "http://127.0.0.1:" + STRIPE, DENO_SERVE_ADDRESS: "tcp:127.0.0.1:" + FN, DENO_NO_PACKAGE_JSON: "1", DENO_DIR: "/tmp/pr31wt/deno-cache" };
const logFd = fs.openSync("/tmp/pr31wt/webhook-fn.log", "w");
const child = spawn(DENO, ["run", "--allow-all", "--no-lock", "--preload", new URL("./fake-stripe-fetch.ts", import.meta.url).pathname, "--node-modules-dir=none", "--config", WT + "/supabase/functions/deno.json", WT + "/supabase/functions/stripe-webhook/index.ts"], { env, stdio: ["ignore", logFd, logFd] });
let up = false;
// Up to 4 minutes: a cold cache downloads every package first.
for (let i = 0; i < 480 && !up; i++) { await new Promise((r) => setTimeout(r, 500)); try { const r = await fetch("http://127.0.0.1:" + FN, { method: "POST", body: "{}" }); up = r.status > 0; } catch {} }
if (!up) { console.log("function did not start"); console.log(fs.readFileSync("/tmp/pr31wt/webhook-fn.log", "utf8").slice(-3000)); child.kill(); shim.close(); fakeStripe.close(); process.exit(2); }
try { await main(); } catch (e) { console.log("HARNESS ERROR", e); results.push({ id: "ERR", name: String(e), ok: false }); }
child.kill(); shim.close(); fakeStripe.close();
const pass = results.filter((r) => r.ok).length;
console.log("\nTOTAL " + pass + "/" + results.length + " pass");
fs.writeFileSync(process.argv[2] ?? "/tmp/pr31wt/e2e-results.json", JSON.stringify(results, null, 1));
process.exit(0);
