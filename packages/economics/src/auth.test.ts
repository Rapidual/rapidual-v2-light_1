import { describe, expect, it } from "vitest";
import { authorizeEconomicsAdmin, flagEnabled } from "./auth.ts";
import { allocateFloorCents, prop22FloorCents } from "./prop22.ts";

const lookup = (authorization: string) => {
  if (authorization === "Bearer admin") return Promise.resolve({ id: "admin-1" });
  if (authorization === "Bearer rider") return Promise.resolve({ id: "cust-1" });
  return Promise.resolve(null);
};

const isAdmin = (userId: string) => Promise.resolve(userId === "admin-1");

describe("economics export auth", () => {
  it("fails closed with 401 when the session is missing or invalid", async () => {
    await expect(authorizeEconomicsAdmin(null, lookup, isAdmin)).resolves.toEqual({
      ok: false, status: 401, error: "sign in required",
    });
    await expect(authorizeEconomicsAdmin("Bearer forged", lookup, isAdmin)).resolves.toEqual({
      ok: false, status: 401, error: "sign in required",
    });
  });

  it("fails closed with 403 when the signed-in user is not an admin", async () => {
    await expect(authorizeEconomicsAdmin("Bearer rider", lookup, isAdmin)).resolves.toEqual({
      ok: false, status: 403, error: "admin only",
    });
  });

  it("lets an admin through", async () => {
    await expect(authorizeEconomicsAdmin("Bearer admin", lookup, isAdmin)).resolves.toEqual({
      ok: true, userId: "admin-1",
    });
  });

  it("treats a missing feature flag as off", () => {
    expect(flagEnabled(null)).toBe(false);
    expect(flagEnabled({ enabled: false })).toBe(false);
    expect(flagEnabled({ enabled: true })).toBe(true);
  });
});

describe("Prop 22 floor", () => {
  it("returns null when engaged time or meters were not recorded", () => {
    expect(prop22FloorCents(null, 1000, "2026-12-28")).toBeNull();
    expect(prop22FloorCents(3600, null, "2026-12-28")).toBeNull();
  });

  it("computes the published 2026 floor from recorded engaged time and miles", () => {
    const floor = prop22FloorCents(10 * 3600, 1609.344 * 10, "2026-12-28");
    expect(floor).toBe(Math.ceil((120 * 1690 * 10 * 3600) / (100 * 3600) + 37 * 10));
  });

  it("does not allocate a floor without a measured route share", () => {
    expect(allocateFloorCents(1000, 100, null)).toBeNull();
    expect(allocateFloorCents(1000, 250, 1000)).toBe(250);
  });
});
