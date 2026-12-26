import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@rapidual/washhq-ops": path.resolve(__dirname, "../../packages/washhq-ops/src"),
    },
  },
  server: { port: 5174, host: true },
});
