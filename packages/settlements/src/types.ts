export type PayeeKind = "retailer" | "driver";
export type LedgerKind = "credit" | "debit" | "adjustment" | "clawback" | "payout";
export type LedgerSide = "debit" | "credit";
export type HoldReason = "refund_window" | "dispute";
export type PayoutSchedule = "weekly" | "instant";
export type BatchStatus = "draft" | "ready" | "submitted" | "paid" | "failed" | "dry_run";

export const LEDGER_ACCOUNTS = [
  "stripe_clearing",
  "retailer_payable",
  "driver_payable",
  "holdback_reserve",
  "tax_payable",
  "platform_commission",
  "platform_delivery",
  "processing_fees",
  "instant_payout_fees",
  "tips_clearing",
  "prop22_expense",
  "payouts_out",
] as const;

export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];

export interface JournalLine {
  account: LedgerAccount;
  side: LedgerSide;
  amountCents: number;
  payeeKind?: PayeeKind;
  payeeId?: string;
}

export interface LedgerEntry {
  id: string;
  kind: LedgerKind;
  source: string;
  occurredAt: string;
  memo: string;
  lines: JournalLine[];
  orderId?: string;
  holdReason?: HoldReason;
  holdUntil?: string;
  released?: boolean;
}

export interface RetailOrderInput {
  orderId: string;
  retailerId: string;
  zip: string;
  itemsCents: number;
  taxCents: number;
  deliveryCents: number;
  commissionBps: number;
  /** Share of the Stripe fee the retailer bears, in bps. 0 means Rapidual absorbs it. */
  retailerFeeShareBps?: number;
  deliveredAt: string;
  disputed?: boolean;
}

export interface RetailSplit {
  orderId: string;
  retailerId: string;
  zip: string;
  retailerGrossCents: number;
  commissionCents: number;
  stripeFeeCents: number;
  retailerFeeShareCents: number;
  platformFeeShareCents: number;
  taxPassThroughCents: number;
  deliveryCents: number;
  customerChargeCents: number;
  netRetailerPayoutCents: number;
  platformTakeCents: number;
}

export interface DriverTripInput {
  tripId: string;
  driverId: string;
  basePayCents: number;
  bags: number;
  stops: number;
  perBagBonusCents: number;
  perStopBonusCents: number;
  tipCents: number;
  engagedSeconds: number;
  engagedMeters: number;
  year: number;
  instant?: boolean;
  completedAt: string;
  disputed?: boolean;
}

export interface DriverSplit {
  tripId: string;
  driverId: string;
  basePayCents: number;
  bagBonusCents: number;
  stopBonusCents: number;
  tipCents: number;
  engagedPayCents: number;
  prop22FloorCents: number;
  prop22AdjustmentCents: number;
  instantPayoutFeeCents: number;
  grossEarningsCents: number;
  netDriverPayoutCents: number;
}

export interface ConnectAccount {
  payeeKind: PayeeKind;
  payeeId: string;
  stripeAccountId: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
}

export interface PayoutItem {
  payeeKind: PayeeKind;
  payeeId: string;
  amountCents: number;
  ledgerEntryIds: string[];
  stripeAccountId: string | null;
}

export interface PayoutBatch {
  id: string;
  idempotencyKey: string;
  schedule: PayoutSchedule;
  periodStart: string;
  periodEnd: string;
  status: BatchStatus;
  items: PayoutItem[];
  createdAt: string;
}

export interface StripeBalanceTxn {
  id: string;
  type: string;
  amountCents: number;
  feeCents: number;
  netCents: number;
  sourceId: string | null;
  createdAt: string;
}

export interface InternalSettledTxn {
  id: string;
  kind: "transfer" | "payout" | "refund" | "dispute" | "charge";
  amountCents: number;
  stripeId: string | null;
  payeeId?: string;
}

export type DiscrepancyKind =
  | "penny"
  | "missing_transfer"
  | "unexpected_stripe"
  | "unexpected_dispute"
  | "unexpected_refund"
  | "amount_mismatch";

export interface ReconciliationDiscrepancy {
  kind: DiscrepancyKind;
  internalId: string | null;
  stripeId: string | null;
  internalCents: number | null;
  stripeCents: number | null;
  detail: string;
}

export interface ReconciliationReport {
  runId: string;
  asOf: string;
  matched: number;
  discrepancies: ReconciliationDiscrepancy[];
  internalTotalCents: number;
  stripeTotalCents: number;
  balanced: boolean;
}

export interface TaxLiabilityRow {
  zip: string;
  jurisdiction: string;
  taxBps: number;
  taxableCents: number;
  taxCents: number;
  orderCount: number;
}

export interface NecRollup {
  driverId: string;
  year: number;
  earningsCents: number;
  tipsCents: number;
  prop22Cents: number;
  paidCents: number;
  meetsThreshold: boolean;
}

export interface PayoutStatement {
  payeeKind: PayeeKind;
  payeeId: string;
  periodStart: string;
  periodEnd: string;
  openingCents: number;
  creditsCents: number;
  clawbacksCents: number;
  feesCents: number;
  payoutsCents: number;
  closingCents: number;
  lines: Array<{
    occurredAt: string;
    kind: LedgerKind;
    source: string;
    amountCents: number;
    memo: string;
  }>;
}
