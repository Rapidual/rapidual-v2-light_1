import { describe, expect, it } from "vitest";
import {
  countDeliveredTickets,
  credentialsMissing,
  deliveryPlan,
  expoPushMessages,
  pushDataUrl,
  readExpoTickets,
  secretsMatch,
  settleQuietHours,
  tokensToPrune,
} from "./pushPlan";

describe("settleQuietHours", () => {
  it("writes the inbox row immediately and defers only the device push", async () => {
    const night = new Date("2026-07-02T05:00:00.000Z"); // 10:00 PM Pacific
    const inbox: string[] = [];
    const held: string[] = [];
    const settled = await settleQuietHours({
      event: "laundry.delivered",
      now: night,
      inboxRecorded: false,
      writeInbox: async () => {
        inbox.push("Delivered");
      },
      holdPush: async (notBefore) => {
        held.push(notBefore);
      },
    });
    expect(inbox).toEqual(["Delivered"]);
    expect(held).toEqual(["2026-07-02T14:00:00.000Z"]);
    expect(settled).toEqual({
      deferred: true,
      inbox: true,
      notBefore: "2026-07-02T14:00:00.000Z",
    });

    const again: string[] = [];
    await settleQuietHours({
      event: "laundry.delivered",
      now: night,
      inboxRecorded: true,
      writeInbox: async () => {
        again.push("Delivered");
      },
      holdPush: async () => undefined,
    });
    expect(again).toEqual([]);
  });

  it("does not hold charge-failed", async () => {
    const night = new Date("2026-07-02T05:00:00.000Z");
    const inbox: string[] = [];
    const held: string[] = [];
    const settled = await settleQuietHours({
      event: "charge.failed",
      now: night,
      inboxRecorded: false,
      writeInbox: async () => {
        inbox.push("Charge failed");
      },
      holdPush: async (notBefore) => {
        held.push(notBefore);
      },
    });
    expect(settled).toEqual({ deferred: false });
    expect(inbox).toEqual([]);
    expect(held).toEqual([]);
  });
});

describe("secretsMatch", () => {
  it("accepts only an equal-length match", () => {
    expect(secretsMatch("same-secret", "same-secret")).toBe(true);
    expect(secretsMatch("same-secret", "same-secreT")).toBe(false);
    expect(secretsMatch("short", "same-secret")).toBe(false);
    expect(secretsMatch(null, "same-secret")).toBe(false);
    expect(secretsMatch("same-secret", "")).toBe(false);
    expect(secretsMatch("same-secret", null)).toBe(false);
  });
});

describe("deliveryPlan", () => {
  it("does not insert an inbox row or send when the user has no tokens", () => {
    expect(deliveryPlan({ alreadyAttempted: false, tokenCount: 0, inboxRecorded: false })).toEqual({
      action: "no_devices",
    });
  });

  it("sends once and inserts the inbox only when a device is registered", () => {
    expect(deliveryPlan({ alreadyAttempted: false, tokenCount: 2, inboxRecorded: false })).toEqual({
      action: "send",
      insertInbox: true,
    });
    expect(deliveryPlan({ alreadyAttempted: false, tokenCount: 1, inboxRecorded: true })).toEqual({
      action: "send",
      insertInbox: false,
    });
  });

  it("treats a retry of an attempt as a dedupe even if tokens are gone", () => {
    expect(deliveryPlan({ alreadyAttempted: true, tokenCount: 2, inboxRecorded: true })).toEqual({
      action: "deduped",
    });
    expect(deliveryPlan({ alreadyAttempted: true, tokenCount: 0, inboxRecorded: false })).toEqual({
      action: "deduped",
    });
  });
});

describe("Expo ticket parsing", () => {
  const payload = {
    data: [
      { status: "ok", id: "ticket-1" },
      {
        status: "error",
        message: "not registered",
        details: { error: "DeviceNotRegistered" },
      },
      { status: "error", message: "bad", details: { error: "MessageTooBig" } },
    ],
  };

  it("prunes only DeviceNotRegistered tokens, aligned with the request order", () => {
    const tickets = readExpoTickets(payload);
    expect(tokensToPrune(["a", "b", "c", "d"], tickets)).toEqual(["b"]);
    expect(countDeliveredTickets(tickets)).toBe(1);
  });

  it("accepts a single ticket object and ignores a body without data", () => {
    expect(readExpoTickets({ data: { status: "ok", id: "one" } })).toEqual([
      { status: "ok", detailsError: null },
    ]);
    expect(readExpoTickets({ errors: [{ message: "no" }] })).toEqual([]);
    expect(readExpoTickets(null)).toEqual([]);
    expect(tokensToPrune(["a"], [])).toEqual([]);
  });

  it("treats a missing APNs key as a no-op and still attaches data.url", () => {
    const tickets = readExpoTickets({
      data: [{ status: "error", message: "no key", details: { error: "InvalidCredentials" } }],
    });
    expect(credentialsMissing(tickets)).toBe(true);
    expect(tokensToPrune(["a"], tickets)).toEqual([]);
    expect(credentialsMissing(readExpoTickets(payload))).toBe(false);

    expect(pushDataUrl("/orders/abc")).toBe("/orders/abc");
    expect(pushDataUrl(" https://evil.example ")).toBeNull();
    expect(pushDataUrl("//evil.example")).toBeNull();
    expect(pushDataUrl("/orders/../admin")).toBeNull();

    expect(expoPushMessages(["ExponentPushToken[a]"], "Delivered", "Your laundry was dropped off.", "/orders/order-1")).toEqual([
      {
        to: "ExponentPushToken[a]",
        title: "Delivered",
        body: "Your laundry was dropped off.",
        sound: "default",
        data: { url: "/orders/order-1" },
      },
    ]);
  });
});
