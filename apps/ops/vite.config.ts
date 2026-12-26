import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@rapidual/ops-console": path.resolve(__dirname, "../../packages/ops-console/src"),
      "@rapidual/shared": path.resolve(__dirname, "../../packages/shared/src"),
    },
  },
  server: {
    port: 5174,
    host: true,
  },
});
