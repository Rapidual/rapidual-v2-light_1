import { describe, expect, it } from "vitest";
import { authorizeReoptimize } from "./routingAuth.ts";

const lookup = (authorization: string) => {
  if (authorization === "Bearer admin") return Promise.resolve({ id: "admin-1" });
  if (authorization === "Bearer driver") return Promise.resolve({ id: "drv-1" });
  if (authorization === "Bearer other") return Promise.resolve({ id: "drv-2" });
  if (authorization === "Bearer rider") return Promise.resolve({ id: "cust-1" });
  return Promise.resolve(null);
};

const profile = (userId: string) => {
  if (userId === "admin-1") return Promise.resolve({ isAdmin: true, isDriver: false });
  if (userId === "drv-1" || userId === "drv-2") return Promise.resolve({ isAdmin: false, isDriver: true });
  if (userId === "cust-1") return Promise.resolve({ isAdmin: false, isDriver: false });
  return Promise.resolve(null);
};

describe("authorizeReoptimize", () => {
  it("lets an admin keep the current path for any driver id", async () => {
    await expect(authorizeReoptimize("Bearer admin", "drv-9", lookup, profile)).resolves.toEqual({
      ok: true,
      role: "admin",
      userId: "admin-1",
    });
  });

  it("lets a signed-in driver reoptimize only their own day", async () => {
    await expect(authorizeReoptimize("Bearer driver", "drv-1", lookup, profile)).resolves.toEqual({
      ok: true,
      role: "driver",
      userId: "drv-1",
    });
    await expect(authorizeReoptimize("Bearer driver", "drv-2", lookup, profile)).resolves.toEqual({ ok: false });
  });

  it("refuses a stranger, a customer, and a missing session", async () => {
    await expect(authorizeReoptimize("Bearer rider", "cust-1", lookup, profile)).resolves.toEqual({ ok: false });
    await expect(authorizeReoptimize("Bearer forged", "drv-1", lookup, profile)).resolves.toEqual({ ok: false });
    await expect(authorizeReoptimize(null, "drv-1", lookup, profile)).resolves.toEqual({ ok: false });
    await expect(authorizeReoptimize("Bearer other", undefined, lookup, profile)).resolves.toEqual({ ok: false });
  });
});
