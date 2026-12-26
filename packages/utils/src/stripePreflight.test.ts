import { describe, expect, it } from "vitest";
import { REQUIRED_WEBHOOK_EVENTS, runStripePreflight } from "./stripePreflight.ts";

const testEnv = {
  STRIPE_SECRET_KEY: "sk_test_fixture",
  STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_fixture",
};

describe("stripe preflight", () => {
  it("passes a TestFlight fixture and never echoes a key", () => {
    const report = runStripePreflight({
      mode: "testflight",
      env: testEnv,
      webhookEvents: [...REQUIRED_WEBHOOK_EVENTS],
    });
    expect(report.ok).toBe(true);
    const text = JSON.stringify(report);
    expect(text).not.toContain("sk_test_fixture");
    expect(text).not.toContain("pk_test_fixture");
    expect(text).not.toContain("whsec_fixture");
  });

  it("refuses a live key while TestFlight is the mode", () => {
    const report = runStripePreflight({
      mode: "testflight",
      env: { ...testEnv, STRIPE_SECRET_KEY: "sk_live_fixture", EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_fixture" },
      webhookEvents: [...REQUIRED_WEBHOOK_EVENTS],
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.name === "testflight-stays-test")?.ok).toBe(false);
  });

  it("refuses mixed test and live keys", () => {
    const report = runStripePreflight({
      mode: "testflight",
      env: { ...testEnv, EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_fixture" },
      webhookEvents: [...REQUIRED_WEBHOOK_EVENTS],
    });
    expect(report.checks.find((check) => check.name === "test-live-isolation")?.ok).toBe(false);
  });

  it("names a missing webhook event and a missing setting", () => {
    const report = runStripePreflight({
      mode: "testflight",
      env: { ...testEnv, STRIPE_WEBHOOK_SECRET: "" },
      webhookEvents: REQUIRED_WEBHOOK_EVENTS.filter((event) => event !== "charge.refunded"),
    });
    expect(report.ok).toBe(false);
    expect(report.checks.find((check) => check.name === "webhook-events")?.detail).toContain("charge.refunded");
    expect(report.checks.find((check) => check.name === "env:STRIPE_WEBHOOK_SECRET")?.ok).toBe(false);
  });

  it("keeps TestFlight on a test key during a live cutover", () => {
    const live = runStripePreflight({
      mode: "live-cutover",
      env: {
        STRIPE_SECRET_KEY: "sk_live_fixture",
        STRIPE_WEBHOOK_SECRET: "whsec_fixture",
        EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_fixture",
        STRIPE_ACCOUNT_ID: "acct_fixture",
      },
      webhookEvents: [...REQUIRED_WEBHOOK_EVENTS],
      testflightPublishableKey: "pk_test_fixture",
    });
    expect(live.ok).toBe(true);
    const leaked = runStripePreflight({
      mode: "live-cutover",
      env: {
        STRIPE_SECRET_KEY: "sk_live_fixture",
        STRIPE_WEBHOOK_SECRET: "whsec_fixture",
        EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_fixture",
        STRIPE_ACCOUNT_ID: "acct_fixture",
      },
      webhookEvents: [...REQUIRED_WEBHOOK_EVENTS],
      testflightPublishableKey: "pk_live_fixture",
    });
    expect(leaked.ok).toBe(false);
  });
});
