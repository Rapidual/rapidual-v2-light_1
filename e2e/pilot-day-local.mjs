/**
 * December 28, start to finish, on this machine: a database at 0070 with people and pickups in it, the real functions from a675af8,
 * and a stand-in for Supabase's own API. It runs the runbook's commands, breaks things on purpose, and goes back.
 *
 *   node e2e/pilot-day-local.mjs     (after supabase start. It resets the local database, twice)
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliCompressSync } from "node:zlib";
import { APP, NEEDED, SERVER } from "../scripts/pilot-day.mjs";
import { FAKE_REF, FAKE_TOKEN, startFakeSupabase } from "./fake-supabase-api.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-day-")), DIR = path.join(TMP, "pilot"), KEEP = path.join(TMP, "backup"), KEY = "sk_test_localdummy0000";
let failed = 0;
const check = (name, good, detail = "") => { if (!good) failed += 1; console.log(`${good ? "PASS" : "FAIL"}  ${name}${good ? "" : `\n${detail}`}`); };
const must = (cmd, args, more = {}) => { const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26, ...more }); if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 3).join(" ")}\n${(r.stderr || r.stdout || "").slice(-1500)}`); return r.stdout; };

must("git", ["-C", ROOT, "worktree", "add", "--detach", "-f", DIR, SERVER]);
const DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres", inPilot = { cwd: DIR, env: { ...process.env, DATABASE_URL: DB } };
const sql = (q) => must("psql", [DB, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q]).trim();
let api = null, stack = null, pay = null;
try {
  must("supabase", ["db", "reset", "--local", "--version", "0070"], inPilot);
  sql("select count(cron.alter_job(jobid, active := false)) from cron.job where jobname <> 'none'");
  must("psql", [DB, "-X", "-q", "-v", "ON_ERROR_STOP=1", "-f", path.join(ROOT, "e2e/fixtures/pilot-0070.sql")]);
  if (!fs.existsSync(path.join(DIR, "node_modules"))) fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(DIR, "node_modules"));

  // What was live before tonight: older bundles, one of them not in a675af8 at all.
  const names = fs.readdirSync(path.join(DIR, "supabase/functions")).filter((f) => fs.existsSync(path.join(DIR, "supabase/functions", f, "index.ts")));
  const { openInConfig } = await import("../scripts/pilot-day.mjs"), open = openInConfig(fs.readFileSync(path.join(DIR, "supabase/config.toml"), "utf8"));
  const bundle = (name, when) => Buffer.concat([Buffer.from("EZBR"), brotliCompressSync(Buffer.from(`ESZIP2.3 ${name} ${when} ${"x".repeat(name.length * 400)}`))]);
  api = await startFakeSupabase({ secrets: [...NEEDED.map((n) => [n, n === "STRIPE_SECRET_KEY" ? KEY : `not-a-secret-${n}`])] });
  const before = names.filter((n) => !["replay-route-day", "routing-preflight", "quote-pickup-eta"].includes(n));
  for (const n of [...before, "old-one"]) api.up(n, bundle(n, "before"), { verify_jwt: String(!open.includes(n)), entrypoint_path: `file:///src/${n}/index.ts` });
  const live = () => JSON.stringify([...before, "old-one"].map((n) => [n, api.bodies.get(n)?.toString("base64"), api.fns.get(n)?.verify_jwt])), was = live();

  pay = http.createServer((_q, r) => { r.setHeader("content-type", "application/json"); r.end('{"object":"balance","livemode":false}'); }); await new Promise((r) => pay.listen(24603, "127.0.0.1", r));
  // The real functions from that commit, each one running.
  const out = path.join(TMP, "logs"); fs.mkdirSync(out);
  stack = await (await import(pathToFileURL(path.join(DIR, "e2e/stack.mjs")).href)).startStack({ out, needed: names });
  const env = { ...process.env, PILOT_REHEARSAL: "1", PILOT_API: api.url, PILOT_SITE: stack.url, PILOT_STRIPE: "http://127.0.0.1:24603", PILOT_CLI: path.join(TMP, "cli"), DATABASE_URL: DB, SUPABASE_ACCESS_TOKEN: FAKE_TOKEN, SUPABASE_ANON_KEY: stack.env.SUPABASE_ANON_KEY, STRIPE_SECRET_KEY: KEY };
  fs.writeFileSync(env.PILOT_CLI, "#!/bin/sh\necho 2.122.1\n", { mode: 0o755 });
  const all = [], day = (args, more = {}) => new Promise((done) => {
    // Not spawnSync: the servers it talks to are in this process.
    const p = spawn(process.execPath, [path.join(ROOT, "scripts/pilot-day.mjs"), ...args, "--dir", KEEP], { cwd: DIR, env: { ...env, ...more } });
    let said = "";
    p.stdout.on("data", (d) => { said += d; }); p.stderr.on("data", (d) => { said += d; }); p.on("exit", (code) => { all.push(said); done({ code, said }); });
  });
  const writes = () => api.log.filter((l) => !l.startsWith("GET")).length;

  // ── Before ──
  let r = await day(["before"]);
  check("before says go", r.code === 0 && /GO\. Next: save/.test(r.said) && /64 files on/.test(r.said), r.said);
  if (process.env.SHOW) console.log(r.said);
  r = await day(["before"], { STRIPE_SECRET_KEY: "sk_live_notreal000000" }); check("a live Stripe key is a no", r.code === 1 && /LIVE/.test(r.said) && !/sk_live/.test(r.said), r.said);
  r = await day(["before"], { STRIPE_SECRET_KEY: "sk_test_someoneelses00" }); check("so is a test key the server doesn't use", r.code === 1 && /different key/.test(r.said), r.said);
  r = await day(["before"], { DATABASE_URL: "" }); check("so is anything it couldn't check", r.code === 2 || r.code === 1, r.said);
  fs.appendFileSync(path.join(DIR, "package.json"), " "); r = await day(["before"]); check("so is a changed checkout", r.code === 1 && /package\.json/.test(r.said), r.said); must("git", ["-C", DIR, "checkout", "-q", "."]);
  r = await day(["before", "--app"]); check("and the server's commit isn't the app's", r.code === 1 && r.said.includes(`git checkout ${APP}`), r.said);
  must("git", ["-C", DIR, "checkout", "-q", APP]); r = await day(["before", "--app"], { EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_x1x1x1x1" }); check("the app's commit and test key pass", r.code === 0, r.said); must("git", ["-C", DIR, "checkout", "-q", SERVER]);
  check("nothing so far wrote to the server", writes() === 0, api.log.join("\n"));

  // ── Save ──
  r = await day(["save"]); if (process.env.SHOW) console.log(r.said);
  check("save copies every function and remembers every row", r.code === 0 && new RegExp(`All ${before.length + 1}, byte for byte`).test(r.said) && writes() === 0, r.said);
  const kept = fs.readFileSync(path.join(KEEP, "rows.json"), "utf8");
  check("what it keeps has nobody's name, street, or email", !/Rehearsal|Newport|@rapidual|ExponentPushToken/i.test(kept), kept.slice(0, 300));
  r = await day(["try-restore"]); check("putting one back needs the project typed out", r.code === 2 && writes() === 0, r.said);
  r = await day(["try-restore", "--yes", FAKE_REF]); if (process.env.SHOW) console.log(r.said);
  check("a saved function goes back, on a throwaway one", r.code === 0 && !api.fns.has("restore-check") && live() === was, r.said);

  // ── The deploy, as the runbook has it ──
  const nights = must("python3", ["scripts/apply_migs.py", "--fail-on-warning"], inPilot); check("22 files go on", (nights.match(/^applied /gm) ?? []).length === 22, nights);
  sql("select count(cron.alter_job(jobid, active := true)) from cron.job"); sql("update private.backend_errors set acknowledged_at = now() where acknowledged_at is null");
  r = await day(["save"]); check("save won't write over the good copy now", r.code === 1 && /has started/.test(r.said), r.said);
  for (const n of names) api.up(n, bundle(n, "tonight"), { verify_jwt: String(!open.includes(n)) });
  r = await day(["after"]); if (process.env.SHOW) console.log(r.said);
  check("after says go", r.code === 0 && /3 windows: 8 AM, 11 AM, 2 PM/.test(r.said), r.said);
  const seconds = Number(/(\d+) seconds/.exec(r.said)?.[1]); check(`in under two minutes (${seconds} s)`, seconds < 120);

  // ── Things that go wrong ──
  const wrong = async (name, make, undo, want) => { make(); const x = await day(["after"]); undo(); check(name, x.code === 1 && want.test(x.said), x.said); };
  await wrong("it catches a changed row", () => sql("update public.addresses set line2 = 'Apt 9' where id = 'ad000000-0000-4000-8000-000000000001'"), () => sql("update public.addresses set line2 = null where id = 'ad000000-0000-4000-8000-000000000001'"), /Changed: public\.addresses ad000000-0000-4000-8000-000000000001/);
  await wrong("a table with no lock", () => sql("alter table public.addresses disable row level security"), () => sql("alter table public.addresses enable row level security"), /row lock: 1 without/);
  await wrong("a switch that's on", () => sql(`update public.app_settings set value = value || '{"enabled": true}' where key = 'shop_plus'`), () => sql(`update public.app_settings set value = value || '{"enabled": false}' where key = 'shop_plus'`), /shop_plus/);
  const newportDay = sql("select min((scheduled_for at time zone 'America/Los_Angeles')::date) from public.orders where route_id = 'oc-newport-coast' and stage = 'scheduled'");
  await wrong("Newport closed on its pickup day", () => sql(`begin; create table private.keep_days as select * from public.app_settings where key = 'closed_dates'; update public.app_settings set value = value || '[{"date": "${newportDay}", "name": "Test"}]' where key = 'closed_dates'; commit`), () => sql("update public.app_settings s set value = k.value from private.keep_days k where s.key = k.key; drop table private.keep_days"), /No windows are offered|Newport Beach is open/);
  await wrong("a function that never went up", () => { api.held = api.fns.get("request-pickup"); api.fns.delete("request-pickup"); }, () => api.fns.set("request-pickup", api.held), /Not there: request-pickup/);
  await wrong("one anybody could call", () => { api.fns.get("refund-order").verify_jwt = false; }, () => { api.fns.get("refund-order").verify_jwt = true; }, /refund-order has the wrong sign-in rule/);
  r = await day(["after"]); check("and says go again once they're fixed", r.code === 0, r.said);

  // ── Going back ──
  fs.appendFileSync(path.join(KEEP, "functions/send-push.eszip"), "x"); r = await day(["restore", "--yes", FAKE_REF]); check("it won't put back a damaged copy, or any of the rest", r.code === 1 && /Nothing was changed/.test(r.said), r.said);
  fs.truncateSync(path.join(KEEP, "functions/send-push.eszip"), fs.statSync(path.join(KEEP, "functions/send-push.eszip")).size - 1);
  r = await day(["restore", "quote-laundry", "--yes", FAKE_REF]); check("one function goes back by itself", r.code === 0 && /1 function,/.test(r.said) && api.log.filter((l) => l === "PATCH /functions/quote-laundry").length === 1, r.said);
  r = await day(["restore", "--yes", FAKE_REF]); if (process.env.SHOW) console.log(r.said);
  check("then all of them, byte for byte, with who may call each", r.code === 0 && live() === was, r.said);
  r = await day(["restore", "--yes", FAKE_REF]); check("a second time changes nothing", r.code === 0 && /Already the same/.test(r.said), r.said);
  r = await day(["back"]); if (process.env.SHOW) console.log(r.said);
  check("back lists tonight's files, newest first", /for v in 0095 0094 .* 0072 0071;/.test(r.said) && /quote-pickup-eta/.test(r.said), r.said);
  const undone = must("bash", ["-c", r.said.split("\n").filter((l) => !l.startsWith("node ") && !l.startsWith("#")).join("\n")], inPilot);
  check("and its commands take all 22 off", (undone.match(/^undid /gm) ?? []).length === 22 && sql("select max(version) from supabase_migrations.schema_migrations") === "0070", undone);
  r = await day(["before"]); check("we're where we started", r.code === 0, r.said);
  const { compareRows, rowsSql } = await import("../scripts/pilot-day.mjs"), old = JSON.parse(kept), rows = Object.fromEntries(must("psql", [DB, "-X", "-qAt", "-f", "-"], { input: rowsSql(old.columns) }).split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  const same = compareRows(old.rows, rows); check("with every row as it was", same.status === "ok", same.detail);
  check("and none of it ever printed a key", !all.some((x) => x.includes(FAKE_TOKEN) || x.includes(env.SUPABASE_ANON_KEY) || /sk_(test|live)_\w/.test(x)));
} catch (e) {
  failed += 1; console.error(e instanceof Error ? e.stack : e);
} finally {
  stack?.stop(); api?.stop(); pay?.close();
  spawnSync("git", ["-C", ROOT, "worktree", "remove", "--force", DIR]); fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} FAILED` : "\nAll of it works.");
process.exit(failed ? 1 : 0);
