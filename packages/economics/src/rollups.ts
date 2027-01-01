import { contributionForOrders, sumComplete } from "./contribution.ts";
import { pacificDate, uniqueSorted } from "./money.ts";
import { scoreCombinedRoutes } from "./routes.ts";
import type {
  CombinedRouteReport,
  ContributionLine,
  CostAssumptions,
  DailyRollup,
  OrderFacts,
  RouteDayFacts,
  SustainabilityFacts,
} from "./types.ts";

function gmvFor(order: OrderFacts): number {
  if (!order.paid) return 0;
  if (order.kind === "laundry") return Math.max(0, (order.amountCents ?? 0) - order.amountRefundedCents);
  if (order.kind === "shop") return Math.max(0, (order.capturedCents ?? 0) - order.amountRefundedCents);
  return Math.max(0, (order.subtotalCents ?? 0) + (order.deliveryCents ?? 0) - order.amountRefundedCents);
}

function dayOf(order: OrderFacts): string | null {
  return order.serviceDate ?? pacificDate(order.createdAt);
}

export function rollupDay(input: {
  serviceDate: string;
  orders: OrderFacts[];
  assumptions: CostAssumptions;
  routeDays: RouteDayFacts[];
  sustainability: SustainabilityFacts;
}): { rollup: DailyRollup; lines: ContributionLine[]; routes: CombinedRouteReport } {
  const dayOrders = input.orders.filter((order) => dayOf(order) === input.serviceDate);
  const paid = dayOrders.filter((order) => order.paid || (order.kind === "laundry" && order.rewashOf));
  const lines = contributionForOrders(paid, input.assumptions);
  const routes = scoreCombinedRoutes(
    input.routeDays.filter((day) => day.serviceDate === input.serviceDate),
    input.sustainability,
  );
  const missing = uniqueSorted([
    ...lines.flatMap((line) => line.missingInputs),
    ...routes.missingInputs.filter((item) => item === "washhq_origin" || item === "route_telemetry"),
  ]);
  const net = sumComplete(lines, (line) => line.netRevenueCents);
  const costs = sumComplete(lines, (line) => {
    const parts = [
      line.stripeFeeCents,
      line.driverPayoutCents,
      line.prop22AdjustmentCents,
      line.washCostCents,
      line.refundCents,
      line.claimPayoutCents,
    ];
    if (parts.some((part) => part == null)) return null;
    return (parts as number[]).reduce((sum, part) => sum + part, 0);
  });
  const margin = sumComplete(lines, (line) => line.contributionMarginCents);
  const zips = new Set(paid.flatMap((order) => (order.zip ? [order.zip] : [])));

  return {
    lines,
    routes,
    rollup: {
      serviceDate: input.serviceDate,
      orders: paid.length,
      gmvCents: paid.reduce((sum, order) => sum + gmvFor(order), 0),
      netRevenueCents: net,
      totalCostsCents: costs,
      contributionMarginCents: margin,
      combinedRouteShare: routes.combinedRouteShare,
      activeZips: zips.size,
      co2GramsSaved: routes.co2GramsSaved,
      co2Status: routes.co2Status,
      missingInputs: missing,
    },
  };
}

export function rollupRange(input: {
  from: string;
  to: string;
  orders: OrderFacts[];
  assumptions: CostAssumptions;
  routeDays: RouteDayFacts[];
  sustainability: SustainabilityFacts;
}): DailyRollup[] {
  const days: string[] = [];
  let cursor = input.from;
  while (cursor <= input.to) {
    days.push(cursor);
    const next = new Date(Date.parse(`${cursor}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    cursor = next;
  }
  return days.map((serviceDate) => rollupDay({ ...input, serviceDate }).rollup);
}
