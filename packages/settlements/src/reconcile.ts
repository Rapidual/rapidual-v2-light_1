import type {
  InternalSettledTxn,
  ReconciliationDiscrepancy,
  ReconciliationReport,
  StripeBalanceTxn,
} from "./types.ts";

const TRANSFER_TYPES = new Set(["transfer", "payout", "payment", "charge"]);
const REFUND_TYPES = new Set(["refund", "payment_refund"]);
const DISPUTE_TYPES = new Set(["dispute", "adjustment"]);

export function reconcileStripeBalance(input: {
  runId: string;
  asOf: string;
  internal: readonly InternalSettledTxn[];
  stripe: readonly StripeBalanceTxn[];
}): ReconciliationReport {
  const discrepancies: ReconciliationDiscrepancy[] = [];
  const stripeBySource = new Map<string, StripeBalanceTxn>();
  const stripeById = new Map<string, StripeBalanceTxn>();
  for (const row of input.stripe) {
    stripeById.set(row.id, row);
    if (row.sourceId) stripeBySource.set(row.sourceId, row);
  }

  const seenStripe = new Set<string>();
  let matched = 0;

  for (const row of input.internal) {
    const stripe = (row.stripeId && (stripeById.get(row.stripeId) ?? stripeBySource.get(row.stripeId))) || null;
    if (!stripe) {
      discrepancies.push({
        kind: row.kind === "transfer" || row.kind === "payout" ? "missing_transfer" : "amount_mismatch",
        internalId: row.id,
        stripeId: row.stripeId,
        internalCents: row.amountCents,
        stripeCents: null,
        detail: `Internal ${row.kind} ${row.id} has no matching Stripe balance transaction`,
      });
      continue;
    }
    seenStripe.add(stripe.id);
    const stripeAmount = Math.abs(stripe.amountCents);
    const delta = row.amountCents - stripeAmount;
    if (delta === 0) {
      matched += 1;
      continue;
    }
    discrepancies.push({
      kind: Math.abs(delta) === 1 ? "penny" : "amount_mismatch",
      internalId: row.id,
      stripeId: stripe.id,
      internalCents: row.amountCents,
      stripeCents: stripeAmount,
      detail: `Internal ${row.amountCents} vs Stripe ${stripeAmount} (${delta} cents)`,
    });
  }

  for (const row of input.stripe) {
    if (seenStripe.has(row.id)) continue;
    if (REFUND_TYPES.has(row.type) || row.type.includes("refund")) {
      discrepancies.push({
        kind: "unexpected_refund",
        internalId: null,
        stripeId: row.id,
        internalCents: null,
        stripeCents: row.amountCents,
        detail: `Stripe refund ${row.id} is not on the internal ledger`,
      });
      continue;
    }
    if (DISPUTE_TYPES.has(row.type) || row.type.includes("dispute")) {
      discrepancies.push({
        kind: "unexpected_dispute",
        internalId: null,
        stripeId: row.id,
        internalCents: null,
        stripeCents: row.amountCents,
        detail: `Stripe dispute ${row.id} is not on the internal ledger`,
      });
      continue;
    }
    if (TRANSFER_TYPES.has(row.type) || row.type.includes("transfer") || row.type.includes("payout")) {
      discrepancies.push({
        kind: "unexpected_stripe",
        internalId: null,
        stripeId: row.id,
        internalCents: null,
        stripeCents: row.amountCents,
        detail: `Stripe ${row.type} ${row.id} is not on the internal ledger`,
      });
    }
  }

  const internalTotalCents = input.internal.reduce((sum, row) => sum + row.amountCents, 0);
  const stripeTotalCents = input.stripe
    .filter((row) => TRANSFER_TYPES.has(row.type) || row.type.includes("transfer") || row.type.includes("payout"))
    .reduce((sum, row) => sum + Math.abs(row.amountCents), 0);

  return {
    runId: input.runId,
    asOf: input.asOf,
    matched,
    discrepancies,
    internalTotalCents,
    stripeTotalCents,
    balanced: discrepancies.length === 0 && internalTotalCents === stripeTotalCents,
  };
}
