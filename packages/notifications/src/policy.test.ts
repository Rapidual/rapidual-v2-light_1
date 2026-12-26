import { describe, expect, it } from "vitest";
import { decideDispatch } from "./policy.ts";
import { idempotencyKey } from "./idempotency.ts";
import { DEFAULT_PREFERENCES } from "./types.ts";
import { pacificCivil } from "@rapidual/shared";

function atPacificHour(hour: number): Date {
  const wanted = { year: 2026, month: 12, day: 26, hour, minute: 0, second: 0 };
  let utc = Date.UTC(wanted.year, wanted.month - 1, wanted.day, wanted.hour, wanted.minute, wanted.second);
  for (let i = 0; i < 4; i += 1) {
    const seen = pacificCivil(new Date(utc));
    const seenUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
    const target = Date.UTC(wanted.year, wanted.month - 1, wanted.day, wanted.hour, wanted.minute, wanted.second);
    utc -= seenUtc - target;
  }
  return new Date(utc);
}

const ORDER = "11111111-1111-4111-8111-111111111111";

describe("dispatch policy", () => {
  it("deduplicates a milestone that already sent on that channel", () => {
    const key = idempotencyKey(ORDER, "bags_picked_up", "push");
    const decision = decideDispatch({
      now: atPacificHour(10),
      milestone: "bags_picked_up",
      channel: "push",
      prefs: DEFAULT_PREFERENCES,
      existing: { status: "sent", idempotencyKey: key },
      orderId: ORDER,
    });
    expect(decision.action).toBe("dedupe");
  });

  it("skips a channel the customer turned off", () => {
    const decision = decideDispatch({
      now: atPacificHour(10),
      milestone: "out_for_delivery",
      channel: "sms",
      prefs: { ...DEFAULT_PREFERENCES, smsEnabled: false },
      orderId: ORDER,
    });
    expect(decision).toEqual({ action: "skip", reason: "preference_off" });
  });

  it("defers the 48-hour check-in during quiet hours", () => {
    const decision = decideDispatch({
      now: atPacificHour(21),
      milestone: "post_delivery_48h_check",
      channel: "email",
      prefs: DEFAULT_PREFERENCES,
      orderId: ORDER,
    });
    expect(decision.action).toBe("defer");
    expect(decision.reason).toBe("quiet_hours");
  });

  it("sends an in-flight alert overnight when the customer opted in", () => {
    const decision = decideDispatch({
      now: atPacificHour(22),
      milestone: "driver_arriving_soon",
      channel: "push",
      prefs: { ...DEFAULT_PREFERENCES, inFlightAlerts: true },
      orderId: ORDER,
    });
    expect(decision.action).toBe("send");
  });
});
