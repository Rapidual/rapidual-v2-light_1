import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@rapidual/shared": path.resolve(__dirname, "packages/shared/src"),
      "@rapidual/utils": path.resolve(__dirname, "packages/utils/src"),
      "@rapidual/logistics-engine": path.resolve(__dirname, "packages/logistics-engine/src"),
      "@rapidual/growth": path.resolve(__dirname, "packages/growth/src"),
    },
  },
  test: {
    include: [
      "packages/**/*.test.ts",
      "apps/consumer/src/staff/**/*.test.ts",
      "supabase/functions/_shared/**/*.test.ts",
      "supabase/functions/stripe-retry-laundry/**/*.test.ts",
      "supabase/functions/growth-referrals/**/*.test.ts",
      "supabase/functions/claims-triage/**/*.test.ts",
    ],
    setupFiles: ["supabase/functions/_shared/vitest-deno-setup.ts"],
  },
});
