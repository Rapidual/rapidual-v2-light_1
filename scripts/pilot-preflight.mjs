#!/usr/bin/env node
/**
 * Is the pilot ready? One command, before a TestFlight build and again the morning of a pickup.
 *
 *   node scripts/pilot-preflight.mjs                      everything it can check from here
 *   node scripts/pilot-preflight.mjs --ref a675af8        against the commit you're deploying
 *   node scripts/pilot-preflight.mjs --day 2026-12-31     the pickup day
 *   node scripts/pilot-preflight.mjs --same-day           Same-Day Stores has to be ready too
 *   --json                                                for a machine
 *
 * It only reads. Every question to the database is in a read-only transaction, so even a mistake here can't write. Functions are asked
 * OPTIONS, which runs none of their work. It never calls Stripe, and never prints a key.
 *
 * What it needs, by name, from your own terminal. Anything missing is "not checked", never a pass:
 *   SUPABASE_DB_URL, EXPO_PUBLIC_SUPABASE_URL, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY, STRIPE_SECRET_KEY,
 *   EXPO_PUBLIC_MAPBOX_TOKEN, MAPBOX_SERVER_TOKEN
 *
 * Exit 0: ready. 1: something is wrong, or wasn't checked. 2: used wrong.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ok = (group, name, detail) => ({ status: "ok", group, name, detail }), fail = (group, name, detail) => ({ status: "fail", group, name, detail });
const look = (group, name, detail) => ({ status: "look", group, name, detail }), skip = (group, name, detail) => ({ status: "skip", group, name, detail });
const list = (all, most = 6) => `${all.slice(0, most).join(", ")}${all.length > most ? `, and ${all.length - most} more` : ""}`;

export function parseArgs(argv) {
  const out = { ref: "", day: "2026-12-31", sameDay: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--ref") out.ref = argv[++i] ?? ""; else if (argv[i] === "--day") out.day = argv[++i] ?? "";
    else if (argv[i] === "--same-day") out.sameDay = true; else if (argv[i] === "--json") out.json = true;
    else if (argv[i] === "--help" || argv[i] === "-h") out.help = true; else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(out.day)) throw new Error("--day looks like 2026-12-31");
  if (out.ref && !/^[\w./-]+$/.test(out.ref)) throw new Error("--ref is a commit or a branch");
  return out;
}

/** The migrations and functions that should be up: this checkout's, or an earlier commit's. */
export function expected(root, ref) {
  const files = (dir) => (ref ? execFileSync("git", ["-C", root, "ls-tree", "-r", "--name-only", ref, "--", dir], { encoding: "utf8" }).split("\n").filter(Boolean).map((f) => f.slice(dir.length + 1)) : readdirSync(join(root, dir), { recursive: true }).map(String));
  return {
    migrations: files("supabase/migrations").flatMap((f) => /^(\d{4})_[\w-]+\.sql$/.exec(f)?.[1] ?? []).sort(),
    functions: files("supabase/functions").flatMap((f) => /^([a-z0-9-]+)\/index\.ts$/.exec(f)?.[1] ?? []).sort(),
  };
}

export function checkMigrations(want, have) {
  const missing = want.filter((v) => !have.includes(v)), extra = have.filter((v) => /^\d{4}$/.test(v) && !want.includes(v));
  return [
    missing.length ? fail("Database", "Migrations", `${missing.length} not applied: ${list(missing)}. Hosted is at ${have.filter((v) => /^\d{4}$/.test(v)).at(-1) ?? "nothing"}.`) : ok("Database", "Migrations", `All ${want.length} applied, through ${want.at(-1)}.`),
    ...(extra.length ? [look("Database", "Migrations it doesn't know", `${list(extra)}. They're on hosted and not in this commit.`)] : []),
  ];
}

/** TestFlight stays on test keys. A live key anywhere in this is a stop. */
export function checkStripe({ publishable, secret, live }) {
  const mode = (key) => (!key ? null : /^(pk|sk|rk)_test_/.test(key) ? "test" : /^(pk|sk|rk)_live_/.test(key) ? "live" : "unknown");
  const app = mode(publishable), server = mode(secret), out = [];
  out.push(app === null ? skip("Stripe", "The app's key", "Set EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY.") : app === "test" ? ok("Stripe", "The app's key", "Test mode. No real card is charged.") : fail("Stripe", "The app's key", app === "live" ? "It's LIVE. TestFlight would charge real cards." : "It isn't a Stripe key."));
  out.push(server === null ? skip("Stripe", "The server's key", "Set STRIPE_SECRET_KEY to the one in Supabase's secrets.") : server === "test" ? ok("Stripe", "The server's key", "Test mode.") : fail("Stripe", "The server's key", server === "live" ? "It's LIVE. TestFlight would charge real cards." : "It isn't a Stripe key."));
  if (app && server) out.push(app === server ? ok("Stripe", "Same mode", "The app and the server agree.") : fail("Stripe", "Same mode", "One is test and the other is live. Every payment would fail."));
  if (live !== undefined) out.push(live === null ? skip("Stripe", "TEST ORDER banner", "Same-Day Stores isn't on this database.") : live > 0 ? fail("Stripe", "TEST ORDER banner", `${live} store ${live === 1 ? "payment has" : "payments have"} real money behind ${live === 1 ? "it" : "them"}. Staff won't see the red box on those.`) : ok("Stripe", "TEST ORDER banner", "No store payment has real money behind it, so every order shows the red box."));
  return out;
}

/**
 * Apple Pay needs four things that live in four places: the build's switch, the merchant in the app, the server's switch, and
 * Apple's certificate in Stripe. The last can't be read from here. Wrong, people still pay by card, so most of it is a look, not a fail.
 */
export function checkApplePay({ build, config, profiles, flag }) {
  const out = [], id = /merchantIdentifier:\s*"([^"]+)"/.exec(config)?.[1] ?? null, gate = /EXPO_PUBLIC_APPLE_PAY\s*===\s*"1"\s*\?\s*\{\s*merchantIdentifier/.test(config);
  const bundle = /bundleIdentifier:\s*"([^"]+)"/.exec(config)?.[1] ?? null;
  out.push(id && /^merchant\.[a-z0-9.-]+$/i.test(id) && gate ? ok("Apple Pay", "Merchant in the app", `${id}, in builds made with EXPO_PUBLIC_APPLE_PAY=1.`) : fail("Apple Pay", "Merchant in the app", id ? "The entitlement would be in every build, and one made before Apple knows the merchant won't sign." : "app.config.ts has no merchantIdentifier, so the button can't show."));
  if (build === undefined || build === "") out.push(flag ? look("Apple Pay", "Switches", "apple_pay is on, but EXPO_PUBLIC_APPLE_PAY isn't set here. A build made without it shows cards only.") : ok("Apple Pay", "Switches", `Off in the build${flag === false ? " and on the server" : ""}. People pay by card.`));
  else if (build !== "1") out.push(fail("Apple Pay", "Switches", `EXPO_PUBLIC_APPLE_PAY is "${build}". Only 1 turns it on.`));
  else out.push(flag === undefined ? skip("Apple Pay", "Switches", "The build has it. Set SUPABASE_DB_URL to check the server's switch.") : flag ? ok("Apple Pay", "Switches", "On in the build and on the server.") : look("Apple Pay", "Switches", "The build has it, and apple_pay is off, so nobody sees it yet."));
  if (build === "1" || flag) {
    out.push(profiles.length ? look("Apple Pay", "Signing", `${list(profiles)} must have a profile made after ${id ?? "the merchant"} was added to ${bundle ?? "the app"} at Apple. Sign in when eas build asks.`) : fail("Apple Pay", "Signing", "eas.json has no build for the App Store or TestFlight."));
    out.push(look("Apple Pay", "Certificate", "Check it by hand: dashboard.stripe.com/settings/ios_certificates lists the merchant, and it hasn't expired."));
  }
  return out;
}

const on = (v) => v === true || (v && typeof v === "object" && (v.enabled === true || (typeof v.mode === "string" && v.mode !== "off")));
/** What's on. The pilot ships with these off, so each one that's on has to be on purpose. */
const SHIPS_OFF = ["founder_ops", "retailer_ops", "txn_notify", "public_tracking_links", "money_watch", "buyer_queue", "building_portal", "bag_checks", "order_help", "same_day", "saved_details", "shop", "marketplace_open", "comms_engine", "driver_payouts", "partner_payouts", "driver_applications_open", "partner_applications_open", "drive_routing", "routing_insertion", "routing_quote", "retailer_catalog_sync", "referrals", "recurring_subscriptions", "settlements_engine", "payment_lifecycle", "growth_referrals_claims", "washhq_station", "plant_station", "laundry_add_on", "driver_pay", "autopilot", "ops_room", "document_gate", "health_stipend", "driver_incidents", "impact_card", "order_updates", "partner_codes", "apple_pay", "books"];
export function checkFlags(settings, { day, sameDay }) {
  const out = [], up = SHIPS_OFF.filter((k) => on(settings[k]) && !(sameDay && k === "same_day")), some = Object.entries(settings).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v) && v.enabled !== true && Array.isArray(v.testers) && v.testers.length > 0).map(([k, v]) => `${k} (${v.testers.length})`);
  out.push(up.length ? look("Switches", "On", `${list(up, 20)}. They ship off. Leave them on only if you meant to.`) : ok("Switches", "Off", "Everything that ships off is off."));
  if (some.length) out.push(look("Switches", "On for testers", list(some)));
  const closed = settings.closed_dates;
  out.push(Array.isArray(closed) && closed.some((d) => (typeof d === "string" ? d : d?.date) === day) ? fail("Pickup day", "Open", `${day} is on the closed list.`) : ok("Pickup day", "Open", `${day} isn't on the closed list.`));
  if (sameDay) out.push(on(settings.same_day) || settings.same_day?.testers?.length ? ok("Same-Day Stores", "Switch", settings.same_day.enabled ? "On for everyone." : `On for ${settings.same_day.testers.length} testers.`) : fail("Same-Day Stores", "Switch", "It's off for everyone."));
  return out;
}

export function checkPeople({ admins, drivers, washhq, phones }) {
  const need = (n, who, why) => (n > 0 ? ok("People", who, `${n}`) : fail("People", who, why));
  return [need(admins, "Admins", "Nobody can open Admin."), need(drivers, "Drivers", "Nobody can take the route."), need(washhq, "WashHQ staff", "Nobody can count the bags, so nobody can be charged."), phones > 0 ? ok("People", "Phones that get notifications", `${phones}`) : look("People", "Phones that get notifications", "None yet. Allow notifications on each phone, then check again.")];
}
export function checkJobs(rows) {
  if (rows.length === 0) return [fail("Server jobs", "Scheduled", "None. Nothing retries a charge or sends a push.")];
  const off = rows.filter((r) => !r.active).map((r) => r.name), bad = rows.filter((r) => r.active && r.failed > 0 && r.failed >= r.ran).map((r) => r.name), quiet = rows.filter((r) => r.active && r.minutes && r.ran === 0).map((r) => r.name);
  // That one fails on purpose, to say there's an error nobody has read.
  const unread = bad.includes("check-backend-errors"), broken = bad.filter((n) => n !== "check-backend-errors");
  return [...(unread ? [fail("Server jobs", "Errors", "The server had an error nobody has marked as read. qa/RUNBOOK.md says how to read it.")] : []), off.length ? fail("Server jobs", "Scheduled", `Turned off: ${list(off)}.`) : ok("Server jobs", "Scheduled", `${rows.length}, all on.`), broken.length ? fail("Server jobs", "Last hour", `Every run failed: ${list(broken)}.`) : quiet.length ? fail("Server jobs", "Last hour", `Never ran: ${list(quiet)}.`) : ok("Server jobs", "Last hour", "None is failing every time.")];
}
export function checkBranches(chains) {
  if (chains === null) return [fail("Same-Day Stores", "Branches", "The tables aren't there. Apply 0120 and 0121.")];
  return chains.map((c) => {
    const lacks = [c.logo ? null : "no logo (its name shows instead)", c.branches ? null : "no branch in use", c.hours < c.branches ? `${c.branches - c.hours} in use with no hours` : null, c.items ? null : "nothing on sale"].filter(Boolean), stop = !c.branches || !c.items || c.hours < c.branches;
    const has = `${c.branches} of ${c.all} branches in use, ${c.items} items`;
    return c.live ? (stop ? fail("Same-Day Stores", c.name, `On sale with ${lacks.join(", ")}.`) : lacks.length ? look("Same-Day Stores", c.name, `${has}, ${lacks.join(", ")}.`) : ok("Same-Day Stores", c.name, `${has}.`)) : look("Same-Day Stores", c.name, `Not on sale. ${has}${c.logo ? "" : ", no logo"}.`);
  });
}

/** The address in parts, so the password never shows in the list of running programs. */
export function connection(url) {
  const u = new URL(url), part = (v) => decodeURIComponent(v);
  return { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: part(u.username), PGPASSWORD: part(u.password), PGDATABASE: part(u.pathname.slice(1)) || "postgres", ...(u.searchParams.get("sslmode") ? { PGSSLMODE: u.searchParams.get("sslmode") } : {}) };
}
/** One question, in a transaction that can't write. */
export function ask(url, sql) {
  const got = spawnSync("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", `begin transaction read only; set local statement_timeout = '20s'; ${sql}; rollback`], { encoding: "utf8", timeout: 30_000, env: { ...process.env, ...connection(url), PGCONNECT_TIMEOUT: "10" } });
  if (got.error || got.status !== 0) throw new Error(got.error?.code === "ENOENT" ? "psql isn't installed." : (got.stderr ?? "").split("\n").find((l) => l.startsWith("ERROR"))?.slice(0, 160) ?? "Couldn't connect. Check SUPABASE_DB_URL.");
  return JSON.parse(got.stdout.trim() || "null");
}
function database(url, want, opts) {
  const out = [];
  const part = (group, name, run) => { try { out.push(...run()); } catch (e) { out.push(fail(group, name, e.message)); } };
  try { ask(url, "select 1"); } catch (e) { return { checks: [fail("Database", "Connect", e.message)], live: undefined }; }
  part("Database", "Migrations", () => checkMigrations(want.migrations, ask(url, "select coalesce(json_agg(version order by version), '[]') from supabase_migrations.schema_migrations")));
  part("Switches", "Read", () => checkFlags(ask(url, "select json_object_agg(key, value) from public.app_settings"), opts));
  let applePay;
  try { applePay = on(ask(url, "select value from public.app_settings where key = 'apple_pay'")) || ask(url, "select to_json(exists (select 1 from public.app_settings where key = 'apple_pay' and jsonb_array_length(value -> 'testers') > 0))"); } catch { applePay = false; }
  part("Pickup day", "Windows", () => {
    const n = ask(url, `select count(*) from public.routes r where r.service_day = extract(dow from date '${opts.day}') or exists (select 1 from public.app_settings s, jsonb_array_elements(case when jsonb_typeof(s.value) = 'array' then s.value else '[]' end) x where s.key = 'extra_pickup_days' and x ->> 'date' = '${opts.day}' and x ->> 'route' = r.id)`);
    const booked = ask(url, `select json_build_object('stops', count(*), 'open', count(*) filter (where assigned_driver_id is null and status = 'pending'), 'lost', count(*) filter (where lat is null)) from public.stops where service_date = date '${opts.day}'`);
    return [n > 0 ? ok("Pickup day", "Routes", `${n} ${n === 1 ? "route picks" : "routes pick"} up on ${opts.day}.`) : fail("Pickup day", "Routes", `No route picks up on ${opts.day}.`),
      booked.stops === 0 ? look("Pickup day", "Stops", "None booked yet.") : booked.lost > 0 ? fail("Pickup day", "Stops", `${booked.lost} of ${booked.stops} aren't on the map.`) : booked.open > 0 ? look("Pickup day", "Stops", `${booked.stops} booked, ${booked.open} with no driver yet.`) : ok("Pickup day", "Stops", `${booked.stops} booked, all with a driver.`)];
  });
  part("People", "Read", () => checkPeople(ask(url, "select json_build_object('admins', count(*) filter (where is_admin), 'drivers', count(*) filter (where is_driver), 'washhq', count(*) filter (where is_washhq), 'phones', (select count(*) from public.push_tokens)) from public.profiles")));
  part("Server jobs", "Read", () => checkJobs(ask(url, "select coalesce(json_agg(json_build_object('name', j.jobname, 'active', j.active, 'minutes', j.schedule ~ '(^\\* \\*|/5 |seconds)', 'ran', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.start_time > now() - interval '1 hour'), 'failed', (select count(*) from cron.job_run_details d where d.jobid = j.jobid and d.start_time > now() - interval '1 hour' and d.status = 'failed')) order by j.jobname), '[]') from cron.job j")));
  const has = ask(url, "select to_json(to_regclass('public.chain_items') is not null and to_regclass('private.shop_payments') is not null)"), launch = has && ask(url, "select to_json(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'chains' and column_name = 'launch'))");
  if (opts.sameDay) part("Same-Day Stores", "Read", () => checkBranches(has ? ask(url, `select coalesce(json_agg(json_build_object('name', c.name, 'live', c.status = 'live', 'logo', c.logo_path is not null, 'all', (select count(*) from public.stores s where s.chain_id = c.id), 'branches', (select count(*) from public.stores s where s.chain_id = c.id and s.status = 'live'), 'hours', (select count(*) from public.stores s where s.chain_id = c.id and s.status = 'live' and exists (select 1 from public.store_hours h where h.store_id = s.id)), 'items', (select count(*) from public.chain_items i where i.chain_id = c.id and i.status = 'live')) order by c.sort, c.name), '[]') from public.chains c ${launch ? "where c.launch" : ""}`) : null));
  let live;
  try { live = has ? ask(url, "select count(*) from private.shop_payments where live_money") : null; } catch { live = undefined; }
  return { checks: out, live, applePay };
}

/** Each function answers OPTIONS without doing anything. 404 means it was never deployed. */
export async function checkFunctions(base, names, get = fetch) {
  const bad = [], gone = [];
  const queue = [...names];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      try {
        const res = await get(`${base}/functions/v1/${name}`, { method: "OPTIONS", signal: AbortSignal.timeout(15_000) });
        await res.body?.cancel();
        // Some answer only the server's own calls, and say no to this. That's still awake.
        if (res.status === 404) gone.push(name); else if (res.status >= 500) bad.push(`${name} (${res.status})`);
      } catch { bad.push(`${name} (no answer)`); }
    }
  }));
  return [gone.length ? fail("Functions", "Deployed", `${gone.length} missing: ${list(gone.sort())}.`) : ok("Functions", "Deployed", `All ${names.length}.`), bad.length ? fail("Functions", "Awake", list(bad.sort())) : ok("Functions", "Awake", "None is failing to start.")];
}
export async function checkMapbox(name, env, token, kind, get = fetch) {
  if (!token) return skip("Mapbox", name, `Set ${env}.`);
  if (kind === "pk" && !token.startsWith("pk.")) return fail("Mapbox", name, "The app needs a public token, which starts with pk. This one could be secret.");
  try {
    const said = await (await get(`https://api.mapbox.com/tokens/v2?access_token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(15_000) })).json();
    return said?.code === "TokenValid" ? ok("Mapbox", name, "Mapbox says it's good.") : fail("Mapbox", name, `Mapbox says ${/^\w+$/.test(said?.code ?? "") ? said.code : "no"}.`);
  } catch { return skip("Mapbox", name, "Mapbox couldn't be reached from here."); }
}

export function summary(checks) {
  const n = (s) => checks.filter((c) => c.status === s).length;
  return { ready: n("fail") === 0 && n("skip") === 0, failed: n("fail"), unchecked: n("skip"), look: n("look"), passed: n("ok") };
}
const ORDER = ["This build", "Database", "Functions", "Server jobs", "Switches", "Pickup day", "People", "Stripe", "Apple Pay", "Mapbox", "Same-Day Stores"];
function print(all) {
  const checks = ORDER.flatMap((g) => all.filter((c) => c.group === g));
  const color = process.stdout.isTTY && !process.env.NO_COLOR, paint = (code, s) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);
  const MARK = { ok: paint(32, "✔"), fail: paint(31, "✘"), look: paint(33, "!"), skip: paint(33, "?") };
  let group = "";
  for (const c of checks) {
    if (c.group !== group) console.log(`${group ? "\n" : ""}${paint(1, group = c.group)}`);
    console.log(`  ${MARK[c.status]} ${c.name}: ${c.status === "skip" ? "not checked. " : ""}${c.detail}`);
  }
  const s = summary(checks);
  console.log(`\n${s.ready ? paint(32, "READY") : paint(31, "NOT READY")}. ${s.passed} passed, ${s.failed} failed, ${s.unchecked} not checked, ${s.look} to look at.`);
}

async function main() {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); return 2; }
  if (opts.help) { console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].replace(/^.*\n\/\*\*\n/, "").replace(/^ \* ?/gm, "")); return 0; }
  const env = process.env, checks = [];
  let want;
  try { want = expected(ROOT, opts.ref); } catch { console.error(`There's no commit called ${opts.ref} here.`); return 2; }
  // This checkout itself: Expo, the 21 ZIPs, the phone number, no logos, no keys in the code.
  if (existsSync(join(ROOT, "scripts/preflight-invariants.mjs"))) {
    const got = spawnSync("node", [join(ROOT, "scripts/preflight-invariants.mjs"), "--json"], { encoding: "utf8" });
    let found = null;
    try { found = JSON.parse(got.stdout); } catch { /* Said below. */ }
    const wrong = found?.checks?.filter((c) => c.status === "fail") ?? null;
    checks.push(wrong === null ? fail("This build", "App settings", "The check itself didn't run.") : wrong.length ? fail("This build", "App settings", wrong.map((c) => `${c.id}: ${c.detail}`).join("; ").slice(0, 400)) : ok("This build", "App settings", `${found.checks.length} checks: Expo, test keys, ZIPs, phone number, no retailer files, no keys in the code.`));
  }
  let live, applePay;
  if (env.SUPABASE_DB_URL) { const db = database(env.SUPABASE_DB_URL, want, opts); checks.push(...db.checks); live = db.live; applePay = db.applePay; } else checks.push(skip("Database", "Everything in it", "Set SUPABASE_DB_URL."));
  const base = env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/+$/, "");
  checks.push(...(base ? await checkFunctions(base, want.functions) : [skip("Functions", "Deployed", "Set EXPO_PUBLIC_SUPABASE_URL.")]));
  checks.push(...checkStripe({ publishable: env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY, secret: env.STRIPE_SECRET_KEY, live }));
  const read = (at) => { try { return readFileSync(join(ROOT, at), "utf8"); } catch { return ""; } };
  const builds = (() => { try { return Object.keys(JSON.parse(read("apps/consumer/eas.json")).build).filter((b) => ["production", "testflight"].includes(b)); } catch { return []; } })();
  checks.push(...checkApplePay({ build: env.EXPO_PUBLIC_APPLE_PAY, config: read("apps/consumer/app.config.ts"), profiles: builds, flag: applePay }));
  checks.push(await checkMapbox("The app's token", "EXPO_PUBLIC_MAPBOX_TOKEN", env.EXPO_PUBLIC_MAPBOX_TOKEN, "pk"), await checkMapbox("The server's token", "MAPBOX_SERVER_TOKEN", env.MAPBOX_SERVER_TOKEN, "any"));
  if (opts.json) console.log(JSON.stringify({ ...summary(checks), checks }, null, 2)); else print(checks);
  return summary(checks).ready ? 0 : 1;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(await main());
