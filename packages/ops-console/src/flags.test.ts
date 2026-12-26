import { describe, expect, it } from "vitest";
import { buildFlagControlPlane, planFlagToggle } from "./flags.ts";
import type { RawAppSetting } from "./types.ts";

const settings: RawAppSetting[] = [
  { key: "on_demand", value: { enabled: false, driver_offers: "off" } },
  { key: "marketplace_open", value: false },
  { key: "laundry_care", value: { enabled: false } },
  { key: "driver_payouts", value: { mode: "off" } },
];

describe("feature flag control plane", () => {
  it("shows current state, including read-only Stripe mode", () => {
    const plane = buildFlagControlPlane(settings, "sk_test");
    expect(plane.stripeMode).toBe("test");
    const onDemand = plane.flags.find((flag) => flag.id === "on_demand.enabled");
    expect(onDemand?.current).toBe(false);
    expect(onDemand?.writable).toBe(true);
    const stripe = plane.flags.find((flag) => flag.id === "stripe.mode");
    expect(stripe?.writable).toBe(false);
    expect(stripe?.current).toBe("test");
  });

  it("refuses a high-impact toggle without the confirmation phrase", () => {
    const plan = planFlagToggle(settings, {
      key: "on_demand",
      path: "enabled",
      value: true,
    }, "admin-1", new Date("2026-12-28T18:00:00.000Z"));
    expect(plan.ok).toBe(false);
    if (!plan.ok) {
      expect(plan.status).toBe(409);
      expect(plan.error).toMatch(/TOGGLE ON DEMAND/);
    }
  });

  it("plans a confirmed high-impact toggle and writes an audit record", () => {
    const plan = planFlagToggle(settings, {
      key: "on_demand",
      path: "enabled",
      value: true,
      confirm: "TOGGLE ON DEMAND",
    }, "admin-1", new Date("2026-12-28T18:00:00.000Z"));
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.nextValue).toEqual({ enabled: true, driver_offers: "off" });
      expect(plan.audit.actorId).toBe("admin-1");
      expect(plan.audit.previous).toBe(false);
      expect(plan.audit.next).toBe(true);
      expect(plan.audit.highImpact).toBe(true);
    }
  });

  it("allows a low-impact toggle without a confirmation phrase", () => {
    const plan = planFlagToggle(settings, {
      key: "laundry_care",
      path: "enabled",
      value: true,
    }, "admin-1", new Date());
    expect(plan.ok).toBe(true);
  });

  it("rejects read-only Stripe mode changes", () => {
    const plan = planFlagToggle(settings, {
      key: "stripe",
      path: "mode",
      value: "live",
      confirm: "TOGGLE STRIPE",
    }, "admin-1", new Date());
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.error).toMatch(/read-only/);
  });

  it("rejects an unknown setting", () => {
    const plan = planFlagToggle(settings, {
      key: "not_a_flag",
      path: "enabled",
      value: true,
    }, "admin-1", new Date());
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.status).toBe(400);
  });

  it("rejects an enum value that is not allowed", () => {
    const plan = planFlagToggle(settings, {
      key: "driver_payouts",
      path: "mode",
      value: "production",
      confirm: "TOGGLE DRIVER PAYOUTS",
    }, "admin-1", new Date());
    expect(plan.ok).toBe(false);
  });
});
