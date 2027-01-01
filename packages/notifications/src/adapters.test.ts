import { describe, expect, it } from "vitest";
import { buildApnsPayload, createApnsAdapter } from "./adapters/apns.ts";
import { createTwilioAdapter } from "./adapters/twilio.ts";
import { buildResendBody, createResendAdapter } from "./adapters/resend.ts";
import { renderMilestone } from "./templates.ts";
import { adaptersFromEnv } from "./engine.ts";

const facts = { orderId: "11111111-1111-4111-8111-111111111111", driverName: "Alex", podUrl: "https://rapidual.test/pod" };

describe("provider adapters", () => {
  it("builds an APNs alert payload with the order thread", () => {
    const message = renderMilestone("driver_arriving_soon", "push", facts);
    const payload = buildApnsPayload({
      target: { token: "abc", bundleId: "com.rapidual.consumer" },
      message,
      milestone: "driver_arriving_soon",
      orderId: facts.orderId,
      idempotencyKey: "k",
      ttlSeconds: 600,
      url: facts.podUrl,
    });
    expect(payload.aps.alert.title).toBe(message.title);
    expect(payload.aps["thread-id"]).toBe(facts.orderId);
    expect(payload.aps["interruption-level"]).toBe("time-sensitive");
    expect(payload.url).toBe(facts.podUrl);
  });

  it("stays in dry-run when keys are missing", async () => {
    const push = createApnsAdapter({ credentials: null });
    const sms = createTwilioAdapter({ credentials: null });
    const email = createResendAdapter({ credentials: null });
    const message = renderMilestone("bags_picked_up", "push", facts);
    expect((await push.send({
      target: { token: "t", bundleId: "com.rapidual.consumer" },
      message, milestone: "bags_picked_up", orderId: facts.orderId, idempotencyKey: "k", ttlSeconds: null,
    })).dryRun).toBe(true);
    expect((await sms.send({ target: { to: "+17145550100" }, message, idempotencyKey: "k" })).dryRun).toBe(true);
    expect((await email.send({ target: { to: "casey@example.test" }, message, idempotencyKey: "k" })).dryRun).toBe(true);
  });

  it("renders branded Resend HTML and text", () => {
    const message = renderMilestone("delivered_with_pod", "email", facts);
    const body = buildResendBody({ target: { to: "casey@example.test" }, message, idempotencyKey: "k" }, "Rapidual <hello@example.test>");
    expect(String(body.html)).toContain("Rapidual");
    expect(String(body.text)).toContain("door");
  });

  it("uses dry-run adapters when COMMS_DRY_RUN is set", async () => {
    const adapters = adaptersFromEnv({ COMMS_DRY_RUN: "1" });
    const message = renderMilestone("pickup_en_route", "sms", facts);
    const result = await adapters.sms.send({ target: { to: "+17145550100" }, message, idempotencyKey: "abc" });
    expect(result.ok && result.dryRun).toBe(true);
  });
});
