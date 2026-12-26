import { PILOT_ZIPS, SERVICE_AREA_ZIPS, serviceAreaCity } from "@rapidual/shared";
import { daysBetween, pacificDate } from "./money.ts";
import type { Cents, CohortReport, CohortWindow, ContributionLine, CostAssumptions, OrderFacts, ZipDensityRow } from "./types.ts";

interface CustomerOrder {
  customerId: string;
  day: string;
  zip: string | null;
  paid: boolean;
}

function paidOrders(orders: OrderFacts[]): CustomerOrder[] {
  const rows: CustomerOrder[] = [];
  for (const order of orders) {
    if (!order.paid || !order.customerId) continue;
    const day = pacificDate(order.createdAt);
    if (!day) continue;
    rows.push({ customerId: order.customerId, day, zip: order.zip, paid: true });
  }
  return rows.sort((a, b) => a.day.localeCompare(b.day) || a.customerId.localeCompare(b.customerId));
}

function windowRate(
  byCustomer: Map<string, string[]>,
  asOf: string,
  days: 30 | 60 | 90,
): CohortWindow {
  let eligible = 0;
  let repeat = 0;
  for (const dates of byCustomer.values()) {
    const first = dates[0];
    if (!first) continue;
    if (daysBetween(first, asOf) < days) continue;
    eligible += 1;
    const second = dates[1];
    if (second && daysBetween(first, second) <= days) repeat += 1;
  }
  return {
    days,
    eligibleCustomers: eligible,
    repeatCustomers: repeat,
    repeatRate: eligible > 0 ? Number((repeat / eligible).toFixed(4)) : null,
  };
}

function zipRows(orders: CustomerOrder[]): ZipDensityRow[] {
  const counts = new Map<string, number>(PILOT_ZIPS.map((zip) => [zip, 0]));
  for (const order of orders) {
    if (!order.zip || !counts.has(order.zip)) continue;
    counts.set(order.zip, (counts.get(order.zip) ?? 0) + 1);
  }
  return PILOT_ZIPS.map((zip) => ({
    zip,
    city: serviceAreaCity(zip) ?? "",
    orders: counts.get(zip) ?? 0,
  }));
}

/**
 * Repeat rate, LTV/CAC inputs, and ZIP density for the 21 pilot ZIPs.
 * Repeat rate is null when no customer has aged into the window.
 * LTV stays null until every included order has a known contribution margin.
 * CAC stays null until acquisition spend is configured.
 */
export function scoreCohorts(input: {
  asOf: string;
  orders: OrderFacts[];
  lines: ContributionLine[];
  assumptions: CostAssumptions;
}): CohortReport {
  const missingInputs: string[] = [];
  const paid = paidOrders(input.orders);
  const byCustomer = new Map<string, string[]>();
  for (const order of paid) {
    const list = byCustomer.get(order.customerId) ?? [];
    list.push(order.day);
    byCustomer.set(order.customerId, list);
  }

  const windows: CohortWindow[] = [30, 60, 90].map((days) => windowRate(byCustomer, input.asOf, days as 30 | 60 | 90));
  if (windows.every((window) => window.repeatRate == null)) missingInputs.push("cohort_age");

  const margins = input.lines.filter((line) => line.contributionMarginCents != null);
  let ltvCents: Cents | null = null;
  if (input.lines.length === 0) {
    missingInputs.push("paid_orders");
  } else if (margins.length !== input.lines.length) {
    missingInputs.push("contribution_margin");
  } else if (byCustomer.size === 0) {
    missingInputs.push("customer_id");
  } else {
    const total = margins.reduce((sum, line) => sum + (line.contributionMarginCents ?? 0), 0);
    ltvCents = Math.round(total / byCustomer.size);
  }

  const cacCents = input.assumptions.cacCents;
  if (cacCents == null) missingInputs.push("cac");
  const ltvToCac = ltvCents != null && cacCents != null && cacCents > 0
    ? Number((ltvCents / cacCents).toFixed(4))
    : null;

  return {
    asOf: input.asOf,
    customers: byCustomer.size,
    orders: paid.length,
    windows,
    ltvCents,
    cacCents,
    ltvToCac,
    zipDensity: zipRows(paid),
    missingInputs: [...new Set(missingInputs)].sort(),
  };
}

export function pilotZipCities(): Record<string, readonly string[]> {
  return SERVICE_AREA_ZIPS;
}

