import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("comms engine copy guards", () => {
  it("does not hardcode the support phone or email", () => {
    const root = new URL("../../..", import.meta.url).pathname;
    let files = "";
    try {
      files = execFileSync(
        "git",
        ["grep", "--untracked", "-lE", "321[-. ]?1421|[a-z]+@rapidual\\.com", "--", "packages/notifications", "supabase/functions/comms-dispatcher", "supabase/functions/comms-webhook", "supabase/migrations/0115_notifications_comms_engine.sql"],
        { cwd: root },
      ).toString().trim().split("\n").filter((file) => file && !/test\.ts$/.test(file)).join("\n");
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status !== 1) throw error;
    }
    expect(files).toBe("");
  });
});
