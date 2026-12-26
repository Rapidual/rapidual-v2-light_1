import { describe, expect, it } from "vitest";
import { decideOpsAuth } from "./auth.ts";

describe("ops auth gating", () => {
  it("returns 401 when the Authorization header is missing", () => {
    expect(decideOpsAuth({ authorization: null, user: { id: "u1" }, profile: { is_admin: true } })).toEqual({
      ok: false,
      status: 401,
      error: "Sign in required",
    });
  });

  it("returns 401 when the header is not a Bearer token", () => {
    const decision = decideOpsAuth({ authorization: "Basic abc", user: { id: "u1" }, profile: { is_admin: true } });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.status).toBe(401);
  });

  it("returns 401 when the JWT does not resolve to a user", () => {
    expect(decideOpsAuth({ authorization: "Bearer tok", user: null, profile: { is_admin: true } })).toEqual({
      ok: false,
      status: 401,
      error: "Sign in required",
    });
  });

  it("returns 403 for a signed-in customer", () => {
    expect(decideOpsAuth({
      authorization: "Bearer tok",
      user: { id: "u1", appMetadata: {} },
      profile: { is_admin: false },
    })).toEqual({ ok: false, status: 403, error: "Admin or founder only" });
  });

  it("allows an admin profile", () => {
    expect(decideOpsAuth({
      authorization: "Bearer tok",
      user: { id: "admin-1" },
      profile: { is_admin: true },
    })).toEqual({ ok: true, userId: "admin-1", role: "admin" });
  });

  it("allows a founder claim even without is_admin", () => {
    expect(decideOpsAuth({
      authorization: "Bearer tok",
      user: { id: "founder-1", appMetadata: { role: "founder" } },
      profile: { is_admin: false },
    })).toEqual({ ok: true, userId: "founder-1", role: "founder" });
  });

  it("fails closed when the profile row is missing", () => {
    const decision = decideOpsAuth({
      authorization: "Bearer tok",
      user: { id: "u1" },
      profile: null,
    });
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.status).toBe(403);
  });
});
