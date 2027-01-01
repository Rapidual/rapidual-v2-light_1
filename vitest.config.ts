import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@rapidual/shared": path.resolve(__dirname, "packages/shared/src"),
      "@rapidual/utils": path.resolve(__dirname, "packages/utils/src"),
      "@rapidual/tracking-link": path.resolve(__dirname, "packages/tracking-link/src"),
      "@rapidual/logistics-engine": path.resolve(__dirname, "packages/logistics-engine/src"),
      "@rapidual/subscriptions": path.resolve(__dirname, "packages/subscriptions/src"),
      "@rapidual/growth": path.resolve(__dirname, "packages/growth/src"),
      "@rapidual/economics": path.resolve(__dirname, "packages/economics/src"),
      "@rapidual/washhq-ops": path.resolve(__dirname, "packages/washhq-ops/src"),
      "@rapidual/notifications": path.resolve(__dirname, "packages/notifications/src"),
      "@rapidual/settlements": path.resolve(__dirname, "packages/settlements/src"),
      "@": path.resolve(__dirname, "apps/web/src"),
    },
  },
  oxc: {
    jsx: {
      runtime: "automatic",
    },
  },
  test: {
    include: [
      "packages/**/*.test.ts",
      "scripts/pilot-preflight.test.mjs",
      "scripts/pilot-smoke.test.mjs",
      "scripts/pilot-day.test.mjs",
      "scripts/app-store/*.test.mjs",
      "scripts/check-ios-app.test.mjs",
      "qa/benchmark/*.test.ts",
      "apps/consumer/src/staff/**/*.test.ts",
      "apps/washhq/**/*.test.ts",
      "apps/web/**/*.test.ts",
      "apps/web/**/*.test.tsx",
      "supabase/functions/_shared/**/*.test.ts",
      "supabase/functions/public-tracking/**/*.test.ts",
      "supabase/functions/stripe-retry-laundry/**/*.test.ts",
      "supabase/functions/retailer-ops/**/*.test.ts",
      "supabase/functions/growth-referrals/**/*.test.ts",
      "supabase/functions/claims-triage/**/*.test.ts",
      "supabase/functions/driver-prop22-calc/**/*.test.ts",
      "supabase/functions/driver-checkr-webhook/**/*.test.ts",
      "supabase/functions/founder-ops-console/**/*.test.ts",
      "supabase/functions/washhq-station/**/*.test.ts",
      "apps/ops/**/*.test.ts",
      "supabase/functions/comms-dispatcher/**/*.test.ts",
      "supabase/functions/comms-webhook/**/*.test.ts",
    ],
    setupFiles: ["supabase/functions/_shared/vitest-deno-setup.ts"],
  },
});
