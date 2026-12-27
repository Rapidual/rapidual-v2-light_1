#!/usr/bin/env bash
# One-command pre-TestFlight release verifier. Read-only. Never talks to hosted
# Supabase or live Stripe. Never prints secret values.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
JSON=0
STRICT=0
SKIP_FUNCTIONS=0

usage() {
  cat <<'EOF'
usage: bash scripts/preflight-release.sh [--json] [--strict] [--skip-functions]

  --json             print one JSON report
  --strict           treat warnings as failures
  --skip-functions   skip deno check of Edge Function entrypoints

Exit codes: 0 pass (warnings allowed unless --strict), 1 fail, 2 usage.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --json) JSON=1 ;;
    --strict) STRICT=1 ;;
    --skip-functions) SKIP_FUNCTIONS=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown argument: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

cd "$ROOT"

MIG_JSON="$(mktemp)"
INV_JSON="$(mktemp)"
FN_JSON="$(mktemp)"
trap 'rm -f "$MIG_JSON" "$INV_JSON" "$FN_JSON"' EXIT

set +e
node "$ROOT/scripts/verify-migrations.mjs" --json >"$MIG_JSON"
MIG_STATUS=$?
node "$ROOT/scripts/preflight-invariants.mjs" --json >"$INV_JSON"
INV_STATUS=$?
if [[ "$SKIP_FUNCTIONS" -eq 1 ]]; then
  printf '%s\n' '{"ok":true,"fail":0,"warn":0,"checks":[{"status":"warn","id":"functions.skipped","detail":"function compile check skipped"}],"entries":[]}' >"$FN_JSON"
  FN_STATUS=0
else
  node "$ROOT/scripts/preflight-functions.mjs" --json >"$FN_JSON"
  FN_STATUS=$?
fi
set -e

node --input-type=module - "$JSON" "$STRICT" "$MIG_JSON" "$INV_JSON" "$FN_JSON" "$MIG_STATUS" "$INV_STATUS" "$FN_STATUS" <<'NODE'
import { readFileSync } from "node:fs";

const [jsonFlag, strictFlag, migPath, invPath, fnPath, migStatus, invStatus, fnStatus] = process.argv.slice(2);
const json = jsonFlag === "1";
const strict = strictFlag === "1";
const migrations = JSON.parse(readFileSync(migPath, "utf8"));
const invariants = JSON.parse(readFileSync(invPath, "utf8"));
const functions = JSON.parse(readFileSync(fnPath, "utf8"));

const checks = [
  ...migrations.checks.map((c) => ({ ...c, group: "migrations" })),
  ...invariants.checks.map((c) => ({ ...c, group: "invariants" })),
  ...functions.checks.map((c) => ({ ...c, group: "functions" })),
];
const fail = checks.filter((c) => c.status === "fail").length;
const warn = checks.filter((c) => c.status === "warn").length;
const childFail = [migStatus, invStatus, fnStatus].some((s) => Number(s) !== 0);
const ok = fail === 0 && !childFail && (!strict || warn === 0);
const exitCode = ok ? 0 : 1;
const report = {
  ok,
  exitCode,
  fail,
  warn,
  pendingMigrations: migrations.pending ?? [],
  latestMigration: migrations.latest ?? null,
  functionEntries: functions.entries ?? [],
  checks,
};

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const check of checks) {
    console.log(`${check.status.padEnd(4)} [${check.group}] ${check.id}: ${check.detail}`);
  }
  console.log("");
  console.log("Pending migrations above 0070:");
  if (!report.pendingMigrations.length) console.log("  (none)");
  for (const name of report.pendingMigrations) console.log(`  ${name}`);
  console.log("");
  if (ok) console.log(`preflight ok (${fail} fail, ${warn} warn)`);
  else console.log(`preflight failed (${fail} fail, ${warn} warn)`);
}
process.exit(exitCode);
NODE
