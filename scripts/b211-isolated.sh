#!/usr/bin/env bash
# B-211 launch harness. Each case gets its own Jest process: a hanging
# getSession leaves React's act scope open and the next case in the same
# process never mounts.
set -uo pipefail
cd "$(dirname "$0")/.."
export B211_ISOLATED=1
fail=0
for app in consumer driver; do
  for id in '\(i\)' '\(i-b\)' '\(ii\)' '\(ii-b\)' '\(iii\)' '\(iv-a\)' '\(iv-b\)' '\(iv-c\)' '\(v\)'; do
    json="/tmp/b211-${app}.json"
    pnpm --filter "@rapidual/${app}" exec jest __tests__/b211-launch.test.tsx \
      -t "^.* ${id} " --ci --watchman=false --forceExit \
      --json --outputFile="${json}" >/tmp/b211-jest.txt 2>&1 || true
    if ! node -e '
      const fs = require("fs");
      const app = process.argv[1];
      const jsonPath = process.argv[2];
      if (!fs.existsSync(jsonPath)) {
        console.log(app, "FAIL   no jest result");
        process.exit(1);
      }
      const report = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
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
  done
done
exit "$fail"
