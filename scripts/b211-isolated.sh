#!/usr/bin/env bash
# Each case gets its own Jest process. A getSession that never settles leaves
# React's act scope open, and the next case in the same process never mounts.
set -uo pipefail
cd "$(dirname "$0")/.."
export B211_ISOLATED=1
fail=0

run_case() {
  local app="$1"
  local file="$2"
  local pattern="$3"
  local json="/tmp/b211-${app}.json"
  rm -f "$json"
  if ! pnpm --filter "@rapidual/${app}" exec jest "__tests__/${file}" \
    -t "$pattern" --ci --watchman=false --forceExit \
    --json --outputFile="${json}" >/tmp/b211-jest.txt 2>&1; then
    if [[ ! -f "$json" ]]; then
      echo "${app} FAIL   jest did not write a result (${file} ${pattern})"
      fail=1
      return
    fi
  fi
  if [[ ! -f "$json" ]]; then
    echo "${app} FAIL   no jest result (${file} ${pattern})"
    fail=1
    return
  fi
  if ! node -e '
    const fs = require("fs");
    const app = process.argv[1];
    const report = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    const tests = (report.testResults || [])
      .flatMap((result) => result.assertionResults || [])
      .filter((test) => test.status !== "pending");
    if (tests.length !== 1) {
      console.log(app, "FAIL   expected 1 case, got", tests.length);
      process.exit(1);
    }
    const test = tests[0];
    console.log(app, test.status.toUpperCase().padEnd(7), test.title.slice(0, 100));
    if (test.status !== "passed") process.exit(1);
  ' "$app" "$json"; then
    fail=1
  fi
}

for app in consumer driver; do
  for id in '\(i\)' '\(i-b\)' '\(ii\)' '\(ii-b\)' '\(iii\)' '\(iv-a\)' '\(iv-b\)' '\(iv-c\)' '\(v\)'; do
    run_case "$app" "b211-launch.test.tsx" "^.* ${id} "
  done
  for id in "RC-1 " "RC-2 " "RC-3 " "RC-4 " "RC-5 " "RC-6 "; do
    run_case "$app" "b211-real-client.test.tsx" "$id"
  done
done
for id in '\(d1\)' '\(d2\)'; do
  run_case driver "b211-demo.test.tsx" "^.* ${id} "
done
exit "$fail"
