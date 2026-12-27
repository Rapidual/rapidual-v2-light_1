import { bagSubtotalCents, bagTierCents } from "@rapidual/utils";
import { addKnown, nonNegCents, stripeFeeCents } from "./money.ts";
import type {
  Cents,
  ContributionLine,
  CostAssumptions,
  LaundryOrderFacts,
  OrderFacts,
  RetailOrderFacts,
  ShopOrderFacts,
} from "./types.ts";
import { CLAIM_CAP_CENTS } from "./types.ts";

function missing(list: string[], condition: boolean, label: string): void {
  if (condition) list.push(label);
}

function laundryGross(order: LaundryOrderFacts, missingInputs: string[]): {
  bags: number | null;
  bagTierCents: Cents | null;
  gross: Cents | null;
} {
  if (order.rewashOf) {
    return { bags: order.counted ? order.bagCount : null, bagTierCents: 0, gross: 0 };
  }
  if (!order.counted || order.bagCount == null || order.bagCount < 1) {
    missingInputs.push("washhq_bag_count");
    return { bags: null, bagTierCents: null, gross: null };
  }
  const bags = Math.floor(order.bagCount);
  const trip = order.tripFeeCents ?? 0;
  const night = order.nightFeeCents ?? 0;
  if (order.tripFeeCents != null && order.tripFeeCents < 0) missingInputs.push("trip_fee");
  if (order.nightFeeCents != null && order.nightFeeCents < 0) missingInputs.push("night_fee");
  return {
    bags,
    bagTierCents: bagTierCents(bags),
    gross: bagSubtotalCents(bags) + Math.max(0, trip) + Math.max(0, night),
  };
}

function shopGross(order: ShopOrderFacts, missingInputs: string[]): Cents | null {
  missing(missingInputs, order.deliveryCents == null, "retail_delivery_fee");
  missing(missingInputs, order.commissionCents == null, "retailer_commission");
  if (order.deliveryCents == null || order.commissionCents == null) return null;
  return order.deliveryCents + order.commissionCents;
}

function retailGross(order: RetailOrderFacts, missingInputs: string[]): Cents | null {
  missing(missingInputs, order.subtotalCents == null, "retail_subtotal");
  if (order.subtotalCents == null) return null;
  const delivery = order.deliveryCents ?? 0;
  return order.subtotalCents + delivery;
}

function chargedCents(order: OrderFacts): Cents | null {
  if (order.kind === "laundry") return order.paid ? nonNegCents(order.amountCents) : null;
  if (order.kind === "shop") return order.paid ? nonNegCents(order.capturedCents) : null;
  return order.paid ? nonNegCents(order.subtotalCents == null ? null : order.subtotalCents + (order.deliveryCents ?? 0)) : null;
}

function discountCents(gross: Cents | null, charged: Cents | null, order: OrderFacts, missingInputs: string[]): Cents | null {
  if (order.kind === "laundry" && order.rewashOf) return 0;
  if (gross == null) return null;
  if (charged == null) {
    missingInputs.push(order.paid ? "charged_amount" : "unpaid_order");
    return null;
  }
  if (order.kind !== "laundry") return 0;
  return Math.max(0, gross - charged);
}

function washCost(order: OrderFacts, assumptions: CostAssumptions, bags: number | null, missingInputs: string[]): Cents | null {
  if (order.kind !== "laundry") return 0;
  if (assumptions.washCostPerBagCents == null) {
    missingInputs.push("wash_cost_per_bag");
    return null;
  }
  if (bags == null) {
    missingInputs.push("washhq_bag_count");
    return null;
  }
  return assumptions.washCostPerBagCents * bags;
}

function driverAndFloor(order: OrderFacts, missingInputs: string[]): {
  payout: Cents | null;
  adjustment: Cents | null;
} {
  if (order.driverPayoutCents == null) missingInputs.push("driver_payout");
  if (order.prop22FloorCents == null) missingInputs.push("prop22_floor");
  if (order.driverPayoutCents == null || order.prop22FloorCents == null) {
    return { payout: order.driverPayoutCents, adjustment: null };
  }
  return {
    payout: order.driverPayoutCents,
    adjustment: Math.max(0, order.prop22FloorCents - order.driverPayoutCents),
  };
}

/**
 * Per-order contribution margin from hosted facts and configured costs.
 * A missing cost stays missing: the margin is null and the gap is named.
 */
export function contributionForOrder(order: OrderFacts, assumptions: CostAssumptions): ContributionLine {
  const missingInputs: string[] = [];
  let bags: number | null = null;
  let tier: Cents | null = null;
  let gross: Cents | null = null;

  if (order.kind === "laundry") {
    const laundry = laundryGross(order, missingInputs);
    bags = laundry.bags;
    tier = laundry.bagTierCents;
    gross = laundry.gross;
  } else if (order.kind === "shop") {
    gross = shopGross(order, missingInputs);
  } else {
    gross = retailGross(order, missingInputs);
  }

  const charged = chargedCents(order);
  const discount = discountCents(gross, charged, order, missingInputs);
  const net = addKnown([gross, discount == null ? null : -discount]);

  if (assumptions.stripeFeeBps == null || assumptions.stripeFeeFixedCents == null) {
    missingInputs.push("stripe_fee_rate");
  }
  const stripeBase = order.kind === "laundry" && order.rewashOf ? 0 : charged;
  const stripe = stripeBase == null
    ? null
    : stripeFeeCents(stripeBase, assumptions.stripeFeeBps, assumptions.stripeFeeFixedCents);
  if (stripeBase == null && !(order.kind === "laundry" && order.rewashOf)) {
    missing(missingInputs, !missingInputs.includes("unpaid_order") && !missingInputs.includes("charged_amount"), order.paid ? "charged_amount" : "unpaid_order");
  }

  const driver = driverAndFloor(order, missingInputs);
  const wash = washCost(order, assumptions, bags, missingInputs);
  const refund = Math.max(0, order.amountRefundedCents);
  const claim = Math.min(CLAIM_CAP_CENTS, Math.max(0, order.kind === "laundry" ? order.claimPayoutCents : 0));

  const costs = addKnown([stripe, driver.payout, driver.adjustment, wash, refund, claim]);
  const margin = net == null || costs == null ? null : net - costs;

  return {
    orderKey: `${order.kind}:${order.orderId}`,
    kind: order.kind,
    serviceDate: order.serviceDate,
    zip: order.zip,
    bags,
    bagTierCents: tier,
    grossRevenueCents: gross,
    discountCents: discount,
    netRevenueCents: net,
    stripeFeeCents: stripe,
    driverPayoutCents: driver.payout,
    prop22AdjustmentCents: driver.adjustment,
    washCostCents: wash,
    refundCents: refund,
    claimPayoutCents: claim,
    contributionMarginCents: margin,
    missingInputs: [...new Set(missingInputs)].sort(),
    customerId: order.customerId,
  };
}

export function contributionForOrders(orders: OrderFacts[], assumptions: CostAssumptions): ContributionLine[] {
  return orders
    .map((order) => contributionForOrder(order, assumptions))
    .sort((a, b) => a.orderKey.localeCompare(b.orderKey));
}

export function sumComplete(lines: ContributionLine[], pick: (line: ContributionLine) => Cents | null): Cents | null {
  if (lines.length === 0) return 0;
  return addKnown(lines.map(pick));
}
