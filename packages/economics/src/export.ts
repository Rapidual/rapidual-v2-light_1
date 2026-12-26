import { csvEscape } from "./money.ts";
import type {
  CombinedRouteReport,
  ContributionLine,
  DailyRollup,
  ExportAudience,
  InvestorSnapshot,
  OrderFacts,
} from "./types.ts";

const PII_KEYS = new Set([
  "customerId",
  "customer_id",
  "customerName",
  "customer_name",
  "full_name",
  "fullName",
  "phone",
  "email",
  "addressLine",
  "address_line",
  "line1",
  "line2",
  "instructions",
  "lat",
  "lng",
]);

const ORDER_COLUMNS = [
  "order_key",
  "kind",
  "service_date",
  "zip",
  "bags",
  "bag_tier_cents",
  "gross_revenue_cents",
  "discount_cents",
  "net_revenue_cents",
  "stripe_fee_cents",
  "driver_payout_cents",
  "prop22_adjustment_cents",
  "wash_cost_cents",
  "refund_cents",
  "claim_payout_cents",
  "contribution_margin_cents",
  "missing_inputs",
] as const;

const ACCOUNTING_EXTRA = ["order_id", "customer_id"] as const;

function stripPii<T extends Record<string, unknown>>(row: T, audience: ExportAudience): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (PII_KEYS.has(key) && !(audience === "accounting" && (key === "customerId" || key === "customer_id"))) continue;
    if (audience === "investor" && (key === "orderId" || key === "order_id")) continue;
    next[key] = value;
  }
  return next;
}

export function orderExportRow(
  line: ContributionLine,
  order: OrderFacts | undefined,
  audience: ExportAudience,
): Record<string, string | number | boolean | null> {
  const row: Record<string, string | number | boolean | null> = {
    order_key: audience === "investor" ? `${line.kind}:${stableToken(line.orderKey)}` : line.orderKey,
    kind: line.kind,
    service_date: line.serviceDate,
    zip: line.zip,
    bags: line.bags,
    bag_tier_cents: line.bagTierCents,
    gross_revenue_cents: line.grossRevenueCents,
    discount_cents: line.discountCents,
    net_revenue_cents: line.netRevenueCents,
    stripe_fee_cents: line.stripeFeeCents,
    driver_payout_cents: line.driverPayoutCents,
    prop22_adjustment_cents: line.prop22AdjustmentCents,
    wash_cost_cents: line.washCostCents,
    refund_cents: line.refundCents,
    claim_payout_cents: line.claimPayoutCents,
    contribution_margin_cents: line.contributionMarginCents,
    missing_inputs: line.missingInputs.join("|"),
  };
  if (audience === "accounting") {
    row.order_id = order?.orderId ?? line.orderKey.split(":")[1] ?? null;
    row.customer_id = line.customerId;
  }
  return stripPii(row, audience) as Record<string, string | number | boolean | null>;
}

/** Deterministic non-PII token so investor rows stay distinct without a customer id. */
export function stableToken(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function snapshotOrders(
  lines: ContributionLine[],
  orders: OrderFacts[],
  audience: ExportAudience,
): Array<Record<string, string | number | boolean | null>> {
  const byKey = new Map(orders.map((order) => [`${order.kind}:${order.orderId}`, order]));
  return lines.map((line) => orderExportRow(line, byKey.get(line.orderKey), audience));
}

export function toCsv(rows: Array<Record<string, string | number | boolean | null>>, columns: readonly string[]): string {
  const header = columns.join(",");
  const body = rows.map((row) => columns.map((column) => csvEscape(row[column] ?? null)).join(","));
  return [header, ...body].join("\n") + "\n";
}

export function ordersCsv(
  lines: ContributionLine[],
  orders: OrderFacts[],
  audience: ExportAudience,
): string {
  const columns = audience === "accounting" ? [...ACCOUNTING_EXTRA, ...ORDER_COLUMNS] : [...ORDER_COLUMNS];
  return toCsv(snapshotOrders(lines, orders, audience), columns);
}

export function dailyCsv(rows: DailyRollup[]): string {
  const columns = [
    "service_date",
    "orders",
    "gmv_cents",
    "net_revenue_cents",
    "total_costs_cents",
    "contribution_margin_cents",
    "combined_route_share",
    "active_zips",
    "co2_grams_saved",
    "co2_status",
    "missing_inputs",
  ];
  return toCsv(rows.map((row) => ({
    service_date: row.serviceDate,
    orders: row.orders,
    gmv_cents: row.gmvCents,
    net_revenue_cents: row.netRevenueCents,
    total_costs_cents: row.totalCostsCents,
    contribution_margin_cents: row.contributionMarginCents,
    combined_route_share: row.combinedRouteShare,
    active_zips: row.activeZips,
    co2_grams_saved: row.co2GramsSaved,
    co2_status: row.co2Status,
    missing_inputs: row.missingInputs.join("|"),
  })), columns);
}

export function zipCsv(snapshot: InvestorSnapshot): string {
  return toCsv(snapshot.cohorts.zipDensity.map((row) => ({
    zip: row.zip,
    city: row.city,
    orders: row.orders,
  })), ["zip", "city", "orders"]);
}

export function toJson(snapshot: InvestorSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

export function containsPii(text: string): boolean {
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)
    || /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/.test(text)
    || /\b\d{1,5}\s+[A-Za-z]+(?:\s+[A-Za-z]+)*\s+(?:St|Ave|Rd|Blvd|Dr|Ln)\b/.test(text);
}

export function buildSnapshot(input: {
  generatedFor: string;
  from: string;
  to: string;
  audience: ExportAudience;
  assumptions: InvestorSnapshot["assumptions"];
  lines: ContributionLine[];
  orders: OrderFacts[];
  daily: DailyRollup[];
  cohorts: InvestorSnapshot["cohorts"];
  routes: CombinedRouteReport;
}): InvestorSnapshot {
  const orders = snapshotOrders(input.lines, input.orders, input.audience);
  const missingInputs = [...new Set([
    ...input.lines.flatMap((line) => line.missingInputs),
    ...input.cohorts.missingInputs,
    ...input.routes.missingInputs,
    ...input.daily.flatMap((row) => row.missingInputs),
  ])].sort();
  return {
    generatedFor: input.generatedFor,
    from: input.from,
    to: input.to,
    audience: input.audience,
    assumptions: input.assumptions,
    orders,
    daily: input.daily,
    cohorts: input.audience === "investor"
      ? { ...input.cohorts }
      : input.cohorts,
    routes: input.routes,
    missingInputs,
  };
}
