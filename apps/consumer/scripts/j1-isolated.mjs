import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const jestBin = require.resolve("jest/bin/jest");

// Each name is unique in cart-checkout-attempt.j1.test.tsx. React 19 does not
// commit a later render in the same process after an un-awaited act().
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const names = [
  "sends a UUID v4",
  "SAME tick",
  "retry after a failed attempt reuses",
  "network failure (no response)",
  "cart edited between attempts",
  "the next attempt uses a NEW id",
  "after a SUCCESSFUL payment",
  "survives unmount/remount",
  "no simulated success",
  "already-paid replay",
];

let passed = 0;
for (const name of names) {
  const result = spawnSync(
    process.execPath,
    [jestBin, "--ci", "--colors=false", "--no-watchman", "__tests__/cart-checkout-attempt.j1.test.tsx", "-t", escapeRegex(name)],
    { cwd: root, encoding: "utf8" },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  const ran = /Tests:\s+.*\d+ passed/.test(output);
  if (result.status !== 0 || !ran) {
    console.error(`J1 failed: ${name}`);
    process.exit(result.status === 0 ? 1 : (result.status ?? 1));
  }
  passed += 1;
}

console.log(`J1 ${passed}/${names.length}`);
