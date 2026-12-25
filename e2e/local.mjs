/**
 * The same end-to-end run as the hosted one, on this machine: real sign-in, real
 * row-level security, and the real Edge Functions, with a fake Stripe.
 *
 *   supabase start -x studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,edge-runtime
 *   node e2e/local.mjs
 *
 * It needs no secret, so it runs on every pull request and always leaves e2e-results/.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startStack } from "./stack.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.resolve("e2e-results");
fs.mkdirSync(OUT, { recursive: true });

const NEEDED = ["stripe-setup-laundry", "stripe-record-bag-count", "stripe-retry-laundry", "stripe-webhook", "stripe-charge-cart", "stripe-charge-tip", "stripe-payment-methods", "stripe-charge-bag", "resolve-bag-count", "send-push", "delete-account"];
// The routing engine's, when they're in this branch.
NEEDED.push(...["reoptimize-driver-route", "record-stop-event", "replay-route-day"].filter((name) => fs.existsSync(path.join(ROOT, "supabase/functions", name, "index.ts"))));

let code = 1, stack = null;
try {
  stack = await startStack({ out: OUT, needed: NEEDED });
  const run = spawn(process.execPath, [path.join(ROOT, "e2e/run.mjs")], {
    stdio: "inherit",
    env: { ...stack.env, SUPABASE_URL: stack.url, E2E_WHERE: "local", STRIPE_API_BASE: stack.stripeUrl },
  });
  code = await new Promise((done) => run.on("exit", (c) => done(c ?? 1)));
  if (stack.stripe.unknown.length) { console.error(`The fake Stripe was asked for something it doesn't know: ${stack.stripe.unknown.join(", ")}`); code = 1; }
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  stack?.stop();
}
if (!fs.existsSync(path.join(OUT, "summary.md"))) { console.error("The run left no results."); code = 1; }
process.exit(code);
