import { settlementsAdmin } from "./settlementsAuth.ts";
import type { LedgerEntry, PayoutBatch, ReconciliationReport } from "../../../packages/settlements/src/index.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string | undefined | null): value is string {
  return typeof value === "string" && UUID.test(value);
}

export async function persistLedger(entries: readonly LedgerEntry[]): Promise<void> {
  for (const entry of entries) {
    const payee = entry.lines.find((line) => line.payeeId);
    const { error } = await settlementsAdmin.from("settlement_ledger_entries").insert({
      kind: entry.kind,
      source: entry.source,
      payee_kind: payee?.payeeKind ?? null,
      payee_id: isUuid(payee?.payeeId) ? payee?.payeeId : null,
      order_id: isUuid(entry.orderId) ? entry.orderId : null,
      amount_cents: entry.lines.filter((line) => line.side === "credit").reduce((sum, line) => sum + line.amountCents, 0),
      hold_reason: entry.holdReason ?? null,
      hold_until: entry.holdUntil ?? null,
      memo: entry.memo,
      lines: entry.lines,
      occurred_at: entry.occurredAt,
    });
    if (error && error.code !== "23505") throw new Error(error.message);
  }
}

export async function persistBatch(batch: PayoutBatch, dryRun: boolean): Promise<string | null> {
  const { data, error } = await settlementsAdmin.from("payout_batches").upsert({
    idempotency_key: batch.idempotencyKey,
    schedule: batch.schedule,
    period_start: batch.periodStart,
    period_end: batch.periodEnd,
    status: dryRun ? "dry_run" : "submitted",
    dry_run: dryRun,
    item_count: batch.items.length,
    total_cents: batch.items.reduce((sum, item) => sum + item.amountCents, 0),
    submitted_at: dryRun ? null : new Date().toISOString(),
  }, { onConflict: "idempotency_key" }).select("id").maybeSingle();
  if (error) throw new Error(error.message);
  const batchId = data?.id as string | undefined;
  if (!batchId) return null;
  for (const item of batch.items) {
    if (!isUuid(item.payeeId)) continue;
    const { error: itemError } = await settlementsAdmin.from("payout_items").upsert({
      batch_id: batchId,
      payee_kind: item.payeeKind,
      payee_id: item.payeeId,
      amount_cents: item.amountCents,
      stripe_account_id: item.stripeAccountId,
      status: dryRun ? "ready" : "submitted",
    }, { onConflict: "batch_id,payee_kind,payee_id" });
    if (itemError) throw new Error(itemError.message);
  }
  return batchId;
}

export async function persistReconciliation(report: ReconciliationReport): Promise<void> {
  const { data, error } = await settlementsAdmin.from("reconciliation_runs").insert({
    as_of: report.asOf,
    status: report.balanced ? "balanced" : "discrepancies",
    matched_count: report.matched,
    discrepancy_count: report.discrepancies.length,
    internal_total_cents: report.internalTotalCents,
    stripe_total_cents: report.stripeTotalCents,
    report,
    finished_at: new Date().toISOString(),
  }).select("id").maybeSingle();
  if (error) throw new Error(error.message);
  const runId = data?.id as string | undefined;
  if (!runId || report.discrepancies.length === 0) return;
  const { error: discError } = await settlementsAdmin.from("reconciliation_discrepancies").insert(
    report.discrepancies.map((row) => ({
      run_id: runId,
      kind: row.kind,
      internal_id: row.internalId,
      stripe_id: row.stripeId,
      internal_cents: row.internalCents,
      stripe_cents: row.stripeCents,
      detail: row.detail,
    })),
  );
  if (discError) throw new Error(discError.message);
}
