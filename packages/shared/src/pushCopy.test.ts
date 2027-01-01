import { describe, expect, it } from "vitest";
import {
  PUSH_BODY_MAX,
  PUSH_EVENTS,
  PUSH_TITLE_MAX,
  isQuietHours,
  nextPushAt,
  pushTextLength,
  renderPush,
  withinPushLimits,
  type PushEvent,
  isMuted,
  pushExtras,
  type PushFacts,
} from "./pushCopy.ts";

const SAMPLES: PushFacts[] = [
  {},
  { bagCount: 1 },
  { bagCount: 3 },
  { bagCount: 40 },
  { bagCount: 0 },
  { driverName: "Maya Chen", arrivalWindow: "4–6 PM" },
  { driverName: "Your driver", arrivalWindow: "4–6 PM" },
  { arrivalWindow: "4–6 PM" },
  { driverName: "Maya Chen" },
  { arrivalWindow: "🚚 soon" },
  { kind: "laundry_pickup", customerName: "Alex Member", serviceDate: "2026-07-01" },
  { kind: "retail_store_pickup", customerName: "Customer", serviceDate: "2026-07-02" },
  { kind: "laundry_return", customerName: "A".repeat(120), serviceDate: "2026-07-01" },
  { customerName: "Alex Member" },
];

describe("push copy", () => {
  it("keeps every rendered title and body inside the designer limits, with no emoji", () => {
    for (const event of Object.keys(PUSH_EVENTS) as PushEvent[]) {
      for (const facts of SAMPLES) {
        const message = renderPush(event, facts);
        expect(message, event).not.toBeNull();
        if (!message) continue;
        expect(pushTextLength(message.title)).toBeLessThanOrEqual(PUSH_TITLE_MAX);
        expect(pushTextLength(message.body)).toBeLessThanOrEqual(PUSH_BODY_MAX);
        expect(withinPushLimits(message)).toBe(true);
      }
    }
  });

  it("uses the laundry stage copy and drops a missing count, name, or window", () => {
    expect(renderPush("laundry.picked_up", { bagCount: 3 })).toMatchObject({
      title: "Bags picked up",
      body: "3 bags are headed to WashHQ.",
    });
    expect(renderPush("laundry.picked_up", { bagCount: 1 })?.body).toBe("1 bag is headed to WashHQ.");
    expect(renderPush("laundry.picked_up", {})?.body).toBe("Bags are headed to WashHQ.");
    expect(renderPush("laundry.picked_up", { bagCount: 0 })?.body).toBe("Bags are headed to WashHQ.");

    expect(renderPush("laundry.at_washhq")).toMatchObject({
      title: "Your bags are at WashHQ",
      body: "We'll count them and send your receipt.",
    });

    expect(renderPush("laundry.out_for_return", { driverName: "Maya Chen", arrivalWindow: "4–6 PM" })?.body).toBe(
      "Maya arrives 4–6 PM.",
    );
    expect(renderPush("laundry.out_for_return", { driverName: "Your driver", arrivalWindow: "4–6 PM" })?.body).toBe(
      "Arrives 4–6 PM.",
    );
    expect(renderPush("laundry.out_for_return", { driverName: "Maya Chen" })?.body).toBe(
      "Your bags are on the way back.",
    );
    expect(renderPush("laundry.out_for_return", { arrivalWindow: "👍" })?.body).toBe("Your bags are on the way back.");

    expect(renderPush("laundry.delivered", { bagCount: 2 })).toMatchObject({
      title: "Delivered",
      body: "Your 2 bags are at your front door.",
    });
    expect(renderPush("laundry.delivered", {})?.body).toBe("Your bags are at your front door.");
  });

  it("keeps the retail sentences and builds the driver assignment from real stop fields", () => {
    expect(renderPush("retail.out_for_delivery")?.body).toBe("Your order is on the way.");
    expect(renderPush("retail.delivered")?.body).toBe("Your order was dropped off.");
    const assigned = renderPush("driver.stop_assigned", {
      kind: "laundry_pickup",
      customerName: "Alex Member",
      serviceDate: "2026-07-01",
    });
    expect(assigned?.body).toBe("Laundry pickup on Jul 1.");
    expect(assigned?.body).not.toContain("Alex");
    expect(assigned?.body).not.toContain("Member");
    expect(
      renderPush("driver.stop_assigned", {
        kind: "retail_store_pickup",
        customerName: "Customer",
        serviceDate: "2026-07-02",
      })?.body,
    ).toBe("Retail store pickup on Jul 2.");
    expect(renderPush("driver.stop_assigned", { kind: "laundry_return" })?.body).toBe("Laundry return.");
    expect(renderPush("not.an.event")).toBeNull();
  });
});

describe("what's happening this minute", () => {
  const order = "/orders/d3111111-1111-4111-8111-111111111111";
  it("says who and when, and only what's known", () => {
    expect(renderPush("laundry.driver_on_way", { driverName: "Maya Chen", arrivalWindow: "around 4:20 PM" })?.body).toBe("Maya arrives around 4:20 PM. Have your bags ready.");
    expect(renderPush("laundry.driver_on_way", {})?.body).toBe("Have your bags ready.");
    expect(renderPush("job.accepted", { driverName: "Maya Chen", vehicle: "Blue Honda Fit" })?.body).toBe("Maya is coming in a Blue Honda Fit.");
    expect(renderPush("job.arrived", { driverName: "Your driver" })?.body).toBe("They're outside for your bags.");
    expect(renderPush("shop.on_way", { driverName: "A".repeat(100) })?.body).toBe("Open to follow it.");
  });
  it("doesn't wait for morning, or show up an hour late", () => {
    const night = new Date("2026-07-02T05:00:00.000Z");
    expect(nextPushAt(night, "job.arrived")).toEqual(night);
    expect(pushExtras("job.arrived", "/pickup-now")).toEqual({ category: null, actions: {}, urgent: true, ttl: 900 });
    expect(pushExtras("laundry.picked_up", order)).toEqual({ category: null, actions: {}, urgent: false, ttl: null });
  });
  it("offers to rate or report once it's home", () => {
    expect(pushExtras("laundry.delivered", order)).toMatchObject({ category: "order_done", actions: { rate: order.replace("orders", "rate"), report: order.replace("orders", "report") } });
    expect(pushExtras("laundry.delivered", "/notifications").category).toBeNull();
  });
  it("can't mute a driver at the door, or a search that needs an answer", () => {
    for (const event of ["job.arrived", "job.no_driver", "job.expired"]) expect(isMuted(event, [event])).toBe(false);
    expect(isMuted("job.on_way", ["job.on_way"])).toBe(true);
  });
});

describe("quiet hours", () => {
  it("holds status pushes from 9:00 PM until 7:00 AM Pacific, including across DST", () => {
    const evening = new Date("2026-07-02T03:59:00.000Z"); // 8:59 PM PDT
    const ninePm = new Date("2026-07-02T04:00:00.000Z"); // 9:00 PM PDT
    const beforeSeven = new Date("2026-07-02T13:59:00.000Z"); // 6:59 AM PDT
    const sevenAm = new Date("2026-07-02T14:00:00.000Z"); // 7:00 AM PDT
    const afternoon = new Date("2026-07-01T22:00:00.000Z"); // 3:00 PM PDT

    expect(isQuietHours(evening)).toBe(false);
    expect(nextPushAt(evening, "laundry.picked_up").toISOString()).toBe(evening.toISOString());
    expect(isQuietHours(ninePm)).toBe(true);
    expect(nextPushAt(ninePm, "laundry.out_for_return").toISOString()).toBe("2026-07-02T14:00:00.000Z");
    expect(isQuietHours(beforeSeven)).toBe(true);
    expect(nextPushAt(beforeSeven, "driver.stop_assigned").toISOString()).toBe("2026-07-02T14:00:00.000Z");
    expect(isQuietHours(sevenAm)).toBe(false);
    expect(nextPushAt(sevenAm, "laundry.delivered").toISOString()).toBe(sevenAm.toISOString());
    expect(isQuietHours(afternoon)).toBe(false);
    const tenPm = new Date("2026-07-02T05:00:00.000Z"); // 10:00 PM PDT
    expect(nextPushAt(tenPm, "laundry.delivered").toISOString()).toBe("2026-07-02T14:00:00.000Z");

    const ninePmPst = new Date("2026-01-16T05:00:00.000Z"); // 9:00 PM PST
    expect(isQuietHours(ninePmPst)).toBe(true);
    expect(nextPushAt(ninePmPst, "retail.delivered").toISOString()).toBe("2026-01-16T15:00:00.000Z");
  });

  it("lets charge-failed send during quiet hours", () => {
    const night = new Date("2026-07-02T06:30:00.000Z"); // 11:30 PM PDT
    expect(isQuietHours(night)).toBe(true);
    expect(nextPushAt(night, "charge.failed").toISOString()).toBe(night.toISOString());
  });
});

describe("a driver offer", () => {
  it("leads with the pay, and names no person or place", () => {
    const push = renderPush("driver.offer", { payCents: 1234, tripMinutes: 21.4, customerName: "Alex Member" });
    expect(push).toEqual({ title: "New trip: $12.34", body: "About 21 min. Open to answer.", icon: "flash" });
    expect(withinPushLimits(push!)).toBe(true);
  });

  it("makes nothing up when a number is missing", () => {
    expect(renderPush("driver.offer", {})).toEqual({ title: "New trip", body: "Open to answer.", icon: "flash" });
  });

  it("goes out at 3 AM, when other pushes wait", () => {
    const night = new Date("2027-01-05T11:00:00Z");
    expect(nextPushAt(night, "driver.offer")).toEqual(night);
    expect(nextPushAt(night, "driver.stop_assigned").getTime()).toBeGreaterThan(night.getTime());
  });
});
