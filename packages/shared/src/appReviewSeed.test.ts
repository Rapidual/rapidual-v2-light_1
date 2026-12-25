import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { isPilotZip } from "./index.ts";
import { assertLocal, REVIEW_ADDRESS } from "../../../scripts/seed-app-review.mjs";

const script = new URL("../../../scripts/seed-app-review.mjs", import.meta.url).pathname;

describe("the App Review seed", () => {
  it.each(["https://example.supabase.co", "http://127.0.0.1.example.com:54321", "http://127.0.0.1@example.com", "https://localhost:54321"])("refuses %s", (url) => {
    expect(() => assertLocal(url)).toThrow(/Refusing/);
    const run = spawnSync(process.execPath, [script], { env: { ...process.env, SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: "x", REVIEW_PASSWORD: "long-enough-to-pass" } });
    expect(run.status).toBe(1);
  });

  it("runs on this computer", () => {
    expect(assertLocal("http://127.0.0.1:54321/")).toBe("http://127.0.0.1:54321");
  });

  it("puts the customer inside a pilot ZIP", () => {
    expect(isPilotZip(REVIEW_ADDRESS.zip)).toBe(true);
  });
});
