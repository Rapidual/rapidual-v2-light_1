/**
 * The same end-to-end run as the hosted one, on this machine: real sign-in, real
 * row-level security, and the real Edge Functions, with a fake Stripe.
 *
 *   supabase start -x studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,edge-runtime
 *   node e2e/local.mjs
 *
 * It needs no secret, so it runs on every pull request and always leaves e2e-results/.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFakeStripe } from "./fake-stripe.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve("e2e-results");
fs.mkdirSync(OUT, { recursive: true });

const status = spawnSync("supabase", ["status", "-o", "env"], { encoding: "utf8", cwd: ROOT });
const value = (name) => new RegExp(`^${name}="?([^"\\n]+)"?$`, "m").exec(status.stdout ?? "")?.[1];
const api = value("API_URL"), anon = value("ANON_KEY"), service = value("SERVICE_ROLE_KEY");
if (!api || !anon || !service) { console.error("Local Supabase isn't running. Start it first."); process.exit(1); }
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(api)) { console.error("Refusing to run: this isn't a local server."); process.exit(1); }

// Below 32768, where Linux doesn't hand out ports on its own.
const GATE = 24600, STRIPE = 24601;
const FUNCTIONS = fs.readdirSync(path.join(ROOT, "supabase/functions")).filter((f) => fs.existsSync(path.join(ROOT, "supabase/functions", f, "index.ts")));
const NEEDED = ["stripe-setup-laundry", "stripe-record-bag-count", "stripe-retry-laundry", "stripe-webhook", "stripe-charge-cart", "stripe-charge-tip", "stripe-payment-methods", "stripe-charge-bag", "resolve-bag-count", "send-push", "delete-account"];
// The routing engine's, when they're in this branch.
NEEDED.push(...["reoptimize-driver-route", "record-stop-event", "replay-route-day"].filter((name) => FUNCTIONS.includes(name)));
for (const name of NEEDED) if (!FUNCTIONS.includes(name)) { console.error(`No function called ${name}.`); process.exit(1); }
const ports = Object.fromEntries(NEEDED.map((name, i) => [name, 24610 + i]));
const secret = () => crypto.randomBytes(16).toString("hex");
const WEBHOOK = "whsec_" + secret(), HQ = secret();

const env = {
  ...process.env, SUPABASE_URL: api, SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service,
  STRIPE_SECRET_KEY: "sk_test_localdummy0000", STRIPE_WEBHOOK_SECRET: WEBHOOK, WASHHQ_FN_SECRET: HQ,
  FAKE_STRIPE_URL: `http://127.0.0.1:${STRIPE}`, DENO_NO_PACKAGE_JSON: "1", NO_COLOR: "1",
};
// No Apple key, on purpose: that's how the app ships until there is one.
for (const name of ["APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"]) delete env[name];

// The push secret lives in the database's vault. Without one the function can only fail.
const seeded = spawnSync("psql", [value("DB_URL"), "-v", "ON_ERROR_STOP=1", "-qAt", "-c", "select vault.create_secret(encode(extensions.gen_random_bytes(16), 'hex'), 'push_dispatch_secret') where not exists (select 1 from vault.secrets where name = 'push_dispatch_secret')"], { encoding: "utf8" });
if (seeded.status !== 0) { console.error(seeded.stderr || "psql is missing"); process.exit(1); }

const children = NEEDED.map((name) => {
  const log = fs.openSync(path.join(OUT, `${name}.log`), "w");
  return spawn(process.env.DENO ?? "deno", [
    "run", "--allow-all", "--no-lock", "--node-modules-dir=none",
    "--preload", path.join(ROOT, "qa/pr45-webhook/fake-stripe-fetch.ts"),
    "--config", path.join(ROOT, "supabase/functions/deno.json"),
    path.join(ROOT, "supabase/functions", name, "index.ts"),
  ], { env: { ...env, DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${ports[name]}` }, stdio: ["ignore", log, log] });
});
const stripe = await startFakeStripe({ port: STRIPE, webhookUrl: `http://127.0.0.1:${ports["stripe-webhook"]}`, webhookSecret: WEBHOOK });

/** One address for everything, the way the hosted project has one. */
const gate = http.createServer((req, res) => {
  const fn = /^\/functions\/v1\/([a-z0-9-]+)/.exec(req.url)?.[1];
  if (fn && !ports[fn]) { res.writeHead(404, { "content-type": "application/json" }); return res.end('{"code":"NOT_FOUND","message":"Requested function was not found"}'); }
  const to = fn ? new URL(`http://127.0.0.1:${ports[fn]}${req.url}`) : new URL(req.url, api);
  const up = http.request(to, { method: req.method, headers: { ...req.headers, host: to.host } }, (back) => { res.writeHead(back.statusCode, back.headers); back.pipe(res); });
  up.on("error", (e) => { res.writeHead(502, { "content-type": "application/json" }); res.end(JSON.stringify({ message: e.code })); });
  req.pipe(up);
});
await new Promise((ready) => gate.listen(GATE, "127.0.0.1", ready));

let code = 1;
try {
  const until = Date.now() + 180_000;
  for (const name of NEEDED) {
    for (;;) {
      if (await fetch(`http://127.0.0.1:${ports[name]}`, { method: "OPTIONS" }).then(() => true, () => false)) break;
      if (Date.now() > until) throw new Error(`${name} never started. See e2e-results/${name}.log`);
      await new Promise((r) => setTimeout(r, 400));
    }
  }
  const run = spawn(process.execPath, [path.join(ROOT, "e2e/run.mjs")], {
    stdio: "inherit",
    env: { ...env, SUPABASE_URL: `http://127.0.0.1:${GATE}`, E2E_WHERE: "local", STRIPE_API_BASE: `http://127.0.0.1:${STRIPE}` },
  });
  code = await new Promise((done) => run.on("exit", (c) => done(c ?? 1)));
  if (stripe.unknown.length) { console.error(`The fake Stripe was asked for something it doesn't know: ${stripe.unknown.join(", ")}`); code = 1; }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  for (const child of children) child.kill();
  gate.close(); gate.closeAllConnections?.();
  stripe.server.close(); stripe.server.closeAllConnections?.();
}
if (!fs.existsSync(path.join(OUT, "summary.md"))) { console.error("The run left no results."); code = 1; }
process.exit(code);
