// Port of the PR #36 re-gate checks that do not need Stripe or a database.
// The pgTAP half is supabase/tests/0018_sweep_followups.sql.
import { spawnSync } from "node:child_process";

const result = spawnSync(
  "pnpm",
  [
    "exec",
    "vitest",
    "run",
    "packages/utils/src/abandonedCart.test.ts",
    "packages/utils/src/webhookMismatch.test.ts",
  ],
  { stdio: "inherit" },
);

process.exit(result.status ?? 1);
