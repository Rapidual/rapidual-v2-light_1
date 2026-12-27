/**
 * Proves `pnpm pilot-smoke` on this machine, against real sign-in, real locks, and real functions. It passes twice in a row,
 * leaves the database as it found it, cleans up after a run that was cut off, and fails when a lock is taken away.
 *
 *   node e2e/smoke-local.mjs     (after supabase start, like e2e/local.mjs)
 */
import { spawnSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { localSupabase, startStack } from "./stack.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), OUT = path.resolve("e2e-results");
fs.mkdirSync(OUT, { recursive: true });
const NEEDED = ["stripe-webhook", "stripe-record-bag-count", "quote-laundry", "request-pickup", "same-day-checkout", "shop-checkout", "settle-shop-orders", "settle-job-holds", "send-push", "stripe-watch", "delete-account", "run-driver-payouts"];
const { db } = localSupabase();
const sql = (q) => { const r = spawnSync("psql", [db, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
/** Every row in every table of ours, and every account. Bag codes stay on purpose: one is never used twice. So does the count of calls that launch security keeps, by a hash and not a person. */
const count = () => sql(`select coalesce(string_agg(t || ' ' || n, ', ' order by t), '') from (select schemaname || '.' || relname as t, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from %I.%I', schemaname, relname), false, true, '')))[1]::text::int as n from pg_stat_user_tables where schemaname in ('public', 'private') or (schemaname, relname) = ('auth', 'users')) x where n > 0 and t not in ('private.bag_codes', 'private.edge_rate_limits')`);
/** Timed jobs run on this database too, and at a five-minute mark one of them writes a row of its own. */
const timers = (on) => sql(`select count(cron.alter_job(jobid, active := ${on})) from cron.job`);
let failed = 0, stack = null;
const check = (name, good, detail = "") => { if (!good) failed += 1; console.log(`${good ? "PASS" : "FAIL"}  ${name}${good ? "" : `\n${detail}`}`); };
try {
  timers(false);
  stack = await startStack({ out: OUT, needed: NEEDED });
  const smoke = (args = ["--write", "local"], more = {}) => new Promise((done) => {
    const p = spawn(process.execPath, [path.join(ROOT, "scripts/pilot-smoke.mjs"), ...args], { env: { ...stack.env, SUPABASE_URL: stack.url, STRIPE_API_BASE: stack.stripeUrl, SMOKE_FUNCTIONS: NEEDED.join(","), ...more } });
    let said = "";
    p.stdout.on("data", (d) => { said += d; }); p.stderr.on("data", (d) => { said += d; }); p.on("exit", (code) => done({ code, said }));
  });
  const before = count(), first = await smoke();
  console.log(first.said);
  check("everything works, and nothing's left", first.code === 0 && count() === before, `${first.said}\nbefore ${before}\nafter  ${count()}`);
  const second = await smoke();
  check("again, right after", second.code === 0 && count() === before, second.said);
  const reads = await smoke([]);
  check("without --write it makes nothing", reads.code === 0 && /Not run/.test(reads.said) && count() === before, reads.said);
  for (const [name, args, more] of [["a live Stripe key stops it", ["--write", "local"], { STRIPE_SECRET_KEY: "sk_live_notreal" }], ["so does naming another project", ["--write", "abcdefghijklmnopqrst"], {}]]) {
    const r = await smoke(args, more);
    check(name, r.code === 2 && !/sk_live/.test(r.said) && count() === before, r.said);
  }
  // Cut off halfway, a while ago.
  sql(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous) values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', 'smoke-0123456789ab-a@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{}', now() - interval '1 hour', now(), '', '', '', '', false, false)`);
  const third = await smoke();
  check("one that was cut off is cleaned up by the next", third.code === 0 && /Cleaned up 1/.test(third.said) && count() === before, third.said);
  // Take a lock away, and it has to notice.
  sql("alter table public.addresses disable row level security; alter table public.orders disable row level security");
  const hole = await smoke();
  sql("alter table public.addresses enable row level security; alter table public.orders enable row level security");
  check("with two tables unlocked, it fails and names them", hole.code === 1 && /They saw addresses/.test(hole.said) && count() === before, hole.said);
  check("it never prints a key or a token", ![first, hole].some((r) => /eyJ[\w-]{8,}\.|sk_test_/.test(r.said)));
} catch (e) {
  failed += 1; console.error(e instanceof Error ? e.stack : e);
} finally {
  timers(true);
  stack?.stop();
}
process.exit(failed ? 1 : 0);
