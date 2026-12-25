#!/usr/bin/env node
// Read-only Stripe preflight. CI passes a fixture. An operator can pass the
// live environment instead. The report never prints a secret and never calls Stripe.
import { readFileSync } from "node:fs";
import { runStripePreflight } from "../packages/utils/src/stripePreflight.ts";

function arg(name) {
  const flag = process.argv.indexOf(name);
  return flag >= 0 ? process.argv[flag + 1] : "";
}

const fixturePath = arg("--fixture");
const modeArg = arg("--mode");
const eventsPath = arg("--events");

let input;
if (fixturePath) {
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
  input = {
    mode: fixture.mode,
    env: fixture.env ?? {},
    webhookEvents: fixture.webhookEvents ?? [],
    testflightPublishableKey: fixture.testflightPublishableKey,
  };
} else if (modeArg === "testflight" || modeArg === "live-cutover") {
  const webhookEvents = eventsPath
    ? readFileSync(eventsPath, "utf8").split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    : [];
  input = {
    mode: modeArg,
    env: process.env,
    webhookEvents,
    testflightPublishableKey: process.env.TESTFLIGHT_STRIPE_PUBLISHABLE_KEY,
  };
} else {
  console.error("usage: node --experimental-strip-types scripts/stripe-preflight.mjs --fixture <file>");
  console.error("   or: node --experimental-strip-types scripts/stripe-preflight.mjs --mode testflight|live-cutover --events <file>");
  process.exit(2);
}

const report = runStripePreflight(input);
for (const check of report.checks) {
  console.log(`${check.ok ? "ok" : "fail"} ${check.name}: ${check.detail}`);
}
if (!report.ok) process.exit(1);
console.log(`stripe preflight ok (${report.mode})`);
