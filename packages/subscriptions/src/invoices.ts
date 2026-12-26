import { daysUntilDue } from "./b2b.ts";
import type { B2BAccount, B2BLocation, RecurringOccurrence } from "./types.ts";

export interface InvoiceLine {
  locationId: string;
  description: string;
  bags: number;
  amountCents: number;
}

export interface UsageStatement {
  accountId: string;
  periodStart: string;
  periodEnd: string;
  bags: number;
  locations: { locationId: string; label: string; bags: number; pickups: number }[];
}

export interface StripeInvoicePayload {
  customer: string | null;
  collection_method: "send_invoice";
  days_until_due: number;
  auto_advance: false;
  currency: "usd";
  metadata: {
    rapidual_kind: "b2b_laundry";
    account_id: string;
    period_start: string;
    period_end: string;
    terms: B2BAccount["terms"];
  };
  lines: { description: string; quantity: number; unit_amount_cents: number; amount_cents: number }[];
  amount_cents: number;
}

export function monthlyUsageStatement(
  account: B2BAccount,
  locations: readonly B2BLocation[],
  occurrences: readonly RecurringOccurrence[],
  periodStart: string,
  periodEnd: string,
): UsageStatement {
  const mine = locations.filter((location) => location.accountId === account.id);
  const rows = mine.map((location) => {
    const hits = occurrences.filter((row) =>
      row.source === "b2b"
      && row.locationId === location.id
      && row.pickupOn >= periodStart
      && row.pickupOn <= periodEnd
      && row.status !== "canceled"
      && row.status !== "skipped"
    );
    return {
      locationId: location.id,
      label: location.label,
      bags: hits.reduce((sum, row) => sum + row.bags, 0),
      pickups: hits.length,
    };
  });
  return {
    accountId: account.id,
    periodStart,
    periodEnd,
    bags: rows.reduce((sum, row) => sum + row.bags, 0),
    locations: rows,
  };
}

export function buildB2BInvoice(
  account: B2BAccount,
  locations: readonly B2BLocation[],
  occurrences: readonly RecurringOccurrence[],
  periodStart: string,
  periodEnd: string,
): StripeInvoicePayload {
  const statement = monthlyUsageStatement(account, locations, occurrences, periodStart, periodEnd);
  const lines = statement.locations.map((row) => {
    if (account.pricingKind === "flat_monthly") {
      const share = statement.locations.length > 0
        ? Math.round((account.flatMonthlyCents ?? 0) / statement.locations.length)
        : 0;
      return {
        description: `${account.orgName} · ${row.label} · ${periodStart} to ${periodEnd}`,
        quantity: 1,
        unit_amount_cents: share,
        amount_cents: share,
      };
    }
    const rate = account.perBagCents ?? 0;
    return {
      description: `${account.orgName} · ${row.label} · ${row.bags} bags`,
      quantity: row.bags,
      unit_amount_cents: rate,
      amount_cents: row.bags * rate,
    };
  }).filter((line) => line.amount_cents > 0 || account.pricingKind === "flat_monthly");

  let amount = lines.reduce((sum, line) => sum + line.amount_cents, 0);
  if (account.pricingKind === "flat_monthly") {
    amount = account.flatMonthlyCents ?? 0;
    if (lines.length > 0) {
      const drift = amount - lines.reduce((sum, line) => sum + line.amount_cents, 0);
      const last = lines[lines.length - 1];
      if (last) {
        last.amount_cents += drift;
        last.unit_amount_cents += drift;
      }
    } else {
      lines.push({
        description: `${account.orgName} · ${periodStart} to ${periodEnd}`,
        quantity: 1,
        unit_amount_cents: amount,
        amount_cents: amount,
      });
    }
  }

  return {
    customer: account.stripeCustomerId,
    collection_method: "send_invoice",
    days_until_due: daysUntilDue(account.terms),
    auto_advance: false,
    currency: "usd",
    metadata: {
      rapidual_kind: "b2b_laundry",
      account_id: account.id,
      period_start: periodStart,
      period_end: periodEnd,
      terms: account.terms,
    },
    lines,
    amount_cents: amount,
  };
}
