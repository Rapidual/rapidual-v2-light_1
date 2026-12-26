import { REFUND_WINDOW_HOURS } from "./calculator.ts";
import { assertCents, assertNonNegativeCents } from "./money.ts";
import type {
  DriverSplit,
  HoldReason,
  JournalLine,
  LedgerAccount,
  LedgerEntry,
  LedgerKind,
  PayeeKind,
  RetailSplit,
} from "./types.ts";

export function holdUntilIso(deliveredAt: string, hours = REFUND_WINDOW_HOURS): string {
  const at = new Date(deliveredAt);
  if (Number.isNaN(at.getTime())) throw new Error("deliveredAt must be an ISO timestamp");
  return new Date(at.getTime() + hours * 60 * 60 * 1000).toISOString();
}

export function journalBalanced(lines: readonly JournalLine[]): boolean {
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    assertNonNegativeCents(line.amountCents, "journal amount");
    if (line.amountCents === 0) continue;
    if (line.side === "debit") debit += line.amountCents;
    else credit += line.amountCents;
  }
  return debit === credit;
}

function line(
  account: LedgerAccount,
  side: "debit" | "credit",
  amountCents: number,
  payeeKind?: PayeeKind,
  payeeId?: string,
): JournalLine | null {
  if (amountCents === 0) return null;
  if (amountCents < 0) {
    return {
      account,
      side: side === "debit" ? "credit" : "debit",
      amountCents: -amountCents,
      payeeKind,
      payeeId,
    };
  }
  return { account, side, amountCents, payeeKind, payeeId };
}

function compact(lines: Array<JournalLine | null>): JournalLine[] {
  return lines.filter((row): row is JournalLine => row != null && row.amountCents !== 0);
}

export function retailJournal(split: RetailSplit, held: boolean): JournalLine[] {
  const payable: LedgerAccount = held ? "holdback_reserve" : "retailer_payable";
  return compact([
    line("stripe_clearing", "debit", split.customerChargeCents),
    line(payable, "credit", split.netRetailerPayoutCents, "retailer", split.retailerId),
    line("platform_commission", "credit", split.commissionCents),
    line("tax_payable", "credit", split.taxPassThroughCents),
    line("platform_delivery", "credit", split.deliveryCents),
    line("processing_fees", "credit", split.retailerFeeShareCents),
    line("processing_fees", "debit", split.stripeFeeCents),
    line("stripe_clearing", "credit", split.stripeFeeCents),
  ]);
}

export function driverJournal(split: DriverSplit, held: boolean): JournalLine[] {
  const payable: LedgerAccount = held ? "holdback_reserve" : "driver_payable";
  return compact([
    line("platform_delivery", "debit", split.engagedPayCents + split.prop22AdjustmentCents),
    line("tips_clearing", "debit", split.tipCents),
    line("prop22_expense", "debit", split.prop22AdjustmentCents),
    line("platform_delivery", "credit", split.prop22AdjustmentCents),
    line(payable, "credit", split.grossEarningsCents, "driver", split.driverId),
    line("instant_payout_fees", "credit", split.instantPayoutFeeCents),
    line(payable, "debit", split.instantPayoutFeeCents, "driver", split.driverId),
  ]);
}

export function clawbackJournal(
  payeeKind: PayeeKind,
  payeeId: string,
  amountCents: number,
  fromHoldback: boolean,
): JournalLine[] {
  assertNonNegativeCents(amountCents, "clawback");
  const payable: LedgerAccount = fromHoldback
    ? "holdback_reserve"
    : payeeKind === "retailer" ? "retailer_payable" : "driver_payable";
  return compact([
    line(payable, "debit", amountCents, payeeKind, payeeId),
    line("stripe_clearing", "credit", amountCents),
  ]);
}

export function releaseJournal(
  payeeKind: PayeeKind,
  payeeId: string,
  amountCents: number,
): JournalLine[] {
  assertNonNegativeCents(amountCents, "release");
  const payable: LedgerAccount = payeeKind === "retailer" ? "retailer_payable" : "driver_payable";
  return compact([
    line("holdback_reserve", "debit", amountCents, payeeKind, payeeId),
    line(payable, "credit", amountCents, payeeKind, payeeId),
  ]);
}

export function payoutJournal(
  payeeKind: PayeeKind,
  payeeId: string,
  amountCents: number,
): JournalLine[] {
  assertNonNegativeCents(amountCents, "payout");
  const payable: LedgerAccount = payeeKind === "retailer" ? "retailer_payable" : "driver_payable";
  return compact([
    line(payable, "debit", amountCents, payeeKind, payeeId),
    line("payouts_out", "credit", amountCents, payeeKind, payeeId),
  ]);
}

export class PayoutLedger {
  readonly entries: LedgerEntry[] = [];
  private readonly sources = new Set<string>();

  post(entry: Omit<LedgerEntry, "id"> & { id?: string }): LedgerEntry {
    if (this.sources.has(entry.source)) {
      const existing = this.entries.find((row) => row.source === entry.source);
      if (!existing) throw new Error(`missing idempotent entry ${entry.source}`);
      return existing;
    }
    if (!journalBalanced(entry.lines)) {
      throw new Error(`unbalanced journal ${entry.source}`);
    }
    const stored: LedgerEntry = {
      ...entry,
      id: entry.id ?? `le_${this.entries.length + 1}`,
      lines: entry.lines.map((row) => ({ ...row })),
    };
    this.entries.push(stored);
    this.sources.add(stored.source);
    return stored;
  }

  settleRetail(split: RetailSplit, input: { deliveredAt: string; disputed?: boolean; now: string }): LedgerEntry {
    const hold = holdDecision(input.deliveredAt, input.now, input.disputed === true);
    return this.post({
      kind: "credit",
      source: `retail:${split.orderId}`,
      occurredAt: input.now,
      memo: `Retail settlement ${split.orderId}`,
      orderId: split.orderId,
      holdReason: hold?.reason,
      holdUntil: hold?.until,
      lines: retailJournal(split, hold != null),
    });
  }

  settleDriver(split: DriverSplit, input: { completedAt: string; disputed?: boolean; now: string }): LedgerEntry {
    const hold = holdDecision(input.completedAt, input.now, input.disputed === true);
    return this.post({
      kind: "credit",
      source: `driver:${split.tripId}`,
      occurredAt: input.now,
      memo: `Driver settlement ${split.tripId}`,
      orderId: split.tripId,
      holdReason: hold?.reason,
      holdUntil: hold?.until,
      lines: driverJournal(split, hold != null),
    });
  }

  clawback(input: {
    source: string;
    payeeKind: PayeeKind;
    payeeId: string;
    amountCents: number;
    now: string;
    orderId?: string;
    fromHoldback?: boolean;
  }): LedgerEntry {
    return this.post({
      kind: "clawback",
      source: input.source,
      occurredAt: input.now,
      memo: `Clawback ${input.payeeKind} ${input.payeeId}`,
      orderId: input.orderId,
      lines: clawbackJournal(input.payeeKind, input.payeeId, input.amountCents, input.fromHoldback === true),
    });
  }

  adjust(input: {
    source: string;
    memo: string;
    now: string;
    lines: JournalLine[];
  }): LedgerEntry {
    return this.post({
      kind: "adjustment",
      source: input.source,
      occurredAt: input.now,
      memo: input.memo,
      lines: input.lines,
    });
  }

  releaseHoldbacks(now: string): LedgerEntry[] {
    const released: LedgerEntry[] = [];
    for (const entry of this.entries) {
      if (!entry.holdReason || entry.released) continue;
      if (entry.holdReason === "dispute") continue;
      if (!entry.holdUntil || entry.holdUntil > now) continue;
      const held = heldAmount(entry);
      if (!held) continue;
      const release = this.post({
        kind: "adjustment",
        source: `release:${entry.source}`,
        occurredAt: now,
        memo: `Holdback release ${entry.source}`,
        orderId: entry.orderId,
        lines: releaseJournal(held.payeeKind, held.payeeId, held.amountCents),
      });
      entry.released = true;
      released.push(release);
    }
    return released;
  }

  releaseDispute(orderId: string, now: string): LedgerEntry | null {
    const entry = this.entries.find((row) => row.orderId === orderId && row.holdReason === "dispute" && !row.released);
    if (!entry) return null;
    const held = heldAmount(entry);
    if (!held) return null;
    const release = this.post({
      kind: "adjustment",
      source: `release:${entry.source}`,
      occurredAt: now,
      memo: `Dispute holdback release ${entry.source}`,
      orderId,
      lines: releaseJournal(held.payeeKind, held.payeeId, held.amountCents),
    });
    entry.released = true;
    return release;
  }

  recordPayout(input: {
    source: string;
    payeeKind: PayeeKind;
    payeeId: string;
    amountCents: number;
    now: string;
  }): LedgerEntry {
    return this.post({
      kind: "payout",
      source: input.source,
      occurredAt: input.now,
      memo: `Payout ${input.payeeKind} ${input.payeeId}`,
      lines: payoutJournal(input.payeeKind, input.payeeId, input.amountCents),
    });
  }

  balance(account: LedgerAccount, payeeId?: string): number {
    let cents = 0;
    for (const entry of this.entries) {
      for (const row of entry.lines) {
        if (row.account !== account) continue;
        if (payeeId && row.payeeId !== payeeId) continue;
        cents += row.side === "credit" ? row.amountCents : -row.amountCents;
      }
    }
    return cents;
  }

  payable(payeeKind: PayeeKind, payeeId: string): number {
    return this.balance(payeeKind === "retailer" ? "retailer_payable" : "driver_payable", payeeId);
  }

  held(payeeKind: PayeeKind, payeeId: string): number {
    return this.balance("holdback_reserve", payeeId) * (payeeKind === "retailer" || payeeKind === "driver" ? 1 : 0);
  }
}

function holdDecision(
  eventAt: string,
  now: string,
  disputed: boolean,
): { reason: HoldReason; until: string } | null {
  if (disputed) return { reason: "dispute", until: holdUntilIso(eventAt) };
  const until = holdUntilIso(eventAt);
  if (until > now) return { reason: "refund_window", until };
  return null;
}

function heldAmount(entry: LedgerEntry): { payeeKind: PayeeKind; payeeId: string; amountCents: number } | null {
  const credit = entry.lines.find((row) => row.account === "holdback_reserve" && row.side === "credit" && row.payeeId);
  if (!credit?.payeeKind || !credit.payeeId) return null;
  return { payeeKind: credit.payeeKind, payeeId: credit.payeeId, amountCents: credit.amountCents };
}

export function trialBalance(entries: readonly LedgerEntry[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const entry of entries) {
    if (!journalBalanced(entry.lines)) throw new Error(`unbalanced ${entry.source}`);
    for (const row of entry.lines) {
      const signed = row.side === "debit" ? row.amountCents : -row.amountCents;
      totals[row.account] = (totals[row.account] ?? 0) + signed;
    }
  }
  const sum = Object.values(totals).reduce((acc, value) => acc + value, 0);
  if (sum !== 0) throw new Error("trial balance does not close");
  return totals;
}

export function signedAmount(kind: LedgerKind, amountCents: number): number {
  assertCents(amountCents, "amount");
  if (kind === "debit" || kind === "clawback" || kind === "payout") return -Math.abs(amountCents);
  return amountCents;
}
