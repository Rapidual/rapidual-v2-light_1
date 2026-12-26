#!/usr/bin/env node
/**
 * Compile-check every supabase/functions entrypoint.
 * Uses `deno check` when Deno is on PATH. Never deploys. Never prints secrets.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = resolve(HERE, "..");

export function listFunctionEntries(root = DEFAULT_ROOT) {
  const dir = join(root, "supabase", "functions");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "_shared")
    .map((entry) => join(dir, entry.name, "index.ts"))
    .filter((path) => existsSync(path))
    .sort();
}

export function findDeno() {
  const probe = spawnSync("deno", ["--version"], { encoding: "utf8" });
  if (probe.status === 0) return "deno";
  return null;
}

export function checkFunctions({ root = DEFAULT_ROOT, deno = findDeno() } = {}) {
  const entries = listFunctionEntries(root);
  const checks = [];
  if (!entries.length) {
    checks.push({ status: "fail", id: "functions.entries", detail: "no supabase/functions/*/index.ts files" });
    return { ok: false, fail: 1, warn: 0, checks, entries: [] };
  }
  checks.push({ status: "pass", id: "functions.entries", detail: `${entries.length} function entrypoints` });

  if (!deno) {
    checks.push({
      status: "warn",
      id: "functions.deno",
      detail: "Deno is not on PATH; skipped deno check. Install Deno to compile-check functions.",
    });
    return { ok: true, fail: 0, warn: 1, checks, entries: entries.map((p) => p.slice(root.length + 1)) };
  }

  const config = join(root, "supabase", "functions", "deno.json");
  const failures = [];
  for (const entry of entries) {
    const args = ["check", "--no-lock"];
    if (existsSync(config)) args.push("--config", config);
    args.push(entry);
    const run = spawnSync(deno, args, {
      encoding: "utf8",
      env: { ...process.env, DENO_NO_PACKAGE_JSON: "1" },
    });
    if (run.status !== 0) {
      const err = (run.stderr || run.stdout || "deno check failed").trim().split("\n").slice(-4).join(" | ");
      failures.push(`${entry.slice(root.length + 1)}: ${err}`);
    }
  }
  if (failures.length) {
    for (const detail of failures) checks.push({ status: "fail", id: "functions.check", detail });
  } else {
    checks.push({ status: "pass", id: "functions.check", detail: `deno check passed for ${entries.length} entrypoints` });
  }
  const fail = checks.filter((c) => c.status === "fail").length;
  const warn = checks.filter((c) => c.status === "warn").length;
  return { ok: fail === 0, fail, warn, checks, entries: entries.map((p) => p.slice(root.length + 1)) };
}

export function formatHuman(result) {
  const lines = result.checks.map((c) => `${c.status.padEnd(4)} ${c.id}: ${c.detail}`);
  lines.push("");
  lines.push(result.ok ? `functions ok (${result.warn} warn)` : `functions failed (${result.fail} fail)`);
  return lines.join("\n");
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const json = process.argv.includes("--json");
  const rootFlag = process.argv.indexOf("--root");
  const root = rootFlag >= 0 ? resolve(process.argv[rootFlag + 1]) : DEFAULT_ROOT;
  const result = checkFunctions({ root });
  if (json) console.log(JSON.stringify(result, null, 2));
  else console.log(formatHuman(result));
  process.exit(result.ok ? 0 : 1);
}
