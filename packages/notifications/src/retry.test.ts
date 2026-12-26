import { describe, expect, it } from "vitest";
import { backoffMs, classifyFailure, deactivatesApnsToken, MAX_ATTEMPTS, shouldDeadLetter } from "./retry.ts";
import { readApnsFailure } from "./adapters/apns.ts";

describe("retry backoff and dead-letter classification", () => {
  it("doubles the wait after each failed attempt, then caps", () => {
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(2)).toBe(120_000);
    expect(backoffMs(3)).toBe(240_000);
    expect(backoffMs(4)).toBe(480_000);
    expect(backoffMs(5)).toBe(960_000);
    expect(backoffMs(8)).toBe(16 * 60_000);
  });

  it("treats invalid tokens, unsubscribes, and bounces as permanent", () => {
    expect(classifyFailure("Unregistered")).toBe("permanent");
    expect(classifyFailure("BadDeviceToken")).toBe("permanent");
    expect(classifyFailure("unsubscribed")).toBe("permanent");
    expect(classifyFailure("21610")).toBe("permanent");
    expect(classifyFailure("bounced")).toBe("permanent");
    expect(classifyFailure("email.bounced")).toBe("permanent");
    expect(classifyFailure("timeout", 503)).toBe("transient");
    expect(classifyFailure("http_429", 429)).toBe("transient");
  });

  it("dead-letters a permanent failure immediately and a transient one after the last try", () => {
    expect(shouldDeadLetter(1, "permanent")).toBe(true);
    expect(shouldDeadLetter(MAX_ATTEMPTS - 1, "transient")).toBe(false);
    expect(shouldDeadLetter(MAX_ATTEMPTS, "transient")).toBe(true);
  });

  it("deactivates an APNs token on Unregistered and BadDeviceToken", () => {
    expect(deactivatesApnsToken("Unregistered")).toBe(true);
    expect(deactivatesApnsToken("BadDeviceToken")).toBe(true);
    expect(deactivatesApnsToken("TooManyRequests")).toBe(false);
    const gone = readApnsFailure(410, JSON.stringify({ reason: "Unregistered" }));
    expect(gone.ok).toBe(false);
    if (!gone.ok) {
      expect(gone.deactivateToken).toBe(true);
      expect(gone.failureClass).toBe("permanent");
    }
  });
});
