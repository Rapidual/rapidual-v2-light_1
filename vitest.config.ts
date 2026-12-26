import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@rapidual/shared": path.resolve(__dirname, "packages/shared/src"),
      "@rapidual/utils": path.resolve(__dirname, "packages/utils/src"),
      "@rapidual/logistics-engine": path.resolve(__dirname, "packages/logistics-engine/src"),
      "@rapidual/washhq-ops": path.resolve(__dirname, "packages/washhq-ops/src"),
    },
  },
  test: {
    include: [
      "packages/**/*.test.ts",
      "apps/consumer/src/staff/**/*.test.ts",
      "apps/washhq/**/*.test.ts",
      "supabase/functions/_shared/**/*.test.ts",
      "supabase/functions/stripe-retry-laundry/**/*.test.ts",
      "supabase/functions/washhq-station/**/*.test.ts",
    ],
    setupFiles: ["supabase/functions/_shared/vitest-deno-setup.ts"],
  },
});
