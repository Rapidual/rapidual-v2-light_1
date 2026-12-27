#!/usr/bin/env node
/**
 * Does what we just deployed work, and is it locked? Run it right after a deploy, against a test-mode project.
 *
 *   pnpm pilot-smoke                           only reads. Nothing is created anywhere
 *   pnpm pilot-smoke --write <project-ref>     also makes two throwaway customers, books a pickup, and takes all of it back out
 *   --json                                     for a machine
 *
 * Safe to run as often as you like. A run that was cut off is cleaned up by the next one.
 * It stops before its first call if the Stripe key is live. It never changes a webhook, a setting, or anyone's row but its own.
 *
 * From your own terminal, by name. Without the last two it checks less, and says so:
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY (sk_test_…)
 *
 * Exit 0: it works. 1: something is wrong, or wasn't checked. 2: used wrong, or not safe to run.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFunctions, expected, summary } from "./pilot-preflight.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NOBODY = "00000000-0000-4000-8000-000000000000";
/** Only ours. Nobody can sign up with a .test address and get mail at it. */
export const OURS = /^smoke-[0-9a-f]{12}-[ab]@rapidual\.test$/;
/** Tables anyone may look at before signing in: the menu, not the people. */
const MENU = ["plans", "retail_products", "retailer_locations", "retailers", "routes", "service_area_zips", "on_demand_areas", "chains", "chain_items", "stores", "store_hours", "products"];
/** What the webhook has to hear about, or a charge can go through without us knowing. */
const EVENTS = ["payment_intent.succeeded", "payment_intent.amount_capturable_updated", "setup_intent.succeeded", "refund.updated", "refund.failed"];

const ok = (group, name, detail = "") => ({ status: "ok", group, name, detail }), fail = (group, name, detail) => ({ status: "fail", group, name, detail });
const skip = (group, name, detail) => ({ status: "skip", group, name, detail }), look = (group, name, detail) => ({ status: "look", group, name, detail });
const list = (all, most = 6) => `${all.slice(0, most).join(", ")}${all.length > most ? `, and ${all.length - most} more` : ""}`;

export function parseArgs(argv) {
  const out = { write: "", json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--write") { out.write = argv[++i] ?? ""; if (!out.write || out.write.startsWith("-")) throw new Error("--write needs the project's ref, so it can't be the wrong one"); }
    else if (argv[i] === "--json") out.json = true; else if (argv[i] === "--help" || argv[i] === "-h") out.help = true;
    else if (argv[i] !== "--") throw new Error(`unknown argument: ${argv[i]}`);
  }
  return out;
}
/** "abcd" for https://abcd.supabase.co, and "local" for this machine. */
export function refOf(url) {
  const host = new URL(url).hostname;
  return /^(127\.0\.0\.1|localhost)$/.test(host) ? "local" : /^([a-z0-9]{16,24})\.supabase\.co$/.exec(host)?.[1] ?? host;
}
/** Everything that has to be true before the first call. Null when it's safe. */
export function unsafe(env, write) {
  const missing = ["SUPABASE_URL", "SUPABASE_ANON_KEY"].filter((n) => !env[n]?.trim());
  if (missing.length) return `Set ${missing.join(" and ")}.`;
  if (env.STRIPE_SECRET_KEY && !/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY.trim())) return "STRIPE_SECRET_KEY isn't a test key. This only runs in test mode.";
  let ref;
  try { ref = refOf(env.SUPABASE_URL); } catch { return "SUPABASE_URL isn't an address."; }
  if (ref !== "local" && !env.SUPABASE_URL.startsWith("https://")) return "SUPABASE_URL has to be https.";
  if (!write) return null;
  if (write !== ref) return `You said ${write}, and SUPABASE_URL is ${ref}. Nothing was run.`;
  // Without the first, nothing it makes could be taken back out. Without the second, nobody knows it's a test project.
  const need = ["SUPABASE_SERVICE_ROLE_KEY", "STRIPE_SECRET_KEY"].filter((n) => !env[n]?.trim());
  return need.length ? `--write needs ${need.join(" and ")}.` : null;
}
/** Tables with somebody in them. A new one counts the day it's made. */
export function aboutPeople(tables) {
  const who = /^(user_id|driver_id|assigned_driver_id|customer_id|customer_name|full_name|email|phone|line1|address|gate_code|token|stripe_\w+)$/;
  return Object.entries(tables).filter(([name, cols]) => !MENU.includes(name) && cols.some((c) => who.test(c))).map(([name]) => name).sort();
}
export function checkWebhook(endpoints, url) {
  const want = `${url}/functions/v1/stripe-webhook`, mine = endpoints.filter((e) => e.url === want);
  if (mine.length === 0) return fail("Stripe", "Webhook", "None points at this project, so a payment that finishes late is never heard about.");
  if (mine.length > 1) return look("Stripe", "Webhook", `${mine.length} point at this project. Each event comes ${mine.length} times. It's only worked on once, but remove the extra.`);
  if (mine[0].status !== "enabled") return fail("Stripe", "Webhook", "It's turned off in Stripe.");
  const hears = mine[0].enabled_events, lacks = hears.includes("*") ? [] : EVENTS.filter((e) => !hears.includes(e));
  return lacks.length ? fail("Stripe", "Webhook", `It doesn't hear ${list(lacks)}.`) : ok("Stripe", "Webhook", "On, and hears what it should.");
}

/** Never prints a key, a token, or a client secret, even inside somebody else's error. */
export const clean = (text, secrets) => secrets.filter(Boolean).reduce((t, s) => t.split(s).join("[hidden]"), String(text)).replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[token]").replace(/\b(sk|rk|pk)_(test|live)_\w+/g, "[key]").replace(/\b\w+_secret_\w+/g, "[secret]");

async function run(env, opts) {
  const base = env.SUPABASE_URL.trim().replace(/\/+$/, ""), anon = env.SUPABASE_ANON_KEY.trim(), service = env.SUPABASE_SERVICE_ROLE_KEY?.trim(), stripe = env.STRIPE_SECRET_KEY?.trim();
  const local = refOf(base) === "local", stripeBase = local && /^http:\/\/127\.0\.0\.1:\d+$/.test(env.STRIPE_API_BASE ?? "") ? env.STRIPE_API_BASE : "https://api.stripe.com";
  const out = [], secrets = [anon, service, stripe];
  const hide = (v) => clean(typeof v === "string" ? v : JSON.stringify(v ?? null), secrets).slice(0, 200);
  const call = async (url, { method = "GET", headers = {}, body } = {}) => {
    try {
      const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(30_000) }), text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not every answer is */ }
      return { status: res.status, body: json, text };
    } catch { return { status: 0, body: null, text: "no answer" }; }
  };
  /** As a visitor, a signed-in person, or the server. */
  const as = (key) => (path, method = "GET", body, more = {}) => call(`${base}${path}`, { method, headers: { apikey: key === service ? service : anon, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...more }, body: body === undefined ? undefined : JSON.stringify(body) });
  const visitor = as(anon), server = service ? as(service) : null;
  const pay = (path, method = "GET", form) => call(`${stripeBase}/v1${path}`, { method, headers: { Authorization: `Bearer ${stripe}`, ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) }, body: form && new URLSearchParams(form).toString() });

  // ── Functions ──
  const names = env.SMOKE_FUNCTIONS && local ? env.SMOKE_FUNCTIONS.split(",") : expected(ROOT, "").functions;
  out.push(...(await checkFunctions(base, names)));
  const let_in = [], broke = [];
  for (const name of names) {
    const r = await call(`${base}/functions/v1/${name}`, { method: "POST", headers: { apikey: anon, "Content-Type": "application/json" }, body: "{}" });
    // "Ignored" is what one that's switched off says to everybody.
    if (r.status >= 200 && r.status < 300) { if (r.body?.ignored !== true) let_in.push(name); } else if (r.status >= 500 && r.status !== 503 || r.status === 0) broke.push(`${name} (${r.status || "no answer"})`);
  }
  out.push(let_in.length ? fail("Functions", "Strangers", `${list(let_in)} answered someone who isn't signed in.`) : ok("Functions", "Strangers", `All ${names.length} turn away someone who isn't signed in.`));
  if (broke.length) out.push(look("Functions", "Errors", `${list(broke)} failed instead of saying no. Check their secrets.`));
  if (names.includes("stripe-webhook")) {
    const forged = await call(`${base}/functions/v1/stripe-webhook`, { method: "POST", headers: { "stripe-signature": "t=1,v1=00", "Content-Type": "application/json" }, body: JSON.stringify({ id: "evt_smoke", type: "payment_intent.succeeded" }) });
    out.push(forged.status === 400 ? ok("Functions", "Forged webhook", "Refused.") : fail("Functions", "Forged webhook", `Answered ${forged.status}, not 400.`));
  }

  // ── Who can see what ──
  const spec = server ? await server("/rest/v1/") : null;
  const tables = Object.fromEntries(Object.entries(spec?.body?.definitions ?? {}).map(([n, d]) => [n, Object.keys(d.properties ?? {})]));
  const people = aboutPeople(tables);
  if (!server) out.push(skip("Locks", "Visitors", "Set SUPABASE_SERVICE_ROLE_KEY to list every table."));
  else if (people.length < 10) out.push(fail("Locks", "Visitors", `Only ${people.length} tables about people. Is the database there? ${hide(spec.text)}`));
  else {
    const seen = [], written = [];
    for (const t of people) {
      const r = await visitor(`/rest/v1/${t}?select=*&limit=1`);
      if (r.status === 200 && Array.isArray(r.body) && r.body.length > 0) seen.push(t);
      // Nobody has this id, so even a table with no lock at all loses nothing here.
      const key = tables[t].includes("id") ? "id" : tables[t].includes("user_id") ? "user_id" : null;
      if (key) { const w = await visitor(`/rest/v1/${t}?${key}=eq.${NOBODY}`, "DELETE"); if (w.status >= 200 && w.status < 300) written.push(t); }
    }
    out.push(seen.length ? fail("Locks", "Visitors can't look", `${list(seen)} showed a row to someone who isn't signed in.`) : ok("Locks", "Visitors can't look", `${people.length} tables about people, and not one row.`));
    out.push(written.length ? fail("Locks", "Visitors can't write", `${list(written)} let them try.`) : ok("Locks", "Visitors can't write", "Refused on every one."));
  }
  const inside = [["job_hold_placed", { p_intent: "pi_smoke_none", p_amount: 1, p_method: "x" }], ["shop_payment_captured", { p_intent: "pi_smoke_none", p_captured: 1 }], ["booking_blocked_for", { p_user: NOBODY }]], open = [];
  for (const [fn, args] of inside) { const r = await visitor(`/rest/v1/rpc/${fn}`, "POST", args); if (![401, 403, 404].includes(r.status)) open.push(`${fn} (${r.status})`); }
  out.push(open.length ? fail("Locks", "The server's own functions", `${list(open)} ran for a visitor.`) : ok("Locks", "The server's own functions", "Closed to visitors."));

  // ── Stripe ──
  if (!stripe) out.push(skip("Stripe", "Key", "Set STRIPE_SECRET_KEY."));
  else {
    const money = await pay("/balance");
    out.push(money.status === 200 && money.body?.livemode === false ? ok("Stripe", "Key", "Works, in test mode.") : fail("Stripe", "Key", `Stripe said ${money.status}.`));
    const hooks = await pay("/webhook_endpoints?limit=100");
    if (local) out.push(look("Stripe", "Webhook", "Not checked on this machine."));
    else out.push(hooks.status === 200 ? checkWebhook(hooks.body?.data ?? [], base) : skip("Stripe", "Webhook", `This key can't list them (${hooks.status}).`));
  }

  if (!opts.write) return [...out, look("Reads and writes", "Not run", `Add --write ${refOf(base)} to book a pickup as a throwaway customer and take it back out.`)];

  // ── A whole pickup, by someone who doesn't exist ──
  const G = "Reads and writes", id = randomBytes(6).toString("hex"), made = [];
  const expect = (name, good, r) => { out.push(good ? ok(G, name) : fail(G, name, `${r?.status ?? ""} ${hide(r?.body ?? r?.text)}`.trim())); return good; };
  const forget = async (u) => {
    // The pickup first, so its stops never outlive it on a driver's board.
    // Its record goes last: deleting a pickup closes the record, and would write it down again.
    const jobs = await server(`/rest/v1/jobs?user_id=eq.${u}&select=id`), ids = (jobs.body ?? []).map((j) => j.id);
    const orders = await server(`/rest/v1/orders?user_id=eq.${u}`, "DELETE"), gone = await server(`/auth/v1/admin/users/${u}`, "DELETE");
    const record = ids.length ? await server(`/rest/v1/jobs?id=in.(${ids.join(",")})`, "DELETE", undefined, { Prefer: "return=representation" }) : null;
    return orders.status < 300 && (gone.status < 300 || gone.status === 404) && (!record || record.body?.length === ids.length);
  };
  let customer = null, stopIds = [];
  try {
    // A run that was cut off left these. Ten minutes, so two runs at once don't undo each other.
    let old = 0;
    for (let page = 1; page <= 50; page += 1) {
      const r = await server(`/auth/v1/admin/users?page=${page}&per_page=200`), users = r.body?.users ?? [];
      for (const u of users) if (OURS.test(u.email ?? "") && Date.now() - Date.parse(u.created_at) > 600_000 && (await forget(u.id))) old += 1;
      if (users.length < 200) break;
    }
    if (old) out.push(look(G, "Left from before", `Cleaned up ${old} throwaway ${old === 1 ? "customer" : "customers"} from a run that was cut off.`));

    const join = async (who) => {
      const email = `smoke-${id}-${who}@rapidual.test`, password = randomBytes(24).toString("base64url");
      secrets.push(password);
      const r = await server("/auth/v1/admin/users", "POST", { email, password, email_confirm: true, user_metadata: { full_name: "Smoke Test" } });
      if (r.body?.id) made.push(r.body.id);
      const s = await visitor("/auth/v1/token?grant_type=password", "POST", { email, password });
      if (s.body?.access_token) secrets.push(s.body.access_token);
      return expect(`Customer ${who.toUpperCase()} signs in`, Boolean(r.body?.id && s.body?.access_token), s.body?.access_token ? r : s) ? { id: r.body.id, ask: as(s.body.access_token) } : null;
    };
    const a = await join("a"), b = await join("b");
    if (a && b) {
      const back = { Prefer: "return=representation" };
      const saved = await a.ask("/rest/v1/addresses", "POST", { user_id: a.id, label: "Home", line1: "100 Civic Center Dr", city: "Newport Beach", state: "CA", zip: "92660", lat: 33.6109, lng: -117.8737, geocoded_lat: 33.6109, geocoded_lng: -117.8737, verified_source: "mapbox_search", mapbox_id: "smoke" }, back);
      const door = saved.body?.[0]?.id;
      if (expect("Saves an address", saved.status === 201 && Boolean(door), saved)) {
        const days = await a.ask("/rest/v1/rpc/available_pickup_days", "POST", { p_address: door, p_count: 14 });
        // The last one there is, so it's never on the board of a day being planned.
        const slot = Array.isArray(days.body) ? days.body.at(-1) : null;
        if (expect("Sees the days we pick up", Boolean(slot?.starts_at), days)) {
          const order = randomUUID(), book = { id: order, user_id: a.id, address_id: door, bag_count: 1, estimated_bag_count: 1, per_bag_price: 7, scheduled_for: slot.starts_at, route_id: slot.route_id ?? null, preferences: {}, rush: false, promo_code: null };
          const booked = await a.ask("/rest/v1/orders", "POST", book, back), again = await a.ask("/rest/v1/orders", "POST", book, back);
          expect("Books a pickup, and a second tap is the same one", booked.status === 201 && again.status === 409, booked.status === 201 ? again : booked);
          const stops = await server(`/rest/v1/stops?order_id=eq.${order}&select=id,kind`);
          stopIds = (stops.body ?? []).map((s) => s.id);
          expect("It makes a pickup and a return for a driver", stopIds.length === 2, stops);
          const mine = await a.ask(`/rest/v1/orders?id=eq.${order}&select=id`);
          expect("Reads it back", mine.body?.length === 1, mine);

          const peeked = [];
          for (const t of people) {
            const key = tables[t].includes("user_id") ? `user_id=eq.${a.id}` : t === "profiles" ? `id=eq.${a.id}` : t === "stops" ? `order_id=eq.${order}` : tables[t].includes("order_id") ? `order_id=eq.${order}` : null;
            if (key) { const r = await b.ask(`/rest/v1/${t}?${key}&select=*&limit=1`); if (r.status === 200 && r.body?.length) peeked.push(t); }
          }
          expect("Another customer sees none of it", peeked.length === 0, { body: `They saw ${list(peeked)}` });
          const move = await b.ask(`/rest/v1/addresses?id=eq.${door}`, "PATCH", { line1: "1 Wrong St" }, back), take = await b.ask(`/rest/v1/orders?id=eq.${order}`, "DELETE", undefined, back), plant = await b.ask("/rest/v1/addresses", "POST", { user_id: a.id, label: "Work", line1: "1 Wrong St", city: "Irvine", state: "CA", zip: "92614" });
          const still = await a.ask(`/rest/v1/addresses?select=line1`);
          expect("Or changes any of it", !move.body?.length && !take.body?.length && plant.status >= 400 && still.body?.length === 1 && still.body[0].line1 === "100 Civic Center Dr", still);
        }
      }
      const before = await a.ask(`/rest/v1/profiles?id=eq.${a.id}`, "PATCH", { is_admin: true }, back), rank = await server(`/rest/v1/profiles?id=eq.${a.id}&select=is_admin,is_driver,is_washhq`);
      expect("Can't make themselves an admin", rank.body?.[0] && !rank.body[0].is_admin && !rank.body[0].is_driver && !rank.body[0].is_washhq, before);
      if (names.includes("quote-laundry")) {
        const price = await a.ask("/functions/v1/quote-laundry", "POST", { action: "offers" }), said = await a.ask("/functions/v1/quote-laundry", "POST", { action: "promo", promoCode: "SMOKE-NOT-A-CODE" });
        expect("A function knows who they are", price.status === 200 && said.status === 200 && said.body?.ok === false, price.status === 200 ? said : price);
      }
    }
    if (stripe) {
      const c = await pay("/customers", "POST", { description: `pilot-smoke ${id}` });
      customer = c.body?.id ?? null;
      expect("Stripe makes a test customer", c.status === 200 && c.body?.livemode === false, c);
    }
  } catch (e) {
    out.push(fail(G, "Stopped", hide(e instanceof Error ? e.message : e)));
  } finally {
    // Always, however it went. Then look, instead of trusting it.
    const left = [];
    if (customer) { const d = await pay(`/customers/${customer}`, "DELETE"); if (d.body?.deleted !== true) left.push(`Stripe customer ${customer}`); }
    for (const u of made) if (!(await forget(u))) left.push(`user ${u}`);
    for (const t of Object.keys(tables)) {
      const key = tables[t].includes("user_id") ? "user_id" : t === "profiles" ? "id" : null;
      if (key && made.length) { const r = await server(`/rest/v1/${t}?${key}=in.(${made.join(",")})&select=${key}&limit=1`); if (r.status !== 200 && r.status !== 206 || r.body?.length) left.push(t); }
    }
    if (stopIds.length) { const r = await server(`/rest/v1/stops?id=in.(${stopIds.join(",")})&select=id`); if (r.body?.length !== 0) left.push("stops"); }
    out.push(left.length ? fail(G, "Nothing left behind", `Still there: ${list(left)}. Run it again in ten minutes, and it cleans up.`) : ok(G, "Nothing left behind", `${made.length} customers, their pickup, and its stops are gone. One used bag code stays, because a code is never used twice.`));
  }
  return out;
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); return 2; }
  if (opts.help) { console.log("pnpm pilot-smoke [--write <project-ref>] [--json]\nReads by default. With --write it books a pickup as a throwaway customer, and takes it back out. docs/pilot-smoke.md has the rest."); return 0; }
  const no = unsafe(process.env, opts.write);
  if (no) { console.error(no); return 2; }
  const checks = await run(process.env, opts), s = summary(checks);
  if (opts.json) { console.log(JSON.stringify({ ...s, checks }, null, 2)); return s.ready ? 0 : 1; }
  const MARK = { ok: "✔", fail: "✘", look: "!", skip: "?" };
  let group = "";
  for (const c of checks) {
    if (c.group !== group) console.log(`${group ? "\n" : ""}${group = c.group}`);
    console.log(`  ${MARK[c.status]} ${c.name}${c.detail ? `: ${c.status === "skip" ? "not checked. " : ""}${c.detail}` : ""}`);
  }
  console.log(`\n${s.ready ? "IT WORKS" : "SOMETHING'S WRONG"}. ${s.passed} passed, ${s.failed} failed, ${s.unchecked} not checked, ${s.look} to look at.`);
  return s.ready ? 0 : 1;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(await main());
