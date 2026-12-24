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
