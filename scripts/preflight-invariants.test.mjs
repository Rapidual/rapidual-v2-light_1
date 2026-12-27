import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PILOT_ZIPS, REQUIRED_FLOWS, runInvariantChecks, scanSecrets } from "./preflight-invariants.mjs";
import { listFunctionEntries } from "./preflight-functions.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const temps = [];

after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function write(root, rel, body) {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

function miniRoot(overrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "preflight-"));
  temps.push(root);
  write(root, "apps/consumer/app.config.ts", `
    bundleIdentifier: "com.rapidual.consumer",
    NSCameraUsageDescription: "camera",
    UIBackgroundModes: ["location"],
    if (profile !== "production" && !env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY?.startsWith("pk_test_")) {}
  `);
  write(root, "apps/consumer/eas.json", JSON.stringify({
    build: {
      development: {},
      preview: {},
      production: { distribution: "store" },
      testflight: { extends: "production", environment: "preview" },
    },
  }));
  write(root, "apps/consumer/store.config.js", `copyright: "2026 Rapidual, Inc.", phone from SUPPORT_PHONE`);
  write(root, "packages/shared/src/support.ts", `export const SUPPORT_PHONE = "(714) 321-1421";\n`);
  write(root, "packages/shared/src/serviceArea.ts", PILOT_ZIPS.map((z) => `"${z}"`).join(","));
  write(root, "apps/consumer/src/lib/modes.ts", `mode: "driver", title: "Drive"`);
  write(root, "apps/consumer/assets/icon.png", "png");
  write(root, ".env.example", "EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_YOUR_KEY\n");
  for (const flow of REQUIRED_FLOWS) write(root, `.maestro/${flow}`, "appId: com.rapidual.consumer\n---\n- launchApp\n");
  for (const [rel, body] of Object.entries(overrides)) write(root, rel, body);
  return root;
}

describe("runInvariantChecks", () => {
  it("passes a complete fixture", () => {
    const result = runInvariantChecks(miniRoot());
    assert.equal(result.ok, true, JSON.stringify(result.checks.filter((c) => c.status === "fail"), null, 2));
    assert.ok(result.checks.some((c) => c.id === "zips.pilot" && c.status === "pass"));
    assert.ok(result.checks.some((c) => c.id === "copy.legal" && c.status === "pass"));
    assert.ok(result.checks.some((c) => c.id === "stripe.test_guard" && c.status === "pass"));
  });

  it("fails 24/7 store copy, a missing ZIP, and a live Stripe key", () => {
    const root = miniRoot({
      "apps/consumer/store.config.js": `Rapidual, Inc. open 24/7 SUPPORT_PHONE`,
      "packages/shared/src/serviceArea.ts": `"92602"`,
      "apps/consumer/src/lib/keys.ts": `export const k = "pk_live_thisisnotrealbutlong";`,
    });
    const result = runInvariantChecks(root);
    assert.equal(result.ok, false);
    assert.ok(result.checks.some((c) => c.id === "copy.247" && c.status === "fail"));
    assert.ok(result.checks.some((c) => c.id === "zips.pilot" && c.status === "fail"));
    assert.ok(result.checks.some((c) => c.id === "secrets.hardcoded" && c.status === "fail"));
  });

  it("fails when a TestFlight Maestro flow is missing", () => {
    const root = miniRoot();
    rmSync(join(root, ".maestro/driver-login.yaml"));
    const result = runInvariantChecks(root);
    assert.equal(result.ok, false);
    assert.ok(result.checks.some((c) => c.id === "maestro.flows" && c.detail.includes("driver-login.yaml")));
  });

  it("passes with Drive mode, and fails if a separate driver app comes back", () => {
    const root = miniRoot();
    const one = runInvariantChecks(root);
    assert.ok(one.checks.some((c) => c.id === "config.consumer.app_json" && c.status === "warn"));
    assert.ok(one.checks.some((c) => c.id === "config.driver.mode" && c.status === "pass"));
    write(root, "apps/driver/package.json", "{}");
    const back = runInvariantChecks(root);
    assert.equal(back.ok, false);
    assert.ok(back.checks.some((c) => c.id === "config.driver.one_app" && c.status === "fail"));
  });
});

describe("scanSecrets", () => {
  it("reports the file name and never needs the value", () => {
    const root = miniRoot({
      "apps/consumer/src/leak.ts": "const k = 'sk_test_abcdefghijk';\n",
    });
    const hits = scanSecrets(root, [join(root, "apps/consumer/src/leak.ts")]);
    assert.deepEqual(hits, ["apps/consumer/src/leak.ts"]);
  });
});

describe("real checkout", () => {
  it("passes invariants on this repository", () => {
    const result = runInvariantChecks(ROOT);
    const fails = result.checks.filter((c) => c.status === "fail");
    assert.deepEqual(fails, []);
  });

  it("lists every Edge Function entrypoint", () => {
    const entries = listFunctionEntries(ROOT);
    assert.ok(entries.length > 10);
    assert.ok(entries.every((path) => path.endsWith("index.ts")));
  });
});

describe("preflight-release.sh", () => {
  it("prints JSON with pending migrations and a clear exit code", () => {
    const run = spawnSync("bash", [join(HERE, "preflight-release.sh"), "--json", "--skip-functions"], {
      encoding: "utf8",
      cwd: ROOT,
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const body = JSON.parse(run.stdout);
    assert.equal(body.ok, true);
    assert.equal(body.exitCode, 0);
    assert.ok(Array.isArray(body.pendingMigrations));
    assert.ok(body.pendingMigrations[0].startsWith("0071_"));
    assert.ok(body.checks.length > 5);
  });

  it("human output uses pass/warn/fail words", () => {
    const run = spawnSync("bash", [join(HERE, "preflight-release.sh"), "--skip-functions"], {
      encoding: "utf8",
      cwd: ROOT,
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.match(run.stdout, /^(pass|warn|fail) /m);
    assert.match(run.stdout, /Pending migrations above 0070/);
  });
});
