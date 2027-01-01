import { expoPushMessages, offerSecondsLeft } from "./pushPlan.ts";

const same = (got: unknown, want: unknown) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
};
const now = new Date("2027-01-05T11:00:00Z");

Deno.test("an offer is sent only for the time it has left", () => {
  same(offerSecondsLeft("driver.offer", "2027-01-05T11:00:19.200Z", now), 20);
  same(offerSecondsLeft("driver.offer", "2027-01-05T10:59:59Z", now), 0);
  same(offerSecondsLeft("driver.offer", undefined, now), 0);
  same(offerSecondsLeft("laundry.delivered", "2027-01-05T11:00:19Z", now), null);
});

Deno.test("the phone drops it after that, and other pushes don't change", () => {
  same(expoPushMessages(["t"], "New trip", "Open to answer.", "/manifest", 20), [
    { to: "t", title: "New trip", body: "Open to answer.", sound: "default", data: { url: "/manifest" }, priority: "high", ttl: 20, interruptionLevel: "time-sensitive" },
  ]);
  same(expoPushMessages(["t"], "Delivered", "Your bags are home.", null), [{ to: "t", title: "Delivered", body: "Your bags are home.", sound: "default" }]);
});

Deno.test("buttons, and a driver at the door", () => {
  same(expoPushMessages(["t"], "Delivered", "At your door.", "/orders/1", null, { category: "order_done", actions: { rate: "/rate/1" }, urgent: false, ttl: null }), [
    { to: "t", title: "Delivered", body: "At your door.", sound: "default", data: { url: "/orders/1", actions: { rate: "/rate/1" } }, categoryId: "order_done" },
  ]);
  same(expoPushMessages(["t"], "Your driver is here", "Outside.", "/pickup-now", null, { category: null, actions: {}, urgent: true, ttl: 900 }), [
    { to: "t", title: "Your driver is here", body: "Outside.", sound: "default", data: { url: "/pickup-now" }, ttl: 900, priority: "high", interruptionLevel: "time-sensitive" },
  ]);
});
