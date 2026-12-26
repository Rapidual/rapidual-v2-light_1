#!/usr/bin/env node
/**
 * Read-only app, Stripe, copy, and secret invariants for TestFlight.
 * Never prints secret values. Never calls Stripe or hosted Supabase.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, "..");

export const PILOT_ZIPS = [
  "92602", "92603", "92604", "92606", "92612", "92614", "92617", "92618", "92620",
  "92625", "92626", "92627", "92646", "92647", "92648", "92649",
  "92657", "92660", "92661", "92662", "92663",
];

export const SUPPORT_PHONE = "(714) 321-1421";
export const LEGAL_ENTITY = "Rapidual, Inc.";
export const REQUIRED_FLOWS = [
  "consumer-cold-start.yaml",
  "consumer-zip-eligibility.yaml",
  "consumer-laundry-checkout.yaml",
  "consumer-marketplace.yaml",
  "consumer-stripe-sheet.yaml",
  "consumer-problem-report.yaml",
  "consumer-beta-feedback.yaml",
  "driver-login.yaml",
  "driver-offer-accept.yaml",
  "driver-bag-scan.yaml",
  "driver-washhq-handoff.yaml",
  "driver-proof-of-delivery.yaml",
  "driver-shift-summary.yaml",
];

const SECRET_VALUE = /\b(sk_live_|sk_test_|rk_live_|rk_test_|whsec_)[A-Za-z0-9]{8,}/;
const LIVE_PUBLISHABLE = /\bpk_live_[A-Za-z0-9]{8,}/;
const PLACEHOLDER = /YOUR_|pk_test_local|example|placeholder/i;
const LOGO_FILE = /walmart|target|ulta|costco|depot|lowes|bestbuy|kohl|bedbath/i;
const SKIP_DIRS = new Set(["node_modules", ".git", "ios", "android", "dist", ".expo", "coverage"]);

export function parseArgs(argv) {
  const out = { json: false, root: "", help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") out.json = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--root") out.root = argv[++i] ?? "";
    else throw new Error(`unknown argument: ${arg}`);
  }
  return out;
}

function read(root, rel) {
  const path = join(root, rel);
  if (!existsSync(path)) return null;
  return readFileSync(path, "utf8");
}

function walk(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, acc);
    else acc.push(path);
  }
  return acc;
}

function check(status, id, detail) {
  return { status, id, detail };
}

export function scanSecrets(root, files) {
  const hits = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\0")) continue;
    const rel = relative(root, file);
    if (SECRET_VALUE.test(text) && !PLACEHOLDER.test(text.match(SECRET_VALUE)?.[0] ?? "")) {
      hits.push(rel);
    }
    if (LIVE_PUBLISHABLE.test(text)) hits.push(`${rel} (pk_live_)`);
  }
  return hits;
}

export function runInvariantChecks(root = DEFAULT_ROOT) {
  const checks = [];

  const consumerJson = read(root, "apps/consumer/app.json");
  const consumerConfig = read(root, "apps/consumer/app.config.ts");
  const driverJson = read(root, "apps/driver/app.json");
  const eas = read(root, "apps/consumer/eas.json");
  const store = read(root, "apps/consumer/store.config.js");
  const support = read(root, "packages/shared/src/support.ts");
  const serviceArea = read(root, "packages/shared/src/serviceArea.ts");
  const modes = read(root, "apps/consumer/src/lib/modes.ts");

  if (consumerJson) {
    checks.push(check("pass", "config.consumer.app_json", "apps/consumer/app.json is present"));
    if (!consumerJson.includes("com.rapidual.consumer")) {
      checks.push(check("fail", "config.consumer.bundle", "apps/consumer/app.json is missing bundle id com.rapidual.consumer"));
    }
  } else if (consumerConfig) {
    checks.push(check("warn", "config.consumer.app_json", "apps/consumer/app.json is absent; Expo reads apps/consumer/app.config.ts"));
  } else {
    checks.push(check("fail", "config.consumer.app_json", "neither apps/consumer/app.json nor apps/consumer/app.config.ts is present"));
  }

  if (consumerConfig) {
    const needed = [
      ["com.rapidual.consumer", "bundle id"],
      ["NSCameraUsageDescription", "camera usage"],
      ["UIBackgroundModes", "background modes"],
      ["pk_test_", "Stripe test-mode guard"],
    ];
    for (const [needle, label] of needed) {
      if (!consumerConfig.includes(needle)) {
        checks.push(check("fail", "config.consumer.app_config", `app.config.ts is missing ${label}`));
      }
    }
    if (consumerConfig.includes("com.rapidual.consumer") && consumerConfig.includes("pk_test_")) {
      checks.push(check("pass", "config.consumer.app_config", "app.config.ts has bundle id and Stripe test-mode guard"));
    }
  }

  if (driverJson) {
    checks.push(check("pass", "config.driver.app_json", "apps/driver/app.json is present"));
  } else if (modes && modes.includes('mode: "driver"') && modes.includes("Drive")) {
    checks.push(check("warn", "config.driver.app_json", "apps/driver/app.json is absent; Drive is a mode in the consumer app"));
    checks.push(check("pass", "config.driver.mode", "consumer app exposes Drive mode"));
  } else {
    checks.push(check("fail", "config.driver.app_json", "no driver app.json and no Drive mode in the consumer app"));
  }

  if (!eas) {
    checks.push(check("fail", "config.eas", "apps/consumer/eas.json is missing"));
  } else {
    let parsed;
    try {
      parsed = JSON.parse(eas);
    } catch {
      checks.push(check("fail", "config.eas", "apps/consumer/eas.json is not valid JSON"));
    }
    if (parsed) {
      const profiles = parsed.build ?? {};
      for (const name of ["development", "preview", "production", "testflight"]) {
        if (!profiles[name]) checks.push(check("fail", "config.eas.profile", `EAS profile ${name} is missing`));
      }
      const tf = profiles.testflight ?? {};
      const prod = profiles.production ?? {};
      if (tf.environment && tf.environment === "production") {
        checks.push(check("fail", "stripe.testflight_env", "testflight EAS profile uses the production environment"));
      } else if (profiles.testflight) {
        checks.push(check("pass", "stripe.testflight_env", `testflight environment is ${tf.environment ?? tf.extends ?? "set"}`));
      }
      if (prod.distribution && prod.distribution !== "store") {
        checks.push(check("warn", "config.eas.production", `production distribution is ${prod.distribution}`));
      } else if (prod.distribution === "store") {
        checks.push(check("pass", "config.eas.production", "production distribution is store"));
      }
    }
  }

  if (consumerConfig && /profile !== "production" && !env\.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY\?\.startsWith\("pk_test_"\)/.test(consumerConfig)) {
    checks.push(check("pass", "stripe.test_guard", "non-production EAS builds require a pk_test_ publishable key"));
  } else if (consumerConfig) {
    checks.push(check("fail", "stripe.test_guard", "app.config.ts does not guard TestFlight against a live Stripe publishable key"));
  }

  if (!store) {
    checks.push(check("fail", "copy.store", "apps/consumer/store.config.js is missing"));
  } else {
    if (store.includes("24/7")) checks.push(check("fail", "copy.247", "store listing contains 24/7"));
    else checks.push(check("pass", "copy.247", "store listing has no 24/7"));
    if (store.includes(LEGAL_ENTITY)) checks.push(check("pass", "copy.legal", `store listing names ${LEGAL_ENTITY}`));
    else checks.push(check("fail", "copy.legal", `store listing is missing ${LEGAL_ENTITY}`));
    if (store.includes("SUPPORT_PHONE") || store.includes(SUPPORT_PHONE)) {
      checks.push(check("pass", "copy.phone.store", "store listing reads the support phone"));
    } else {
      checks.push(check("fail", "copy.phone.store", "store listing does not include the support phone"));
    }
  }

  if (!support) {
    checks.push(check("fail", "copy.phone", "packages/shared/src/support.ts is missing"));
  } else if (support.includes(`SUPPORT_PHONE = "${SUPPORT_PHONE}"`)) {
    checks.push(check("pass", "copy.phone", `support phone is ${SUPPORT_PHONE}`));
  } else {
    checks.push(check("fail", "copy.phone", `support phone is not ${SUPPORT_PHONE}`));
  }

  const copyRoots = [
    join(root, "apps/consumer/store.config.js"),
    join(root, "apps/consumer/app.config.ts"),
    join(root, "apps/consumer/app.json"),
  ];
  for (const file of copyRoots) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    if (text.includes("24/7")) checks.push(check("fail", "copy.247.file", `${relative(root, file)} contains 24/7`));
  }

  if (!serviceArea) {
    checks.push(check("fail", "zips.pilot", "packages/shared/src/serviceArea.ts is missing"));
  } else {
    const missing = PILOT_ZIPS.filter((zip) => !serviceArea.includes(`"${zip}"`));
    if (missing.length) checks.push(check("fail", "zips.pilot", `service area is missing ZIPs ${missing.join(", ")}`));
    else checks.push(check("pass", "zips.pilot", "all 21 pilot ZIPs are listed"));
    if (PILOT_ZIPS.length !== 21) checks.push(check("fail", "zips.count", "pilot ZIP list is not 21"));
  }

  const assetDir = join(root, "apps/consumer/assets");
  if (existsSync(assetDir)) {
    const logos = readdirSync(assetDir, { recursive: true }).map(String).filter((name) => LOGO_FILE.test(name));
    if (logos.length) checks.push(check("fail", "marketplace.logos", `unauthorized retailer logo files: ${logos.join(", ")}`));
    else checks.push(check("pass", "marketplace.logos", "no retailer logo files in consumer assets"));
  }

  const maestroDir = join(root, ".maestro");
  if (!existsSync(maestroDir)) {
    checks.push(check("fail", "maestro.dir", ".maestro/ is missing"));
  } else {
    const missing = REQUIRED_FLOWS.filter((name) => !existsSync(join(maestroDir, name)));
    if (missing.length) checks.push(check("fail", "maestro.flows", `missing flows: ${missing.join(", ")}`));
    else checks.push(check("pass", "maestro.flows", `${REQUIRED_FLOWS.length} TestFlight flows are present`));
  }

  const scanFiles = [
    ...walk(join(root, "apps/consumer")).filter((f) => /\.(ts|tsx|js|json)$/.test(f)),
    ...walk(join(root, "scripts")).filter((f) => /\.(mjs|js|sh)$/.test(f) && !/\.test\.(mjs|js)$/.test(f)),
    ...walk(join(root, ".maestro")),
  ];
  const secretHits = scanSecrets(root, scanFiles);
  if (secretHits.length) checks.push(check("fail", "secrets.hardcoded", `possible secret values in ${secretHits.join(", ")}`));
  else checks.push(check("pass", "secrets.hardcoded", "no hardcoded Stripe secret or live publishable keys in scanned files"));

  const envExample = read(root, ".env.example");
  if (envExample && /sk_live_|sk_test_[A-Za-z0-9]{8,}/.test(envExample)) {
    checks.push(check("fail", "secrets.env_example", ".env.example contains a Stripe secret-looking value"));
  } else if (envExample) {
    checks.push(check("pass", "secrets.env_example", ".env.example has names only"));
  }

  const fail = checks.filter((c) => c.status === "fail").length;
  const warn = checks.filter((c) => c.status === "warn").length;
  return { ok: fail === 0, fail, warn, checks };
}

export function formatHuman(result) {
  const lines = result.checks.map((c) => `${c.status.padEnd(4)} ${c.id}: ${c.detail}`);
  lines.push("");
  lines.push(result.ok ? `invariants ok (${result.warn} warn)` : `invariants failed (${result.fail} fail, ${result.warn} warn)`);
  return lines.join("\n");
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  if (args.help) {
    console.log("usage: node scripts/preflight-invariants.mjs [--json] [--root DIR]");
    process.exit(0);
  }
  const root = args.root ? resolve(args.root) : DEFAULT_ROOT;
  const result = runInvariantChecks(root);
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else console.log(formatHuman(result));
  process.exit(result.ok ? 0 : 1);
}
