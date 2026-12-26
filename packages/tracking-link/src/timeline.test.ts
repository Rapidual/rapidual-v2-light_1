import { describe, expect, it } from "vitest";
import {
  laundryTimeline,
  retailProgressFromRetail,
  retailProgressFromShop,
  retailTimeline,
  washHqBadge,
} from "./timeline.ts";

describe("timeline mapping", () => {
  it("maps laundry stages onto the public WashHQ stepper", () => {
    const washing = laundryTimeline("washing");
    expect(washing.map((step) => step.id)).toEqual([
      "pickup_scheduled",
      "driver_en_route",
      "bags_picked_up",
      "washhq_intake",
      "washing_folding",
      "out_for_delivery",
      "delivered",
    ]);
    expect(washing.find((step) => step.id === "washing_folding")?.state).toBe("now");
    expect(washing.find((step) => step.id === "washhq_intake")?.state).toBe("done");
    expect(laundryTimeline("quality_check").find((step) => step.id === "washing_folding")?.state).toBe("now");
    expect(laundryTimeline("delivered").every((step) => step.state === "done" || step.id === "delivered")).toBe(true);
    expect(laundryTimeline("delivered").at(-1)?.state).toBe("now");
  });

  it("maps shop and retail deliveries onto one retail stepper", () => {
    expect(retailProgressFromShop("confirmed", "waiting")).toBe("preparing");
    expect(retailProgressFromShop("confirmed", "on_the_way")).toBe("out_for_delivery");
    expect(retailProgressFromShop("confirmed", "delivered")).toBe("delivered");
    expect(retailProgressFromRetail("paid")).toBe("preparing");
    expect(retailProgressFromRetail("out_for_delivery")).toBe("out_for_delivery");
    const live = retailTimeline("out_for_delivery");
    expect(live.find((step) => step.id === "out_for_delivery")?.state).toBe("now");
    expect(live.find((step) => step.id === "preparing")?.state).toBe("done");
  });

  it("builds a WashHQ bag badge from real custody", () => {
    expect(washHqBadge("washing", 2)).toBe("2 bags · Washing");
    expect(washHqBadge("ready", 1)).toBe("1 bag · Washed and folded");
    expect(washHqBadge(null, null)).toBeNull();
  });
});
