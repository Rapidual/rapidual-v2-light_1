import {
  allocateByWeight,
  assertBps,
  assertNonNegativeCents,
  bpsOf,
  stripeProcessingFeeCents,
} from "./money.ts";
import type { DriverSplit, DriverTripInput, RetailOrderInput, RetailSplit } from "./types.ts";

/** California statewide minimum wage, DIR: $16.90 in 2026, $17.40 in 2027. */
export const CA_MIN_WAGE_CENTS_2026 = 1690;
export const CA_MIN_WAGE_CENTS_2027 = 1740;
/** Prop 22 earnings guarantee is 120% of the applicable minimum wage. */
export const PROP22_WAGE_NUMERATOR = 120;
export const PROP22_WAGE_DENOMINATOR = 100;
/** Prop 22 per-mile compensation: $0.37 in 2026, $0.38 in 2027. */
export const PROP22_MILE_CENTS_2026 = 37;
export const PROP22_MILE_CENTS_2027 = 38;
export const METERS_PER_MILE = 1609.344;

/** Stripe Connect instant payout fee used by this engine: 1%, minimum 50¢. */
export const INSTANT_PAYOUT_FEE_BPS = 100;
export const INSTANT_PAYOUT_FEE_MIN_CENTS = 50;

/** Default marketplace commission: 15%. */
export const DEFAULT_COMMISSION_BPS = 1500;

export const REFUND_WINDOW_HOURS = 48;

export function prop22Rates(year: number): { minWageCents: number; mileCents: number } {
  if (year >= 2027) return { minWageCents: CA_MIN_WAGE_CENTS_2027, mileCents: PROP22_MILE_CENTS_2027 };
  return { minWageCents: CA_MIN_WAGE_CENTS_2026, mileCents: PROP22_MILE_CENTS_2026 };
}

export function prop22FloorCents(engagedSeconds: number, engagedMeters: number, year: number): number {
  if (!Number.isFinite(engagedSeconds) || engagedSeconds < 0) {
    throw new Error("engagedSeconds must be a non-negative number");
  }
  if (!Number.isFinite(engagedMeters) || engagedMeters < 0) {
    throw new Error("engagedMeters must be a non-negative number");
  }
  const { minWageCents, mileCents } = prop22Rates(year);
  const hours = engagedSeconds / 3600;
  const wage = Math.round((hours * minWageCents * PROP22_WAGE_NUMERATOR) / PROP22_WAGE_DENOMINATOR);
  const miles = engagedMeters / METERS_PER_MILE;
  const mileage = Math.round(miles * mileCents);
  return wage + mileage;
}

export function instantPayoutFeeCents(amountCents: number): number {
  assertNonNegativeCents(amountCents, "instant payout amount");
  if (amountCents === 0) return 0;
  return Math.max(INSTANT_PAYOUT_FEE_MIN_CENTS, bpsOf(amountCents, INSTANT_PAYOUT_FEE_BPS));
}

/**
 * Deterministic retail split. Commission, fee shares, tax, and net payout are
 * integer cents. The identity that must hold:
 *
 *   retailerGross = commission + retailerFeeShare + netRetailer
 *   stripeFee     = retailerFeeShare + platformFeeShare
 *   customerCharge = retailerGross + tax + delivery
 */
export function settleRetailOrder(input: RetailOrderInput): RetailSplit {
  const retailerGrossCents = assertNonNegativeCents(input.itemsCents, "itemsCents");
  const taxPassThroughCents = assertNonNegativeCents(input.taxCents, "taxCents");
  const deliveryCents = assertNonNegativeCents(input.deliveryCents, "deliveryCents");
  const commissionBps = assertBps(input.commissionBps, "commissionBps", 5_000);
  const retailerFeeShareBps = assertBps(input.retailerFeeShareBps ?? 0, "retailerFeeShareBps");

  const customerChargeCents = retailerGrossCents + taxPassThroughCents + deliveryCents;
  const stripeFeeCents = stripeProcessingFeeCents(customerChargeCents);
  const commissionCents = bpsOf(retailerGrossCents, commissionBps);

  const feeShares = allocateByWeight(stripeFeeCents, [
    retailerFeeShareBps,
    10_000 - retailerFeeShareBps,
  ]);
  const retailerFeeShareCents = feeShares[0] ?? 0;
  const platformFeeShareCents = feeShares[1] ?? 0;

  const netRetailerPayoutCents = retailerGrossCents - commissionCents - retailerFeeShareCents;
  const platformTakeCents = commissionCents + deliveryCents - platformFeeShareCents;

  const split: RetailSplit = {
    orderId: input.orderId,
    retailerId: input.retailerId,
    zip: input.zip,
    retailerGrossCents,
    commissionCents,
    stripeFeeCents,
    retailerFeeShareCents,
    platformFeeShareCents,
    taxPassThroughCents,
    deliveryCents,
    customerChargeCents,
    netRetailerPayoutCents,
    platformTakeCents,
  };
  assertRetailSplit(split);
  return split;
}

export function assertRetailSplit(split: RetailSplit): void {
  if (split.commissionCents + split.retailerFeeShareCents + split.netRetailerPayoutCents !== split.retailerGrossCents) {
    throw new Error("retail split drifted: commission + fee share + net != gross");
  }
  if (split.retailerFeeShareCents + split.platformFeeShareCents !== split.stripeFeeCents) {
    throw new Error("retail split drifted: fee shares != Stripe fee");
  }
  if (split.retailerGrossCents + split.taxPassThroughCents + split.deliveryCents !== split.customerChargeCents) {
    throw new Error("retail split drifted: charge components != customer charge");
  }
}

/**
 * Driver earnings. Tips pass through at 100%. Prop 22 looks only at engaged
 * pay (base + bag + stop). The instant-payout fee, when requested, comes off
 * the net after tips and the Prop 22 adjustment.
 */
export function settleDriverTrip(input: DriverTripInput): DriverSplit {
  const basePayCents = assertNonNegativeCents(input.basePayCents, "basePayCents");
  const bags = assertNonNegativeCents(input.bags, "bags");
  const stops = assertNonNegativeCents(input.stops, "stops");
  const perBagBonusCents = assertNonNegativeCents(input.perBagBonusCents, "perBagBonusCents");
  const perStopBonusCents = assertNonNegativeCents(input.perStopBonusCents, "perStopBonusCents");
  const tipCents = assertNonNegativeCents(input.tipCents, "tipCents");

  const bagBonusCents = bags * perBagBonusCents;
  const stopBonusCents = stops * perStopBonusCents;
  const engagedPayCents = basePayCents + bagBonusCents + stopBonusCents;
  const prop22Floor = prop22FloorCents(input.engagedSeconds, input.engagedMeters, input.year);
  const prop22AdjustmentCents = Math.max(0, prop22Floor - engagedPayCents);
  const grossEarningsCents = engagedPayCents + prop22AdjustmentCents + tipCents;
  const instantFee = input.instant ? instantPayoutFeeCents(grossEarningsCents) : 0;
  const netDriverPayoutCents = grossEarningsCents - instantFee;

  const split: DriverSplit = {
    tripId: input.tripId,
    driverId: input.driverId,
    basePayCents,
    bagBonusCents,
    stopBonusCents,
    tipCents,
    engagedPayCents,
    prop22FloorCents: prop22Floor,
    prop22AdjustmentCents,
    instantPayoutFeeCents: instantFee,
    grossEarningsCents,
    netDriverPayoutCents,
  };
  assertDriverSplit(split);
  return split;
}

export function assertDriverSplit(split: DriverSplit): void {
  if (split.basePayCents + split.bagBonusCents + split.stopBonusCents !== split.engagedPayCents) {
    throw new Error("driver split drifted: engaged pay");
  }
  if (split.engagedPayCents + split.prop22AdjustmentCents + split.tipCents !== split.grossEarningsCents) {
    throw new Error("driver split drifted: gross earnings");
  }
  if (split.grossEarningsCents - split.instantPayoutFeeCents !== split.netDriverPayoutCents) {
    throw new Error("driver split drifted: net payout");
  }
  if (split.tipCents < 0) throw new Error("tips must pass through in full");
}

/** Reverse a retail split for a refund. Partial refunds keep integer cents. */
export function clawbackRetailSplit(original: RetailSplit, refundItemsCents: number): RetailSplit {
  assertNonNegativeCents(refundItemsCents, "refundItemsCents");
  if (refundItemsCents > original.retailerGrossCents) {
    throw new Error("refund cannot exceed retailer gross");
  }
  if (refundItemsCents === original.retailerGrossCents) {
    return {
      ...original,
      retailerGrossCents: -original.retailerGrossCents,
      commissionCents: -original.commissionCents,
      stripeFeeCents: 0,
      retailerFeeShareCents: -original.retailerFeeShareCents,
      platformFeeShareCents: 0,
      taxPassThroughCents: -original.taxPassThroughCents,
      deliveryCents: 0,
      customerChargeCents: -(original.retailerGrossCents + original.taxPassThroughCents),
      netRetailerPayoutCents: -original.netRetailerPayoutCents,
      platformTakeCents: -original.commissionCents,
    };
  }
  const parts = allocateByWeight(refundItemsCents, [
    original.commissionCents,
    original.retailerFeeShareCents,
    Math.max(0, original.netRetailerPayoutCents),
  ]);
  const commissionCents = -(parts[0] ?? 0);
  const retailerFeeShareCents = -(parts[1] ?? 0);
  const netRetailerPayoutCents = -(parts[2] ?? 0);
  const taxPassThroughCents = original.retailerGrossCents === 0
    ? 0
    : -bpsOf(original.taxPassThroughCents, Math.round((refundItemsCents * 10_000) / original.retailerGrossCents));
  const split: RetailSplit = {
    ...original,
    retailerGrossCents: -refundItemsCents,
    commissionCents,
    stripeFeeCents: 0,
    retailerFeeShareCents,
    platformFeeShareCents: 0,
    taxPassThroughCents,
    deliveryCents: 0,
    customerChargeCents: -refundItemsCents + taxPassThroughCents,
    netRetailerPayoutCents,
    platformTakeCents: commissionCents,
  };
  if (split.commissionCents + split.retailerFeeShareCents + split.netRetailerPayoutCents !== split.retailerGrossCents) {
    throw new Error("refund split drifted");
  }
  return split;
}
