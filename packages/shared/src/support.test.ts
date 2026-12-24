import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { SUPPORT_PHONE, SUPPORT_TEL_URL } from "./support";

describe("support phone", () => {
  it("dials the number it shows", () => {
    expect(SUPPORT_PHONE).toBe("(714) 321-1421");
    expect(SUPPORT_TEL_URL).toBe("tel:+17143211421");
  });

  it("is written in one place", () => {
    const root = new URL("../../..", import.meta.url).pathname;
    const files = execFileSync("git", ["grep", "-lE", "321[-. ]?1421", "--", "apps", "packages", "supabase"], { cwd: root })
      .toString().trim().split("\n").filter((file) => !/test\.tsx?$/.test(file));
    expect(files).toEqual(["packages/shared/src/support.ts"]);
  });
});
