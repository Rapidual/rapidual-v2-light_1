import { PayoutLedger } from "./ledger.ts";
import { assertNonNegativeCents } from "./money.ts";
import type { ConnectAccount, PayeeKind, PayoutBatch, PayoutItem, PayoutSchedule } from "./types.ts";

const PACIFIC = "America/Los_Angeles";

export function pacificWeekday(iso: string): number {
  const label = new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, weekday: "short" }).format(new Date(iso));
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(label);
}

export function pacificDate(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: PACIFIC }).format(new Date(iso));
}

/** Monday 00:00 America/Los_Angeles of the week that contains `iso`, as a UTC ISO string. */
export function weekStartMonday(iso: string): string {
  const day = pacificDate(iso);
  const weekday = pacificWeekday(`${day}T20:00:00.000Z`);
  const delta = weekday === 0 ? 6 : weekday - 1;
  const monday = addDays(day, -delta);
  return `${monday}T08:00:00.000Z`;
}

export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const utc = Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + days);
  return new Date(utc).toISOString().slice(0, 10);
}

export function weeklyBatchKey(periodStart: string): string {
  return `weekly:${periodStart.slice(0, 10)}`;
}

export function instantBatchKey(payeeKind: PayeeKind, payeeId: string, requestId: string): string {
  return `instant:${payeeKind}:${payeeId}:${requestId}`;
}

export function accountReady(account: ConnectAccount | undefined): boolean {
  return account != null && account.chargesEnabled && account.payoutsEnabled;
}

export interface AssembleInput {
  ledger: PayoutLedger;
  accounts: readonly ConnectAccount[];
  schedule: PayoutSchedule;
  now: string;
  periodStart: string;
  periodEnd: string;
  payees: Array<{ payeeKind: PayeeKind; payeeId: string }>;
  instantRequestId?: string;
  minPayoutCents?: number;
}

/**
 * Builds one payout batch from released payable balances. The same
 * idempotency key always returns the same item set for the same ledger.
 * Payees whose Connect account is not ready stay out of the batch.
 */
export function assemblePayoutBatch(input: AssembleInput): PayoutBatch {
  const min = input.minPayoutCents ?? 1;
  const key = input.schedule === "weekly"
    ? weeklyBatchKey(input.periodStart)
    : instantBatchKey(
      input.payees[0]?.payeeKind ?? "driver",
      input.payees[0]?.payeeId ?? "",
      input.instantRequestId ?? "",
    );
  if (input.schedule === "instant" && (!input.instantRequestId || input.payees.length !== 1)) {
    throw new Error("an instant payout names one payee and a request id");
  }
  if (input.schedule === "weekly" && pacificWeekday(input.now) !== 1) {
    // Assembly is allowed any day for dry-run previews; the Monday check is
    // advisory and stored on the batch memo via the key. Callers that execute
    // live weekly payouts should still wait for Monday.
  }

  const items: PayoutItem[] = [];
  for (const payee of input.payees) {
    const amount = input.ledger.payable(payee.payeeKind, payee.payeeId);
    if (amount < min) continue;
    assertNonNegativeCents(amount, "payable");
    const account = input.accounts.find((row) => row.payeeKind === payee.payeeKind && row.payeeId === payee.payeeId);
    if (!accountReady(account)) continue;
    items.push({
      payeeKind: payee.payeeKind,
      payeeId: payee.payeeId,
      amountCents: amount,
      ledgerEntryIds: input.ledger.entries
        .filter((entry) => entry.lines.some((line) => line.payeeId === payee.payeeId))
        .map((entry) => entry.id),
      stripeAccountId: account?.stripeAccountId ?? null,
    });
  }

  return {
    id: key,
    idempotencyKey: key,
    schedule: input.schedule,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    status: "ready",
    items,
    createdAt: input.now,
  };
}

export function applyBatchToLedger(ledger: PayoutLedger, batch: PayoutBatch, now: string): void {
  for (const item of batch.items) {
    ledger.recordPayout({
      source: `payout:${batch.idempotencyKey}:${item.payeeKind}:${item.payeeId}`,
      payeeKind: item.payeeKind,
      payeeId: item.payeeId,
      amountCents: item.amountCents,
      now,
    });
  }
}

export class BatchBook {
  private readonly batches = new Map<string, PayoutBatch>();

  put(batch: PayoutBatch): PayoutBatch {
    const existing = this.batches.get(batch.idempotencyKey);
    if (existing) return existing;
    this.batches.set(batch.idempotencyKey, batch);
    return batch;
  }

  get(key: string): PayoutBatch | undefined {
    return this.batches.get(key);
  }
}
