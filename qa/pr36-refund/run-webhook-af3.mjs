// QA re-gate repro for P36-27, adopted as a committed test.
// Needs a Stripe test key (sk_test_), the throwaway stack from the re-gate
// (Postgres 54630, webhook 54635, secrets in /tmp/pr36d1-*), and the refund
// events Stripe emits for pm_card_refundFail. It delivers refund.failed first,
// then Stripe's own earlier refund.updated/succeeded. The failure alert must
// stay open because the webhook re-fetches the refund and sees failed.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createHmac } from "node:crypto";
const SK = process.env.STRIPE_SECRET_KEY || ""; if (!SK.startsWith("sk_test_")) { console.log("refusing: not a test key"); process.exit(2); }
const PGPORT = process.env.PGPORT || "54630", DB = process.env.PGDATABASE || "postgres";
const SWEEP = process.env.SWEEP_URL || "http://127.0.0.1:54633/", WEBHOOK = process.env.WEBHOOK_URL || "http://127.0.0.1:54635/";
const SECRET_PATH = process.env.SWEEP_SECRET_PATH || "/tmp/pr36d1-secret";
const WHSEC_PATH = process.env.WHSEC_PATH || "/tmp/pr36d1-whsec";
const HOOK_PATH = process.env.HOOK_PATH || "/tmp/pr36d1-hook.json";
const HOOK_LOG_PATH = process.env.HOOK_LOG_PATH || "/tmp/pr36d1-hook.log";
const SECRET = readFileSync(SECRET_PATH, "utf8").trim();
const sql = (q) => execFileSync("psql", ["-h", "127.0.0.1", "-p", PGPORT, "-U", "postgres", "-d", DB, "-q", "-X", "-At", "-c", q], { encoding: "utf8" }).trim();
const form = (o, pre = "") => Object.entries(o).flatMap(([k, v]) => typeof v === "object" && v !== null ? form(v, pre ? pre + "[" + k + "]" : k) : [[pre ? pre + "[" + k + "]" : k, String(v)]]);
const stripe = async (method, path, body, extraHeaders = {}) => { const r = await fetch("https://api.stripe.com/v1" + path, { method, headers: { Authorization: "Bearer " + SK, "Content-Type": "application/x-www-form-urlencoded", ...extraHeaders }, body: body ? new URLSearchParams(form(body)).toString() : undefined }); return r.json(); };
const run = Date.now().toString(36); const created = { pis: new Set(), customers: [] };
let pass = 0, fail = 0, bug = 0;
const check = (id, name, ok, detail, bugId) => { if (ok) pass++; else if (bugId) bug++; else fail++; console.log((ok ? "PASS " : bugId ? "BUG(" + bugId + ") " : "FAIL ") + id + " " + name + (detail ? "  [" + detail + "]" : "")); };
const hook = (o) => writeFileSync(HOOK_PATH, JSON.stringify(o));
const piGet = (id) => stripe("GET", "/payment_intents/" + id);
const piStatus = async (id) => (await piGet(id)).status;
let CUS = null;
const mkPi = async (extra = {}) => { const p = await stripe("POST", "/payment_intents", { amount: 500, currency: "usd", "metadata[qa]": "pr36d1-" + run, "payment_method_types[]": "card", ...(CUS ? { customer: CUS } : {}), ...extra }); if (!p.id) throw new Error("pi create: " + (p.error?.message || "?")); created.pis.add(p.id); return p; };
const U = crypto.randomUUID();
const setupUser = async (u) => {
  sql("insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,email_change,email_change_token_new,recovery_token,is_sso_user,is_anonymous) values ('00000000-0000-0000-0000-000000000000','" + u + "','authenticated','authenticated','" + u.slice(0, 8) + "@qa.test','x',now(),'{}','{}',now(),now(),'','','','',false,false)");
  const c = await stripe("POST", "/customers", { description: "qa-pr36d1-" + run, "metadata[qa]": "pr36d1" }); created.customers.push(c.id); CUS = c.id;
  sql("insert into public.profiles(id, stripe_customer_id) values ('" + u + "','" + c.id + "') on conflict (id) do update set stripe_customer_id = excluded.stripe_customer_id");
};
const mkOrder = (pi, minutes, status = "pending_payment") => sql("insert into public.retail_orders (user_id, subtotal_cents, status, stripe_payment_intent_id, created_at) values ('" + U + "', 500, '" + status + "', " + (pi ? "'" + pi + "'" : "null") + ", now() - interval '" + minutes + " minutes') returning id").split("\n")[0];
const reset = () => { sql("delete from public.retail_orders where user_id='" + U + "'; delete from private.backend_errors; update private.cart_sweep_lease set locked_until='-infinity', owner=null"); writeFileSync(HOOK_LOG_PATH, ""); hook({}); };
const cleanup = async () => {
  let cleaned = { canceled: 0, refunded: 0, customers: 0 };
  for (const id of created.pis) { const p = await piGet(id); if (!p.status) continue; if (p.status === "succeeded" && (p.amount_received || 0) > 0) { const rl = await stripe("GET", "/refunds?payment_intent=" + id); const refunded = (rl.data || []).filter((x) => x.status !== "failed" && x.status !== "canceled").reduce((a, x) => a + x.amount, 0); if (refunded < p.amount_received) { const rf = await stripe("POST", "/refunds", { payment_intent: id }); if (rf.id) cleaned.refunded++; } } else if (!["canceled", "succeeded"].includes(p.status)) { const c = await stripe("POST", "/payment_intents/" + id + "/cancel"); if (c.status === "canceled") cleaned.canceled++; } }
  for (const c of created.customers) { const d = await stripe("DELETE", "/customers/" + c); if (d.deleted) cleaned.customers++; }
  let left = 0; for (const id of created.pis) { const s = await piStatus(id); if (!["canceled", "succeeded"].includes(s)) left++; }
  console.log("cleanup: " + JSON.stringify(cleaned) + " PIs created=" + created.pis.size + " open PIs left=" + left);
  sql("delete from public.retail_orders where user_id='" + U + "'; delete from public.profiles where id='" + U + "'; delete from auth.users where id='" + U + "'; delete from private.backend_errors; delete from public.stripe_events where id like 'evt_qa_" + run + "%'");
  console.log("SUMMARY pass=" + pass + " bug(red findings)=" + bug + " fail(harness)=" + fail);
};
const WHSEC = readFileSync(WHSEC_PATH, "utf8").trim();
const sign = (payload, secret = WHSEC, ts = Math.floor(Date.now() / 1000)) => "t=" + ts + ",v1=" + createHmac("sha256", secret).update(ts + "." + payload).digest("hex");
let evn = 0;
const mkEvent = (pi, opts = {}) => ({ id: opts.id || ("evt_qa_" + run + "_" + (++evn)), object: "event", api_version: "2024-06-20", created: Math.floor(Date.now() / 1000), livemode: opts.livemode ?? false, type: opts.type || "payment_intent.succeeded", data: { object: pi }, pending_webhooks: 1, request: { id: null, idempotency_key: null } });
const deliver = async (event, how = "signed") => { const body = JSON.stringify(event); const h = { "Content-Type": "application/json" }; if (how === "signed") h["stripe-signature"] = sign(body); const r = await fetch(WEBHOOK, { method: "POST", headers: h, body }); let j = {}; try { j = await r.json(); } catch {} return { status: r.status, j }; };
const row = (pi, msg = "Retail order is canceled") => sql("select coalesce(refund_status,'-') || '|' || coalesce(refund_id,'-') || '|' || coalesce(ack_note,'-') || '|' || (acknowledged_at is not null) from private.backend_errors where source='stripe-webhook' and intent_id='" + pi + "' and message='" + msg + "' order by id limit 1");
const failedRows = (pi) => Number(sql("select count(*) from private.backend_errors where intent_id='" + pi + "' and message='canceled retail refund failed'"));
const openRows = (pi) => Number(sql("select count(*) from private.backend_errors where intent_id='" + pi + "' and acknowledged_at is null"));
const paidPi = async (orderId, extra = {}) => { const p = await mkPi({ "metadata[kind]": "cart", "metadata[retail_order_id]": orderId, "metadata[user_id]": U, "metadata[amount_cents]": "500", payment_method: "pm_card_visa", confirm: true, return_url: "https://example.com/r", ...extra }); return p; };
await setupUser(U); reset();
{ const id = mkOrder(null, 120); const p = await paidPi(id, { payment_method: "pm_card_refundFail" });
  sql("update public.retail_orders set stripe_payment_intent_id='" + p.id + "' where id='" + id + "'"); sql("select public.cancel_abandoned_retail_order('" + id + "','" + p.id + "')");
  await deliver(mkEvent(await piGet(p.id)));
  let evs = [];
  const waitMs = Number(process.env.AF3_WAIT_MS || 300000);
  const started = Date.now();
  while (Date.now() - started < waitMs && !evs.some((x) => x.type === "refund.failed")) { await new Promise((res) => setTimeout(res, 6000)); const l = await stripe("GET", "/events?limit=30&types[]=refund.failed&types[]=refund.updated&types[]=charge.refund.updated&types[]=refund.created"); evs = (l.data || []).filter((x) => x.data?.object?.payment_intent === p.id); }
  console.log("  real events (Stripe list order, newest first): " + evs.map((x) => x.type + "/" + x.data.object.status + "@" + x.created).join(", "));
  const failed = evs.find((x) => x.type === "refund.failed"); const d1 = await deliver(failed);
  console.log("  after real refund.failed -> " + d1.status + " open " + openRows(p.id) + " failedRows " + failedRows(p.id));
  for (const t of ["refund.updated", "charge.refund.updated"]) { const ev = evs.find((x) => x.type === t && x.data.object.status === "succeeded"); if (!ev) { console.log("  no " + t + "/succeeded"); continue; } const d = await deliver(ev); console.log("  then Stripe's own " + t + "/succeeded (created " + ev.created + " vs failed " + failed.created + ") -> " + d.status + " open " + openRows(p.id)); }
  check("AF3", "Stripe's REAL refund.updated/succeeded snapshot delivered after the REAL refund.failed must not clear the failure alert", openRows(p.id) > 0, "open " + openRows(p.id) + " row " + row(p.id), "P36-27");
}
await cleanup();
process.exit(fail ? 1 : 0);
