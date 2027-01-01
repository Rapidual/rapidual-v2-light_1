#!/usr/bin/env node
/**
 * The tools around the December 28 deploy (0070 to a675af8). docs/pilot-dec28-runbook.md says when to run each.
 *
 *   node pilot-day.mjs before            is it safe to start? Only reads
 *   node pilot-day.mjs before --app      the same, for the TestFlight build
 *   node pilot-day.mjs save              copies the live functions here, and remembers every row. Only reads the server
 *   node pilot-day.mjs try-restore       proves a saved function goes back, on a throwaway one it then deletes
 *   node pilot-day.mjs after             did it work? Only reads, in under two minutes
 *   node pilot-day.mjs back              the exact commands for going back, from what's on the server now. Only reads
 *   node pilot-day.mjs restore [names]   puts the saved functions back
 *
 *   --dir ~/rapidual-backup              where copies go
 *   --yes <project-ref>                  try-restore and restore change the server, so they need the project's name typed out
 *
 * One file, with nothing to install, so it runs beside a checkout that's older than it is. Run it from that checkout.
 *
 * From your own terminal, by name. It never prints one:
 *   DATABASE_URL, SUPABASE_ACCESS_TOKEN, SUPABASE_ANON_KEY, STRIPE_SECRET_KEY (sk_test_…)
 *   For --app: EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY (pk_test_…)
 *
 * Exit 0: go on. 1: something is wrong, or couldn't be checked. 2: used wrong.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";

export const REF = "iqnmpvxgdwoixfxmqhba", SERVER = "a675af8", APP = "952158c", FROM = "0070", TO = "0095", CLI = "2.122.1";
/** The 22 files of the night. 0079, 0084 and 0085 were retired. */
export const NIGHT = ["0071", "0072", "0073", "0074", "0075", "0076", "0077", "0078", "0080", "0081", "0082", "0083", "0086", "0087", "0088", "0089", "0090", "0091", "0092", "0093", "0094", "0095"];
/** Without one of these, something people already use stops. */
export const NEEDED = ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_ACCOUNT_ID", "REPORT_EMAIL_SECRET", "ROUTE_DISTANCES_SECRET", "ALERT_SIGNING_SECRET", "LAUNDRY_RETRY_SECRET", "CART_SWEEP_SECRET"];
/** Each of these waits for something that's off, or has a plain way to do without. */
const NICE = { MAPBOX_SERVER_TOKEN: "customers see no arrival time", WASHHQ_FN_SECRET: "only signed-in WashHQ staff can record a count", APPLE_PRIVATE_KEY: "deleting an account shows Apple customers how to unlink it by hand", ALERT_EMAIL_WEBHOOK_URL: "server errors show in Admin, with no email" };
/** Tables the server itself keeps writing, so a difference says nothing about a customer. */
const CHURN = ["public.app_settings", "public.driver_locations", "public.push_dispatches", "private.migration_checksums", "private.backend_errors", "private.laundry_retry", "private.cart_sweep", "private.alert_dispatch"];
const PROBE = "restore-check";

const ok = (group, name, detail = "") => ({ status: "ok", group, name, detail }), fail = (group, name, detail) => ({ status: "fail", group, name, detail });
const skip = (group, name, detail) => ({ status: "skip", group, name, detail }), look = (group, name, detail) => ({ status: "look", group, name, detail });
const list = (all, most = 8) => `${all.slice(0, most).join(", ")}${all.length > most ? `, and ${all.length - most} more` : ""}`;
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const sha = (b) => createHash("sha256").update(b).digest("hex");

const ACTS = ["before", "save", "try-restore", "after", "back", "restore"];
export function parseArgs(argv) {
  const [act, ...rest] = argv, out = { act: act ?? "", app: false, dir: join(homedir(), "rapidual-backup"), yes: "", names: [] };
  if (act === "--help" || act === "-h" || act === undefined) return { ...out, act: "help" };
  if (!ACTS.includes(act)) throw new Error(`"${act}" isn't one of ${ACTS.join(", ")}.`);
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === "--app" && act === "before") out.app = true;
    else if (rest[i] === "--dir") { out.dir = resolve((rest[++i] ?? "").replace(/^~(?=\/|$)/, homedir())); if (!rest[i]) throw new Error("--dir needs a folder"); }
    else if (rest[i] === "--yes") { out.yes = rest[++i] ?? ""; if (!out.yes || out.yes.startsWith("-")) throw new Error("--yes needs the project's ref, typed out"); }
    else if (act === "restore" && /^[a-z0-9][a-z0-9-]*$/.test(rest[i])) out.names.push(rest[i]);
    else throw new Error(`unknown argument: ${rest[i]}`);
  }
  return out;
}

/** Never prints a key, a token, or a password, even inside somebody else's error. */
export const clean = (text, secrets) => secrets.filter((v) => v && v.length > 5).reduce((t, v) => t.split(v).join("[hidden]"), String(text)).replace(/eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[token]").replace(/\b(sk|rk|pk)_(test|live)_\w+/g, "[key]").replace(/\bsbp_\w+/g, "[token]").replace(/postgres(ql)?:\/\/\S+/g, "[database address]");

/** The project a database address belongs to: db.<ref>.supabase.co, or postgres.<ref> on the pooler. */
export function dbRef(url) {
  try { const u = new URL(url); return /^db\.([a-z0-9]{20})\.supabase\.co$/.exec(u.hostname)?.[1] ?? /^postgres\.([a-z0-9]{20})$/.exec(decodeURIComponent(u.username))?.[1] ?? (/^(127\.0\.0\.1|localhost)$/.test(u.hostname) ? "local" : null); } catch { return null; }
}
/** psql's own names, so the password is never on a command line. */
export function pgEnv(url) {
  const u = new URL(url), d = decodeURIComponent;
  return { PGHOST: u.hostname, PGPORT: u.port || "5432", PGUSER: d(u.username), PGPASSWORD: d(u.password), PGDATABASE: d(u.pathname.slice(1)) || "postgres", ...(u.searchParams.get("sslmode") ? { PGSSLMODE: u.searchParams.get("sslmode") } : {}) };
}

/** A function as Supabase takes it: "EZBR", then its bundle, squeezed. It may hand it back unsqueezed. */
export function packed(bytes) {
  const head = bytes.subarray(0, 5).toString("latin1");
  if (head.startsWith("EZBR")) return bytes;
  if (head === "ESZIP") return Buffer.concat([Buffer.from("EZBR"), brotliCompressSync(bytes)]);
  return null;
}
export const unpacked = (bytes) => (bytes.subarray(0, 4).toString("latin1") === "EZBR" ? brotliDecompressSync(bytes.subarray(4)) : bytes);

export function checkNight(have, all) {
  const old = all.filter((v) => v <= FROM), missing = old.filter((v) => !have.includes(v)), newer = have.filter((v) => v > FROM);
  if (newer.length) return fail("Database", "At 0070", `${list(newer)} ${newer.length === 1 ? "is" : "are"} already on. ${newer.join() === NIGHT.join() ? "The deploy is done. Run: after" : "Stop. This page doesn't fit this server."}`);
  if (missing.length) return fail("Database", "At 0070", `${list(missing)} ${missing.length === 1 ? "isn't" : "aren't"} on. Stop. This page starts at 0070.`);
  return ok("Database", "At 0070", `${s(old.length, "file")} on, and nothing newer.`);
}
export function checkSecrets(have) {
  const names = have.map((h) => h.name), missing = NEEDED.filter((n) => !names.includes(n)), later = Object.keys(NICE).filter((n) => !names.includes(n));
  return [
    missing.length ? fail("Server", "Secrets", `Missing: ${missing.join(", ")}. Sections 2 and 3 of go-live-runbook.md set them.`) : ok("Server", "Secrets", `All ${NEEDED.length} are there. Names only. No value was read.`),
    ...(later.length ? [look("Server", "Secrets that can wait", later.map((n) => `${n} (${NICE[n]})`).join("; "))] : []),
  ];
}
/** Supabase gives a secret's fingerprint, never the secret. So the key you hold can be proved to be the one the server uses. */
export function checkStripeKey(key, have) {
  if (!key) return skip("Stripe", "Test mode", "Set STRIPE_SECRET_KEY to the test key.");
  if (/^(sk|rk)_live_/.test(key)) return fail("Stripe", "Test mode", "The key you gave is LIVE. December 31 is free, in test mode.");
  if (!/^(sk|rk)_test_/.test(key)) return fail("Stripe", "Test mode", "That isn't a Stripe secret key.");
  const there = have.find((h) => h.name === "STRIPE_SECRET_KEY")?.value;
  if (!there) return fail("Stripe", "Test mode", "The server has no STRIPE_SECRET_KEY.");
  return there === sha(key) ? ok("Stripe", "Test mode", "Your test key is the one the server uses.") : fail("Stripe", "Test mode", "The server uses a different key than the one you gave, so this can't tell if it's a test one. Give the key that's in Supabase, or set the test key there.");
}
/** How the functions should answer: from config.toml, which ones check their own signature. */
export function openInConfig(toml) {
  return [...toml.matchAll(/^\[functions\.([a-z0-9-]+)\]\n((?:(?!\[).*\n?)*)/gm)].filter((m) => /^\s*verify_jwt\s*=\s*false/m.test(m[2])).map((m) => m[1]).sort();
}
export function checkDeployed({ names, open, now, was }) {
  const by = new Map(now.map((f) => [f.slug, f])), missing = names.filter((n) => !by.has(n)), asleep = names.filter((n) => by.has(n) && by.get(n).status !== "ACTIVE");
  const wrong = names.filter((n) => by.has(n) && by.get(n).verify_jwt !== !open.includes(n)), stale = was ? names.filter((n) => { const w = was.find((f) => f.slug === n); return w && by.has(n) && by.get(n).version === w.version; }) : [];
  return [
    missing.length || asleep.length ? fail("Functions", "Deployed", [missing.length ? `Not there: ${list(missing)}` : "", asleep.length ? `Not active: ${list(asleep)}` : ""].filter(Boolean).join(". ")) : ok("Functions", "Deployed", `All ${names.length} are active.`),
    wrong.length ? fail("Functions", "Who may call", `${list(wrong)} ${wrong.length === 1 ? "has" : "have"} the wrong sign-in rule. Deploy again from the checkout, without --no-verify-jwt.`) : ok("Functions", "Who may call", `${open.length} check their own signature. The other ${names.length - open.length} need a sign-in.`),
    ...(was && stale.length ? [look("Functions", "Same version as before", `${list(stale)}. That's right if nothing in them changed.`)] : []),
  ];
}
/** Rows from before, against rows now. New ones are people using the app. */
export function compareRows(was, now) {
  const gone = [], changed = [];
  let same = 0, added = 0;
  for (const [table, rows] of Object.entries(was)) {
    const here = now[table] ?? {};
    for (const [id, print] of Object.entries(rows)) if (!(id in here)) gone.push(`${table} ${id}`); else if (here[id] !== print) changed.push(`${table} ${id}`); else same += 1;
    added += Object.keys(here).filter((id) => !(id in rows)).length;
  }
  const extra = added ? ` ${s(added, "new row")} since.` : "";
  if (gone.length || changed.length) return fail("Rows", "As they were", `${[gone.length ? `Gone: ${list(gone, 4)}` : "", changed.length ? `Changed: ${list(changed, 4)}` : ""].filter(Boolean).join(". ")}. If somebody was using the app just then, that can be why. Look at each one before you go on.${extra}`);
  return ok("Rows", "As they were", `${s(same, "row")} in ${s(Object.keys(was).length, "table")}, each one the same.${extra}`);
}
export function backCommands({ have, dir, saved, extra = [] }) {
  const on = have.filter((v) => v > FROM).sort().reverse(), out = [];
  out.push("# 1. The functions first. This puts back the exact copies you saved.");
  out.push(saved ? `node ~/pilot-day.mjs restore --dir ${dir} --yes ${REF}` : "# There's no saved copy in this folder. Point --dir at the one from tonight.");
  if (extra.length) out.push(`# New tonight, and off: ${extra.join(", ")}. They can stay.`);
  out.push("", "# 2. Then the database, newest first. Only if the database is the problem.");
  if (!on.length) return [...out, "# Nothing to undo. It's at 0070."].join("\n");
  if (on.some((v) => !NIGHT.includes(v))) return [...out, `# Stop. ${list(on.filter((v) => !NIGHT.includes(v)))} isn't from tonight, so this can't say how to undo it.`].join("\n");
  return [...out, `git checkout ${SERVER}`, "undo() {", "  f=$(ls supabase/rollbacks/$1_*.sql) || return 1", '  psql "$DATABASE_URL" -X -q --single-transaction -v ON_ERROR_STOP=1 -v force_data_loss=off -f "$f" \\', `    -c "delete from private.migration_checksums where version = '$1'" \\`, `    -c "delete from supabase_migrations.schema_migrations where version = '$1'" && echo "undid $1"`, "}", `for v in ${on.join(" ")}; do undo $v || break; done`].join("\n");
}

/** The Newport day the booked pickups use, so a rehearsal still checks a day that hasn't passed. */
const newportDay = (t) => {
  const day = t.ask("select min((scheduled_for at time zone 'America/Los_Angeles')::date) from public.orders where route_id = 'oc-newport-coast' and stage = 'scheduled'");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("No Newport pickup is booked.");
  return day;
};
/** What has to be true of the database afterward. Each one is a line on the screen. */
const afterSql = (day, back) => `
  select 1 as n, 'Database' as part, 'At 0095' as what, count(*) = 86 and max(version) = '0095' as good, count(*) || ' files on, newest ' || max(version) as found from supabase_migrations.schema_migrations
  union all select 2, 'Database', 'Tonight''s files are recorded', count(*) = 22, count(*) || ' of 22' from private.migration_checksums where version between '0071' and '0095'
  union all select 3, 'December 31', 'Newport Beach is open', public.is_extra_pickup_day('oc-newport-coast', '2026-12-31'), public.is_extra_pickup_day('oc-newport-coast', '2026-12-31')::text
  union all select 4, 'December 31', 'Closed December 25 and January 1', public.closed_date_name('2026-12-25') is not null and public.closed_date_name('2027-01-01') is not null, concat_ws(', ', public.closed_date_name('2026-12-25'), public.closed_date_name('2027-01-01'))
  union all select 5, 'Database', 'Every new switch is off', count(*) = 0, coalesce(string_agg(key, ', '), 'none on') from public.app_settings where key in ('admin_console', 'beta_feedback', 'drive_routing', 'laundry_care', 'on_demand', 'ops_alerts', 'referrals', 'routing_insertion', 'routing_quote', 'shop', 'shop_plus') and value ->> 'enabled' = 'true'
  union all select 6, 'Database', 'Every table people can reach has its row lock', count(*) = 0, count(*) || ' without' from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity and relname <> 'spatial_ref_sys'
  union all select 7, 'Database', 'A new account still gets a profile', count(*) = 2, string_agg(tgname, ', ') from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal
  union all select 8, 'Database', 'All 18 timers are on', count(*) filter (where active) = 18, count(*) filter (where active) || ' on' from cron.job
  union all select 9, 'Database', 'Notifications have their secret', count(*) = 1, count(*) || ' of 1' from vault.secrets where name = 'push_dispatch_secret'
  union all select 10, 'Database', 'Failed cards will be tried again', count(*) = 1, count(*) || ' of 1' from private.laundry_retry where function_url like 'https://%/functions/v1/stripe-retry-laundry' and length(secret) >= 32
  union all select 11, '${day}', 'Each booked pickup has a pickup and a return', count(*) filter (where stops <> 2) = 0, count(*) || ' booked, ' || count(*) filter (where stops <> 2) || ' missing a stop' from (select o.id, (select count(*) from public.stops t where t.order_id = o.id) as stops from public.orders o where o.stage = 'scheduled' and (o.scheduled_for at time zone 'America/Los_Angeles')::date = '${day}') t
  union all select 12, '${day}', 'Laundry comes back ${back}', count(*) filter (where r.service_date <> '${back}') = 0, count(*) || ' returns' from public.stops p join public.stops r on r.order_id = p.order_id and r.kind = 'laundry_return' where p.kind = 'laundry_pickup' and p.service_date = '${day}'
  union all select 13, '${day}', 'Someone can drive, count, and assign', coalesce(bool_or(is_driver) and bool_or(is_washhq) and bool_or(is_admin), false), count(*) filter (where is_driver) || ' drivers, ' || count(*) filter (where is_washhq) || ' WashHQ, ' || count(*) filter (where is_admin) || ' admins' from public.profiles
  union all select 14, 'Database', 'No new server errors', count(*) = 0, coalesce(string_agg(distinct source || ': ' || message, '; '), 'none') from private.backend_errors where acknowledged_at is null and message <> 'alert_dispatch is not configured'`;

async function each(all, most, work) { const queue = [...all]; await Promise.all(Array.from({ length: most }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x); })); }

function tools(env, opts) {
  const drill = env.PILOT_REHEARSAL === "1", ref = drill ? "mockmockmockmockmock" : REF, local = (v) => /^http:\/\/127\.0\.0\.1:\d+$/.test(v ?? "");
  if (drill && ![env.PILOT_API, env.PILOT_SITE, env.PILOT_STRIPE].every(local)) throw new Error("A rehearsal only talks to this machine. Set PILOT_API, PILOT_SITE and PILOT_STRIPE.");
  if (drill && dbRef(env.DATABASE_URL ?? "") !== "local") throw new Error("A rehearsal only uses a database on this machine.");
  const api = drill ? env.PILOT_API : "https://api.supabase.com", site = drill ? env.PILOT_SITE : `https://${ref}.supabase.co`, pay = drill ? env.PILOT_STRIPE : "https://api.stripe.com";
  const secrets = [env.DATABASE_URL, env.SUPABASE_ACCESS_TOKEN, env.SUPABASE_ANON_KEY, env.STRIPE_SECRET_KEY, env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY];
  try { secrets.push(pgEnv(env.DATABASE_URL).PGPASSWORD); } catch { /* not given */ }
  const hide = (v) => clean(typeof v === "string" ? v : JSON.stringify(v ?? null), secrets).replace(/\s+/g, " ").slice(0, 220);
  const call = async (url, { method = "GET", headers = {}, body, raw = false } = {}) => {
    try {
      const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(60_000) }), bytes = Buffer.from(await res.arrayBuffer());
      if (raw) return { status: res.status, bytes };
      let json = null; try { json = JSON.parse(bytes.toString()); } catch { /* not every answer is */ }
      return { status: res.status, body: json, text: bytes.toString().slice(0, 400) };
    } catch { return { status: 0, body: null, bytes: Buffer.alloc(0), text: "no answer" }; }
  };
  const admin = (path, more = {}) => call(`${api}/v1/projects/${ref}${path}`, { ...more, headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, ...more.headers } });
  const git = (...args) => { const r = spawnSync("git", args, { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : null; };
  /** One read-only transaction, thrown away at the end, so even a mistake here can't write. */
  const ask = (sql) => {
    const r = spawnSync("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-f", "-"], { input: `begin transaction read only;\nset local statement_timeout = '60s';\n${sql};\nrollback;\n`, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, env: { ...process.env, ...pgEnv(env.DATABASE_URL), PGCONNECT_TIMEOUT: "15" } });
    if (r.error) throw new Error("psql isn't installed.");
    if (r.status !== 0) throw new Error(hide(r.stderr) || "The database didn't answer.");
    return r.stdout.trim();
  };
  const askJson = (sql) => JSON.parse(ask(sql) || "null");
  return { drill, ref, api, site, pay, hide, call, admin, git, ask, askJson, fnDir: join(opts.dir, "functions"), manifest: join(opts.dir, "functions.json"), rowsFile: join(opts.dir, "rows.json") };
}

const have = (t) => t.askJson("select coalesce(json_agg(version order by version), '[]') from supabase_migrations.schema_migrations where version ~ '^\\d{4}$'");
const filesHere = (dir) => readdirSync(dir).flatMap((f) => /^(\d{4})_[\w-]+\.sql$/.exec(f)?.[1] ?? []).sort();
const functionsHere = () => readdirSync("supabase/functions").filter((f) => existsSync(join("supabase/functions", f, "index.ts"))).sort();
const saved = (t) => (existsSync(t.manifest) ? JSON.parse(readFileSync(t.manifest, "utf8")) : null);

/** Every row's fingerprint. No name, address, or phone number is kept: an id, and a hash. */
export function rowsSql(columns) {
  const q = (v) => `"${v.replace(/"/g, '""')}"`, lit = (v) => `'${v.replace(/'/g, "''")}'`;
  return Object.entries(columns).map(([table, { key, cols }]) => { const [schema, name] = table.split("."); return `select json_build_array(${lit(table)}, coalesce(json_object_agg(k, h), '{}')) from (select ${key ? `case when ${q(key)}::text ~ '^[0-9a-f-]{36}$' or ${q(key)}::text ~ '^[0-9]{1,18}$' then ${q(key)}::text else md5(${q(key)}::text) end` : `md5(row(${cols.map(q).join(", ")})::text)`} as k, min(md5(row(${cols.map(q).join(", ")})::text)) as h from ${q(schema)}.${q(name)} group by 1) x`; }).join(";\n");
}
function readColumns(t) {
  return t.askJson(`select coalesce(json_object_agg(tbl, json_build_object('key', key, 'cols', cols)), '{}') from (
    select n.nspname || '.' || c.relname as tbl,
      (select case when array_length(i.indkey::int2[], 1) = 1 then (select attname from pg_attribute where attrelid = c.oid and attnum = i.indkey[0]) end from pg_index i where i.indrelid = c.oid and i.indisprimary) as key,
      (select json_agg(a.attname order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and (n.nspname <> 'auth' or a.attname in ('id', 'email', 'phone'))) as cols
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and (n.nspname in ('public', 'private') or (n.nspname, c.relname) = ('auth', 'users')) and n.nspname || '.' || c.relname <> all (array[${CHURN.map((v) => `'${v}'`).join(", ")}]) and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')) x`);
}
const readRows = (t, columns) => Object.fromEntries(t.ask(rowsSql(columns)).split("\n").filter(Boolean).map((l) => JSON.parse(l)));

async function before(t, env, opts) {
  const out = [], want = opts.app ? APP : SERVER, head = t.git("rev-parse", "HEAD"), full = t.git("rev-parse", `${want}^{commit}`), dirty = t.git("status", "--porcelain", "--untracked-files=no");
  out.push(!head ? fail("This folder", "Checkout", "Run this from the pilot folder.") : head === full ? ok("This folder", "Checkout", `At ${want}, for ${opts.app ? "the app" : "the server"}.`) : fail("This folder", "Checkout", `It's at ${head.slice(0, 7)}. Run: git checkout ${want}`));
  if (head) out.push(dirty ? fail("This folder", "No changes", `Changed here: ${list(dirty.split("\n").map((l) => l.trim().replace(/^\S+\s+/, "")))}. Run: git checkout .`) : ok("This folder", "No changes"));
  if (opts.app) {
    const key = env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY;
    out.push(!key ? skip("Stripe", "The app's key", "Set EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY to the one eas env:list shows.") : /^pk_test_/.test(key) ? ok("Stripe", "The app's key", "Test mode. No real card is charged.") : fail("Stripe", "The app's key", /^pk_live_/.test(key) ? "It's LIVE. TestFlight would charge real cards." : "That isn't a Stripe publishable key."));
    const eas = existsSync("apps/consumer/eas.json") ? JSON.parse(readFileSync("apps/consumer/eas.json", "utf8")) : null;
    out.push(eas?.build?.testflight ? ok("This folder", "Build", "eas.json has the testflight build.") : fail("This folder", "Build", "eas.json has no testflight build."));
    return out;
  }
  const docker = t.drill ? { status: 0 } : spawnSync("docker", ["info"], { stdio: "ignore" });
  out.push(docker.status === 0 ? ok("This Mac", "Docker", "Running.") : fail("This Mac", "Docker", "It isn't running. The backup and the deploy need it. Open Docker Desktop."));
  // An older CLI can't read our deno.lock, and stops halfway. A newer major one asks different questions.
  const cli = env.PILOT_CLI ? spawnSync(env.PILOT_CLI, ["--version"], { encoding: "utf8" }) : spawnSync("npx", ["-y", `supabase@${CLI}`, "--version"], { encoding: "utf8" });
  out.push(cli.stdout?.trim() === CLI ? ok("This Mac", "Supabase CLI", `${CLI}, through npx.`) : fail("This Mac", "Supabase CLI", `npx couldn't get ${CLI}. Check the internet, and that node is installed.`));

  if (!env.DATABASE_URL) out.push(skip("Database", "At 0070", "Set DATABASE_URL."));
  else {
    const where = dbRef(env.DATABASE_URL);
    if (!t.drill && where !== REF) out.push(fail("Database", "The right one", `DATABASE_URL is for ${where ?? "something that isn't our project"}, not ${REF}.`));
    else try {
      out.push(ok("Database", "The right one", t.ref), checkNight(have(t), filesHere("supabase/migrations")));
      const people = t.askJson("select json_build_object('open', (select count(*) from public.stops where status in ('pending', 'enroute') and service_date = (now() at time zone 'America/Los_Angeles')::date), 'thursday', (select count(*) from public.orders where stage = 'scheduled' and (scheduled_for at time zone 'America/Los_Angeles')::date = '2026-12-31'))");
      out.push(people.open > 0 ? look("Database", "Today's stops", `${s(people.open, "stop")} from today ${people.open === 1 ? "isn't" : "aren't"} finished. Wait for the last one.`) : ok("Database", "Today's stops", `None left. ${s(people.thursday, "pickup")} booked for December 31.`));
    } catch (e) { out.push(fail("Database", "Answers", t.hide(e.message))); }
  }
  if (!env.SUPABASE_ACCESS_TOKEN) { out.push(skip("Server", "Secrets", "Set SUPABASE_ACCESS_TOKEN."), skip("Server", "Functions", "Set SUPABASE_ACCESS_TOKEN."), skip("Stripe", "Test mode", "Set SUPABASE_ACCESS_TOKEN too.")); }
  else {
    const keys = await t.admin("/secrets"), fns = await t.admin("/functions");
    if (keys.status !== 200) out.push(fail("Server", "Secrets", `Supabase said ${keys.status}: ${t.hide(keys.text)}`), skip("Stripe", "Test mode", "It needs the list of secrets."));
    else {
      out.push(...checkSecrets(keys.body), checkStripeKey(env.STRIPE_SECRET_KEY?.trim(), keys.body));
      if (/^(sk|rk)_test_/.test(env.STRIPE_SECRET_KEY ?? "")) { const r = await t.call(`${t.pay}/v1/balance`, { headers: { Authorization: `Bearer ${env.STRIPE_SECRET_KEY.trim()}` } }); out.push(r.status === 200 && r.body?.livemode === false ? ok("Stripe", "The key works", "Stripe says it's test mode.") : fail("Stripe", "The key works", `Stripe said ${r.status}.`)); }
    }
    out.push(fns.status === 200 ? ok("Server", "Functions", `${s(fns.body.length, "function")} up now. "save" copies them.`) : fail("Server", "Functions", `Supabase said ${fns.status}.`));
    const b = await t.admin("/database/backups"), newest = (b.body?.backups ?? []).filter((x) => x.status === "COMPLETED").map((x) => x.inserted_at).sort().at(-1), hours = newest ? (Date.now() - Date.parse(newest)) / 3_600_000 : null;
    if (b.body?.pitr_enabled) out.push(ok("Backup", "Today's", "Supabase can go back to any minute."));
    else if (hours !== null && hours < 24) out.push(ok("Backup", "Today's", `The newest finished ${s(Math.round(hours), "hour")} ago.`));
    else if (hours !== null) out.push(fail("Backup", "Today's", `The newest is ${s(Math.round(hours / 24), "day")} old. Don't start without one from today.`));
    else out.push(look("Backup", "Today's", "Supabase didn't list one here."));
  }
  out.push(look("Backup", "Look yourself", "Supabase dashboard, Database, Backups: see one from today. It's the only way back for lost rows."));
  return out;
}

async function save(t, env, opts) {
  const G = "Saved", out = [];
  if (!env.DATABASE_URL || !env.SUPABASE_ACCESS_TOKEN) return [skip(G, "Everything", "Set DATABASE_URL and SUPABASE_ACCESS_TOKEN.")];
  if (!t.drill && dbRef(env.DATABASE_URL) !== REF) return [fail(G, "Everything", `DATABASE_URL isn't for ${REF}.`)];
  // A copy made after the deploy would be a copy of the wrong thing, on top of the right one.
  const on = have(t).filter((v) => v > FROM);
  if (on.length) return [fail(G, "Everything", `The deploy has started: ${list(on)}. Nothing was saved, so an earlier copy is safe.`)];
  mkdirSync(t.fnDir, { recursive: true }); chmodSync(opts.dir, 0o700);
  const listed = await t.admin("/functions");
  if (listed.status !== 200 || !Array.isArray(listed.body)) return [fail(G, "Functions", `Supabase said ${listed.status}: ${t.hide(listed.text)}`)];
  const kept = [], bad = [];
  await each(listed.body, 4, async (f) => {
    const r = await t.admin(`/functions/${f.slug}/body`, { raw: true }), bytes = r.status === 200 ? packed(r.bytes) : null;
    if (!bytes) { bad.push(`${f.slug} (${r.status})`); return; }
    writeFileSync(join(t.fnDir, `${f.slug}.eszip`), bytes, { mode: 0o600 });
    kept.push({ slug: f.slug, name: f.name, version: f.version, status: f.status, verify_jwt: f.verify_jwt, entrypoint_path: f.entrypoint_path, import_map_path: f.import_map_path ?? null, updated_at: f.updated_at, was: f.ezbr_sha256 ?? null, sha256: sha(bytes) });
  });
  kept.sort((a, b) => a.slug.localeCompare(b.slug));
  const newest = Math.max(0, ...kept.map((f) => Number(f.updated_at) || 0)), at = newest ? new Date(newest).toISOString() : null;
  const commit = at ? t.git("log", "-1", "--first-parent", `--before=${at}`, "--format=%h %cs %s", "origin/main") : null;
  writeFileSync(t.manifest, JSON.stringify({ ref: t.ref, saved_at: new Date().toISOString(), last_deploy: at, main_then: commit, functions: kept }, null, 2), { mode: 0o600 });
  out.push(bad.length ? fail(G, "Functions", `Couldn't copy ${list(bad)}. Run it again. Don't deploy without them.`) : kept.length ? ok(G, "Functions", `All ${kept.length}, byte for byte, with who may call each.`) : look(G, "Functions", "The server has none, so there's nothing to go back to."));
  if (at) out.push(look(G, "Last deployed", `${at.slice(0, 16).replace("T", " ")} UTC. main was then at ${commit ?? "a commit this folder doesn't have"}.`));
  const columns = readColumns(t), rows = readRows(t, columns), total = Object.values(rows).reduce((n, r) => n + Object.keys(r).length, 0);
  writeFileSync(t.rowsFile, JSON.stringify({ ref: t.ref, saved_at: new Date().toISOString(), columns, rows }), { mode: 0o600 });
  out.push(ok(G, "Rows", `${s(total, "row")} in ${s(Object.keys(rows).length, "table")}. Only an id and a fingerprint of each, no names or addresses.`));
  const go = join(opts.dir, "GO-BACK.txt");
  writeFileSync(go, `Going back, December 28. From the pilot folder.\n\n${backCommands({ have: NIGHT, dir: opts.dir, saved: true })}\n\n# If "restore" can't put the functions back, deploy them from the code that was live:\n# git checkout ${commit?.split(" ")[0] ?? "<the commit before tonight>"} && npx -y supabase@${CLI} functions deploy --project-ref ${REF}\n`, { mode: 0o600 });
  out.push(ok(G, "Going back", `${go} has every command.`));
  return out;
}

/** The same request Supabase's own tool makes, with the bytes that were live. */
async function put(t, f, bytes, exists) {
  const q = new URLSearchParams({ ...(exists ? {} : { slug: f.slug, name: f.name ?? f.slug }), verify_jwt: String(f.verify_jwt), ...(f.entrypoint_path ? { entrypoint_path: f.entrypoint_path } : {}), ...(f.import_map_path ? { import_map_path: f.import_map_path } : {}), ezbr_sha256: sha(bytes) });
  return t.admin(`/functions${exists ? `/${f.slug}` : ""}?${q}`, { method: exists ? "PATCH" : "POST", headers: { "Content-Type": "application/vnd.denoland.eszip" }, body: bytes });
}
function copyOf(t, f) {
  const file = join(t.fnDir, `${f.slug}.eszip`), bytes = existsSync(file) ? readFileSync(file) : null;
  return bytes && sha(bytes) === f.sha256 ? bytes : null;
}
async function tryRestore(t) {
  const G = "Going back works", m = saved(t);
  if (!m?.functions?.length) return [fail(G, "A saved copy", "Run save first.")];
  const small = m.functions.map((f) => ({ f, size: existsSync(join(t.fnDir, `${f.slug}.eszip`)) ? statSync(join(t.fnDir, `${f.slug}.eszip`)).size : Infinity })).sort((a, b) => a.size - b.size)[0].f, bytes = copyOf(t, small);
  if (!bytes) return [fail(G, "A saved copy", `${small.slug} isn't what was saved. Run save again.`)];
  const now = await t.admin("/functions");
  if (now.status !== 200) return [fail(G, "Supabase", `It said ${now.status}.`)];
  if (now.body.some((f) => f.slug === PROBE)) return [fail(G, "Throwaway function", `One called ${PROBE} is already there. Delete it in the dashboard, then run this again.`)];
  const out = [], made = await put(t, { ...small, slug: PROBE, name: PROBE, verify_jwt: true }, bytes, false);
  if (made.status !== 201 && made.status !== 200) return [fail(G, "Put one back", `Supabase said ${made.status}: ${t.hide(made.text)}. Go back by commit instead: the last lines of GO-BACK.txt.`)];
  try {
    const back = await t.admin(`/functions/${PROBE}/body`, { raw: true });
    out.push(back.status === 200 && Buffer.compare(unpacked(back.bytes), unpacked(bytes)) === 0 ? ok(G, "Put one back", `${small.slug}'s copy went up as ${PROBE} and came back the same, byte for byte. No live function was touched.`) : fail(G, "Put one back", "What came back isn't what was sent."));
  } finally {
    const gone = await t.admin(`/functions/${PROBE}`, { method: "DELETE" });
    out.push(gone.status < 300 && gone.status > 0 ? ok(G, "Cleaned up", `${PROBE} is gone.`) : fail(G, "Cleaned up", `${PROBE} is still there. Delete it in the dashboard. It can't do anything without a sign-in.`));
  }
  return out;
}
async function restore(t, opts) {
  const G = "Functions", m = saved(t);
  if (!m?.functions?.length) return [fail(G, "A saved copy", `There's none in ${opts.dir}.`)];
  if (m.ref !== t.ref) return [fail(G, "A saved copy", "It's from another project.")];
  const unknown = opts.names.filter((n) => !m.functions.some((f) => f.slug === n)), want = m.functions.filter((f) => !opts.names.length || opts.names.includes(f.slug));
  if (unknown.length) return [fail(G, "A saved copy", `None of ${list(unknown)}.`)];
  const broken = want.filter((f) => !copyOf(t, f)).map((f) => f.slug);
  if (broken.length) return [fail(G, "A saved copy", `${list(broken)} isn't what was saved. Nothing was changed.`)];
  const now = await t.admin("/functions");
  if (now.status !== 200) return [fail(G, "Supabase", `It said ${now.status}. Nothing was changed.`)];
  const same = [], done = [], bad = [];
  for (const f of want) {
    const live = now.body.find((x) => x.slug === f.slug), bytes = copyOf(t, f);
    if (live && live.verify_jwt === f.verify_jwt && live.ezbr_sha256 && [f.was, f.sha256].includes(live.ezbr_sha256)) { same.push(f.slug); continue; }
    const r = await put(t, f, bytes, Boolean(live));
    if (r.status >= 200 && r.status < 300) done.push(f); else bad.push(`${f.slug} (${r.status})`);
  }
  // Look, instead of trusting it.
  const after = await t.admin("/functions"), off = done.filter((f) => { const x = after.body?.find((y) => y.slug === f.slug); return !x || x.status !== "ACTIVE" || x.verify_jwt !== f.verify_jwt; }).map((f) => f.slug);
  return [
    bad.length || off.length ? fail(G, "Put back", `${list([...bad, ...off])} didn't go. Run it again.`) : ok(G, "Put back", `${s(done.length, "function")}, as ${done.length === 1 ? "it was" : "they were"} on ${m.saved_at.slice(0, 16).replace("T", " ")} UTC.`),
    ...(same.length ? [ok(G, "Already the same", `${same.length}.`)] : []),
  ];
}

async function after(t, env, opts) {
  const out = [], start = Date.now(), names = functionsHere(), open = openInConfig(readFileSync("supabase/config.toml", "utf8")).filter((n) => names.includes(n)), m = saved(t);
  if (!env.SUPABASE_ACCESS_TOKEN) out.push(skip("Functions", "Deployed", "Set SUPABASE_ACCESS_TOKEN."));
  else { const r = await t.admin("/functions"); out.push(...(r.status === 200 ? checkDeployed({ names, open, now: r.body, was: m?.functions }) : [fail("Functions", "Deployed", `Supabase said ${r.status}.`)])); }
  if (!env.SUPABASE_ANON_KEY) out.push(skip("Functions", "Awake", "Set SUPABASE_ANON_KEY."));
  else {
    const anon = { apikey: env.SUPABASE_ANON_KEY.trim() }, asleep = [], letIn = [], broke = [];
    await each(names, 8, async (n) => {
      const url = `${t.site}/functions/v1/${n}`, up = await t.call(url, { method: "OPTIONS", headers: { ...anon, Origin: "https://rapidual.com", "Access-Control-Request-Method": "POST" } });
      if (up.status === 0 || up.status === 404 || up.status >= 500) { asleep.push(`${n} (${up.status || "no answer"})`); return; }
      const r = await t.call(url, { method: "POST", headers: { ...anon, "Content-Type": "application/json" }, body: "{}" });
      // "Ignored" is what one that's switched off says to everybody.
      if (r.status >= 200 && r.status < 300) { if (r.body?.ignored !== true) letIn.push(n); } else if (r.status === 0 || (r.status >= 500 && r.status !== 503)) broke.push(`${n} (${r.status || "no answer"})`);
    });
    out.push(asleep.length ? fail("Functions", "Awake", `${list(asleep)} didn't start.`) : ok("Functions", "Awake", `All ${names.length} start.`));
    out.push(letIn.length ? fail("Functions", "Strangers", `${list(letIn)} answered someone who isn't signed in.`) : ok("Functions", "Strangers", "Every one turns away someone who isn't signed in."));
    if (broke.length) out.push(fail("Functions", "Errors", `${list(broke)} broke instead of saying no. Check their secrets.`));
    const forged = await t.call(`${t.site}/functions/v1/stripe-webhook`, { method: "POST", headers: { ...anon, "stripe-signature": "t=1,v1=00", "Content-Type": "application/json" }, body: JSON.stringify({ id: "evt_smoke", type: "payment_intent.succeeded" }) });
    out.push(forged.status === 400 ? ok("Functions", "A forged Stripe message", "Refused.") : fail("Functions", "A forged Stripe message", `Answered ${forged.status}, not 400.`));
  }
  if (!env.DATABASE_URL) return [...out, skip("Database", "Everything", "Set DATABASE_URL.")];
  if (!t.drill && dbRef(env.DATABASE_URL) !== REF) return [...out, fail("Database", "The right one", `DATABASE_URL isn't for ${REF}.`)];
  try {
    if (have(t).at(-1) !== TO) return [...out, fail("Database", "At 0095", `It's at ${have(t).at(-1)}. Run step 3 again.`)];
    const day = newportDay(t), back = t.ask(`select public.next_service_day('${day}')`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(back)) throw new Error("The return day isn't a date.");
    for (const c of t.askJson(`select json_agg(x order by part = 'Database' desc, n) from (${afterSql(day, back)}) x`)) out.push(c.good ? ok(c.part, c.what, c.found) : fail(c.part, c.what, c.found));
    // Asked the way the app asks, as a customer who lives there, and then thrown away. Says how many windows, and never whose door.
    const newport = "from public.addresses a where a.zip in ('92660', '92661', '92662', '92663', '92625', '92657') order by a.created_at limit 1";
    const windows = t.askJson(`do $x$ begin perform set_config('request.jwt.claims', (select json_build_object('sub', a.user_id, 'role', 'authenticated')::text ${newport}), true); end $x$;
      select coalesce(json_agg(to_char(starts_at at time zone 'America/Los_Angeles', 'FMHH12 AM') order by starts_at) filter (where service_date = '${day}'), '[]') from public.available_pickup_days((select a.id ${newport}), 14)`);
    out.push(windows.length ? ok(day, "A Newport customer sees it", `${s(windows.length, "window")}: ${windows.join(", ")}.`) : fail(day, "A Newport customer sees it", "No windows are offered. Past the cutoff on the 30th, that's right."));
  } catch (e) {
    out.push(/Address not found/.test(e.message) ? look("December 31", "A Newport customer sees it", "No customer has a Newport address yet. Book one in the app to check.") : fail("Database", "Answers", t.hide(e.message)));
  }
  if (!existsSync(t.rowsFile)) out.push(skip("Rows", "As they were", `There's no copy in ${opts.dir}. Run save before a deploy.`));
  else try { const was = JSON.parse(readFileSync(t.rowsFile, "utf8")); out.push(compareRows(was.rows, readRows(t, was.columns))); } catch (e) { out.push(fail("Rows", "As they were", t.hide(e.message))); }
  out.push(ok("Time", `${Math.round((Date.now() - start) / 1000)} seconds`));
  return out;
}

async function main(argv, env) {
  let opts, t;
  try { opts = parseArgs(argv); } catch (e) { console.error(e.message); return 2; }
  if (opts.act === "help") { console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0].split("\n").slice(2).map((l) => l.replace(/^ \* ?/, "")).join("\n")); return 0; }
  try { t = tools(env, opts); } catch (e) { console.error(e.message); return 2; }
  if (["try-restore", "restore"].includes(opts.act)) {
    if (opts.yes !== t.ref) { console.error(`This changes the server. Add: --yes ${t.ref}`); return 2; }
    if (!env.SUPABASE_ACCESS_TOKEN) { console.error("Set SUPABASE_ACCESS_TOKEN."); return 2; }
  }
  let checks;
  try {
    if (opts.act === "back") {
      if (!env.DATABASE_URL) { console.error("Set DATABASE_URL."); return 2; }
      const m = saved(t), now = env.SUPABASE_ACCESS_TOKEN ? (await t.admin("/functions")).body ?? [] : [];
      console.log(backCommands({ have: have(t), dir: opts.dir, saved: Boolean(m), extra: m ? now.map((f) => f.slug).filter((n) => !m.functions.some((f) => f.slug === n)) : [] }));
      return 0;
    }
    checks = await { before, save, "try-restore": tryRestore, after, restore: (x) => restore(x, opts) }[opts.act](t, env, opts);
  } catch (e) { console.error(t.hide(e instanceof Error ? e.message : String(e))); return 1; }
  const MARK = { ok: "✔", fail: "✘", look: "!", skip: "?" }, n = (k) => checks.filter((c) => c.status === k).length, good = !n("fail") && !n("skip");
  for (const g of new Set(checks.map((c) => c.group))) { console.log(`\n${g}`); for (const c of checks.filter((x) => x.group === g)) console.log(`  ${MARK[c.status]} ${c.name}${c.detail ? `: ${c.status === "skip" ? "not checked. " : ""}${c.detail}` : ""}`); }
  const last = { before: ["GO. Next: save.", "NO-GO. Fix each ✘ and ?, then run it again."], save: ["SAVED. Next: try-restore.", "NOT ALL SAVED. Don't deploy yet."], "try-restore": ["IT GOES BACK. You can deploy.", "Going back isn't proven. Don't deploy yet."], after: ["GO. It works.", "NO-GO. The runbook says what to do about each one."], restore: ["DONE. The old functions are live.", "NOT ALL OF IT WENT BACK."] }[opts.act];
  console.log(`\n${good ? (opts.app ? "GO. Build it." : last[0]) : last[1]} ${n("ok")} right, ${n("fail")} wrong, ${n("skip")} not checked, ${n("look")} to look at.`);
  return good ? 0 : 1;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exit(await main(process.argv.slice(2), process.env));
