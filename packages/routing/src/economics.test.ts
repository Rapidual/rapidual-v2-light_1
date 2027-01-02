import { describe, expect, it } from "vitest";
import { bagSubtotalCents } from "../../utils/src/ladder.ts";
import { METERS_PER_MILE } from "./constants.ts";
import {
  fixtureOrdersFromStops,
  ocPilotUnitEconomics,
  onDemandScenarioPayCents,
  optimalOcShifts,
  prop22FloorCents,
  prop22RatesFor,
  scoreRouteEconomics,
  scoreUnitEconomics,
  stripeCardFeeCents,
} from "./economics.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { optimizeRoute } from "./optimize.ts";
import type { RoutingStop } from "./types.ts";

describe("Prop 22 floor", () => {
  it("matches the published 2026 engaged-time example", () => {
    const rates = prop22RatesFor("2026-12-28");
    expect(rates.minWageCents).toBe(1690);
    expect(rates.mileCents).toBe(37);
    const meters = 100 * METERS_PER_MILE;
    expect(prop22FloorCents(10 * 3600, meters, rates)).toBe(23980);
  });

  it("uses the 2027 wage and mile rate on and after January 1", () => {
    const rates = prop22RatesFor("2027-01-04");
    expect(rates.minWageCents).toBe(1740);
    expect(rates.mileCents).toBe(38);
    const meters = 100 * METERS_PER_MILE;
    const expected = Math.ceil(1.2 * 1740 * 10 + 38 * 100);
    expect(prop22FloorCents(10 * 3600, meters, rates)).toBe(expected);
  });

  it("does not count a negative engaged figure", () => {
    expect(prop22FloorCents(-10, -5, prop22RatesFor("2026-12-28"))).toBe(0);
  });
});

describe("on-demand scenario pay", () => {
  it("matches the approved solo-trip formula", () => {
    const seconds = 37 * 60;
    const meters = 9.5 * METERS_PER_MILE;
    expect(onDemandScenarioPayCents(seconds, meters)).toBe(1925);
  });

  it("keeps the $8 minimum", () => {
    expect(onDemandScenarioPayCents(60, 100)).toBe(800);
  });
});

describe("card fee", () => {
  it("uses published Stripe pricing of 2.9% plus 30 cents", () => {
    expect(stripeCardFeeCents(2199)).toBe(Math.round(2199 * 0.029) + 30);
  });
});

describe("unit economics from route outputs", () => {
  it("scores the OC fixture without inventing wash cost, scheduled pay, or offers", () => {
    const report = ocPilotUnitEconomics({ bagSubtotalCents });
    expect(report.fixture).toBe(true);
    expect(report.offersCreated).toBe(false);
    expect(report.scheduledPaySet).toBe(false);
    expect(report.washCostPerBagCents).toBeNull();
    expect(report.totals.marginCents).toBeNull();
    expect(report.routes.length).toBeGreaterThan(0);
    expect(report.orders.length).toBeGreaterThan(0);
    expect(report.totals.engagedSeconds).toBeGreaterThan(0);
    expect(report.totals.prop22FloorCents).toBeGreaterThan(0);
    for (const route of report.routes) {
      expect(route.engagedBasis).toBe("planned_route");
      expect(route.payBasis).toBe("unset");
      expect(route.prop22Compliant).toBeNull();
      expect(route.recordedPayCents).toBeNull();
      expect(route.topUpCents).toBeNull();
      expect(route.gap).toBe("scheduled route pay is unset");
      expect(route.prop22FloorCents).toBe(prop22FloorCents(route.engagedSeconds, route.engagedMeters, report.rates));
    }
    const laundry = report.orders.find((order) => order.kind === "laundry");
    expect(laundry?.revenueSource).toBe("bag_ladder");
    expect(laundry?.revenueCents).toBe(bagSubtotalCents(2));
    expect(laundry?.washCostCents).toBeNull();
    expect(laundry?.marginCents).toBeNull();
    expect(laundry?.marginBeforeWashCents).not.toBeNull();
    const store = report.orders.find((order) => order.kind === "retail");
    expect(store?.revenueCents).toBeNull();
    expect(store?.marginBeforeWashCents).toBeNull();
    expect(report.shifts.drivers).toBeGreaterThan(0);
    expect(report.shifts.shifts.length).toBe(report.shifts.drivers);
    expect(report.gap).toContain("scheduled route pay is unset");
    expect(report.gap).toContain("wash cost per bag is unset");
  });

  it("leaves a gap instead of zeros when a day has no stops", () => {
    const report = scoreUnitEconomics({
      serviceDate: "2026-12-29",
      stops: [],
    });
    expect(report.totals.engagedSeconds).toBeNull();
    expect(report.totals.prop22FloorCents).toBeNull();
    expect(report.totals.revenueCents).toBeNull();
    expect(report.gap).toBe("no stops with coordinates on this service date");
    expect(report.offersCreated).toBe(false);
  });

  it("computes margin only when revenue and wash cost are both known", () => {
    const here = ZIP_POINTS["92612"]!;
    const stops: RoutingStop[] = [{
      id: "pu",
      kind: "laundry_pickup",
      lat: here.lat,
      lng: here.lng,
      units: 2,
      orderId: "o1",
      windowStartMin: 11 * 60,
      windowEndMin: 14 * 60,
    }];
    const plan = optimizeRoute({
      depot: PILOT_DEPOT,
      stops,
      vehicle: PILOT_VEHICLE,
      serviceDate: "2026-12-29",
    });
    const revenue = bagSubtotalCents(2);
    const scored = scoreRouteEconomics({
      driverId: "drv",
      serviceDate: "2026-12-29",
      plan,
      stops,
      washCostPerBagCents: 200,
      orders: [{
        orderKey: "laundry:o1",
        kind: "laundry",
        revenueCents: revenue,
        revenueSource: "hosted_amount",
        bags: 2,
        recordedPayCents: 5000,
        tipsCents: 300,
      }],
      recordedPayCents: 5000,
    });
    expect(scored.route.payBasis).toBe("recorded_offer");
    expect(scored.route.prop22Compliant).toBe(5000 >= scored.route.prop22FloorCents);
    expect(scored.orders).toHaveLength(1);
    const order = scored.orders[0]!;
    expect(order.tipsCents).toBe(300);
    expect(order.washCostCents).toBe(400);
    expect(order.marginCents).toBe(revenue - stripeCardFeeCents(revenue) - order.prop22FloorCents - 400);
    expect(order.marginBeforeWashCents).toBe(revenue - stripeCardFeeCents(revenue) - order.prop22FloorCents);
  });

  it("uses recorded accept-to-complete time only when every stop has both times", () => {
    const day = ocPilotDay();
    const plan = optimizeRoute({
      depot: PILOT_DEPOT,
      stops: day.stops,
      vehicle: PILOT_VEHICLE,
      serviceDate: day.serviceDate,
    });
    const timed = day.stops.map((stop, index) => ({
      ...stop,
      acceptedAt: "2026-12-28T16:00:00.000Z",
      completedAt: `2026-12-28T${String(17 + Math.floor(index / 20)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}:00.000Z`,
    }));
    const scored = scoreRouteEconomics({
      serviceDate: day.serviceDate,
      plan,
      stops: timed,
    });
    expect(scored.route.engagedBasis).toBe("recorded_accept_to_complete");
    expect(scored.route.engagedSeconds).toBeGreaterThan(0);
    const missing = scoreRouteEconomics({
      serviceDate: day.serviceDate,
      plan,
      stops: day.stops,
    });
    expect(missing.route.engagedBasis).toBe("planned_route");
    expect(missing.route.engagedSeconds).toBe(Number(plan.durationSeconds.toFixed(3)));
  });
});

describe("Orange County shift schedule", () => {
  it("plans the OC fixture on the shift the vehicle was given", () => {
    const day = ocPilotDay();
    const plan = optimalOcShifts({
      serviceDate: day.serviceDate,
      stops: day.stops,
      depot: PILOT_DEPOT,
      vehicle: PILOT_VEHICLE,
    });
    expect(plan.drivers).toBeGreaterThan(0);
    expect(plan.shifts.length).toBe(plan.drivers);
    expect(plan.candidates.length).toBeGreaterThan(0);
    for (const shift of plan.shifts) {
      expect(shift.shiftStartMin).toBe(8 * 60);
      expect(shift.shiftEndMin).toBe(18 * 60);
      expect(shift.recommendedStartMin).toBeGreaterThanOrEqual(8 * 60);
      expect(shift.recommendedEndMin).toBeLessThanOrEqual(18 * 60);
      expect(shift.prop22FloorCents).toBeGreaterThan(0);
    }
    expect(plan.reason).toContain("Prop 22 floor");
  });

  it("plans a Saturday on the default full-day shift", () => {
    const day = ocPilotDay();
    const plan = optimalOcShifts({
      serviceDate: "2027-01-09",
      stops: day.stops,
      depot: PILOT_DEPOT,
    });
    expect(plan.drivers).toBeGreaterThan(0);
    expect(plan.shifts[0]?.shiftStartMin).toBe(0);
    expect(plan.shifts[0]?.shiftEndMin).toBe(24 * 60);
  });

  it("returns no invented hours on a closed date", () => {
    const plan = optimalOcShifts({
      serviceDate: "2026-12-25",
      stops: ocPilotDay().stops,
    });
    expect(plan.drivers).toBeNull();
    expect(plan.hours).toBeNull();
    expect(plan.prop22FloorCents).toBeNull();
    expect(plan.shifts).toEqual([]);
    expect(plan.gap).toBe("closed date");
  });

  it("builds fixture laundry revenue from the bag ladder and leaves store revenue unknown", () => {
    const orders = fixtureOrdersFromStops(ocPilotDay().stops, bagSubtotalCents);
    const laundry = orders.find((order) => order.kind === "laundry");
    const retail = orders.find((order) => order.kind === "retail");
    expect(laundry?.revenueCents).toBe(bagSubtotalCents(2));
    expect(laundry?.revenueSource).toBe("bag_ladder");
    expect(retail?.revenueCents).toBeNull();
  });
});
