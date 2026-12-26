import type { LedgerEntry, PayeeKind, PayoutStatement } from "./types.ts";

function csvEscape(value: string | number): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function buildPayoutStatement(input: {
  payeeKind: PayeeKind;
  payeeId: string;
  periodStart: string;
  periodEnd: string;
  entries: readonly LedgerEntry[];
}): PayoutStatement {
  const payable = input.payeeKind === "retailer" ? "retailer_payable" : "driver_payable";
  const lines: PayoutStatement["lines"] = [];
  let creditsCents = 0;
  let clawbacksCents = 0;
  let feesCents = 0;
  let payoutsCents = 0;
  let openingCents = 0;
  let running = 0;

  const ordered = [...input.entries].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
  for (const entry of ordered) {
    let delta = 0;
    for (const row of entry.lines) {
      if (row.account !== payable || row.payeeId !== input.payeeId) continue;
      delta += row.side === "credit" ? row.amountCents : -row.amountCents;
    }
    if (delta === 0) continue;
    if (entry.occurredAt < input.periodStart) {
      openingCents += delta;
      running += delta;
      continue;
    }
    if (entry.occurredAt > input.periodEnd) continue;
    running += delta;
    if (entry.kind === "clawback") clawbacksCents += Math.abs(delta);
    else if (entry.kind === "payout") payoutsCents += Math.abs(delta);
    else if (delta > 0) creditsCents += delta;
    else feesCents += Math.abs(delta);
    lines.push({
      occurredAt: entry.occurredAt,
      kind: entry.kind,
      source: entry.source,
      amountCents: delta,
      memo: entry.memo,
    });
  }

  return {
    payeeKind: input.payeeKind,
    payeeId: input.payeeId,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    openingCents,
    creditsCents,
    clawbacksCents,
    feesCents,
    payoutsCents,
    closingCents: openingCents + creditsCents - clawbacksCents - feesCents - payoutsCents,
    lines,
  };
}

export function statementToJson(statement: PayoutStatement): string {
  return `${JSON.stringify(statement, null, 2)}\n`;
}

export function statementToCsv(statement: PayoutStatement): string {
  const header = ["payee_kind", "payee_id", "occurred_at", "kind", "source", "amount_cents", "memo"];
  const rows = statement.lines.map((line) => [
    statement.payeeKind,
    statement.payeeId,
    line.occurredAt,
    line.kind,
    line.source,
    line.amountCents,
    line.memo,
  ].map(csvEscape).join(","));
  const summary = [
    "",
    ["summary", "opening_cents", statement.openingCents].join(","),
    ["summary", "credits_cents", statement.creditsCents].join(","),
    ["summary", "clawbacks_cents", statement.clawbacksCents].join(","),
    ["summary", "fees_cents", statement.feesCents].join(","),
    ["summary", "payouts_cents", statement.payoutsCents].join(","),
    ["summary", "closing_cents", statement.closingCents].join(","),
  ];
  return `${[header.join(","), ...rows, ...summary].join("\n")}\n`;
}

export function necRollupToCsv(rows: Array<{
  driverId: string;
  year: number;
  earningsCents: number;
  tipsCents: number;
  prop22Cents: number;
  paidCents: number;
  meetsThreshold: boolean;
}>): string {
  const header = "driver_id,year,earnings_cents,tips_cents,prop22_cents,paid_cents,meets_600_threshold";
  const body = rows.map((row) => [
    row.driverId,
    row.year,
    row.earningsCents,
    row.tipsCents,
    row.prop22Cents,
    row.paidCents,
    row.meetsThreshold ? "yes" : "no",
  ].join(","));
  return `${[header, ...body].join("\n")}\n`;
}
