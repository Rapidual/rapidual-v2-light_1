import { describe, expect, it } from "vitest";
import { contributionForOrders } from "./contribution.ts";
import { scoreCohorts } from "./cohorts.ts";
import { buildSnapshot, containsPii, dailyCsv, ordersCsv, toJson, zipCsv } from "./export.ts";
import { rollupDay } from "./rollups.ts";
import { scoreCombinedRoutes } from "./routes.ts";
import type { CostAssumptions, LaundryOrderFacts } from "./types.ts";

const READY: CostAssumptions = {
  effectiveOn: "2026-12-28",
  washCostPerBagCents: 180,
  stripeFeeBps: 290,
  stripeFeeFixedCents: 30,
  cacCents: null,
};

const ORDER: LaundryOrderFacts = {
  kind: "laundry",
  orderId: "11111111-1111-4111-8111-111111111111",
  customerId: "22222222-2222-4222-8222-222222222222",
  zip: "92660",
  createdAt: "2026-12-28T18:00:00Z",
  serviceDate: "2026-12-28",
  bagCount: 3,
  counted: true,
  amountCents: 1800,
  paid: true,
  promoCode: null,
  tripFeeCents: 0,
  nightFeeCents: 0,
  amountRefundedCents: 0,
  driverPayoutCents: 800,
  prop22FloorCents: 800,
  rewashOf: null,
  claimPayoutCents: 0,
  customerName: "Alex Rivera",
  phone: "9495550100",
  email: "alex.rivera@example.test",
  addressLine: "12 Harbor Ave",
};

describe("PII-free CSV and JSON export", () => {
  const lines = contributionForOrders([ORDER], READY);
  const routes = scoreCombinedRoutes([], {
    washhqConfirmed: false,
    washhqLat: 33.6846,
    washhqLng: -117.851,
    telemetryPresent: false,
    matrixSource: null,
    depotPlaceholder: true,
    milesSaved: null,
    co2Kg: null,
  });
  const daily = [rollupDay({
    serviceDate: "2026-12-28",
    orders: [ORDER],
    assumptions: READY,
    routeDays: [],
    sustainability: {
      washhqConfirmed: false,
      washhqLat: 33.6846,
      washhqLng: -117.851,
      telemetryPresent: false,
      matrixSource: null,
      depotPlaceholder: true,
      milesSaved: null,
      co2Kg: null,
    },
  }).rollup];
  const cohorts = scoreCohorts({ asOf: "2026-12-30", orders: [ORDER], lines, assumptions: READY });

  it("strips names, phones, emails, addresses, and customer ids from investor CSV", () => {
    const csv = ordersCsv(lines, [ORDER], "investor");
    expect(csv.startsWith("order_key,kind,service_date,zip,")).toBe(true);
    expect(csv).not.toContain("Alex Rivera");
    expect(csv).not.toContain("9495550100");
    expect(csv).not.toContain("alex.rivera@example.test");
    expect(csv).not.toContain("12 Harbor Ave");
    expect(csv).not.toContain(ORDER.customerId);
    expect(csv).not.toContain(ORDER.orderId);
    expect(containsPii(csv)).toBe(false);
  });

  it("keeps order and customer ids for accounting, still without contact PII", () => {
    const csv = ordersCsv(lines, [ORDER], "accounting");
    expect(csv).toContain(ORDER.orderId);
    expect(csv).toContain(ORDER.customerId!);
    expect(csv).not.toContain("Alex Rivera");
    expect(csv).not.toContain("alex.rivera@example.test");
    expect(csv).not.toContain("12 Harbor Ave");
  });

  it("writes deterministic JSON with coming_soon CO2 and 21 ZIP rows", () => {
    const snapshot = buildSnapshot({
      generatedFor: "2026-12-30",
      from: "2026-12-28",
      to: "2026-12-28",
      audience: "investor",
      assumptions: READY,
      lines,
      orders: [ORDER],
      daily,
      cohorts,
      routes,
    });
    const json = toJson(snapshot);
    expect(json).toBe(toJson(snapshot));
    expect(json).not.toContain("Alex Rivera");
    expect(json).not.toContain(ORDER.customerId);
    expect(snapshot.routes.co2Status).toBe("coming_soon");
    expect(snapshot.routes.co2GramsSaved).toBeNull();
    expect(zipCsv(snapshot).trim().split("\n")).toHaveLength(22);
    expect(dailyCsv(daily)).toContain("coming_soon");
  });

  it("leaves contribution margin blank in CSV when wash cost is unset", () => {
    const incomplete = contributionForOrders([ORDER], { ...READY, washCostPerBagCents: null });
    const csv = ordersCsv(incomplete, [ORDER], "investor");
    expect(csv).toContain("wash_cost_per_bag");
    const row = csv.trim().split("\n")[1]!.split(",");
    expect(row[15]).toBe("");
  });
});
