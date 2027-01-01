/**
 * Which caught webhook errors become a private.backend_errors row.
 * A retryable database read must only release the Stripe lease.
 * A missing 0013 migration must be named in the HTTP body, not logged.
 */

import { RetryableQueryError } from "./stripeEvents.ts";

export class MigrationNotAppliedError extends Error {
  readonly migration = "0013_stripe_charge_rejects";
  constructor() {
    super("migration 0013_stripe_charge_rejects is not applied");
    this.name = "MigrationNotAppliedError";
  }
}

export function isRetryableQueryError(error: unknown): boolean {
  return error instanceof RetryableQueryError || (error instanceof Error && error.name === "RetryableQueryError");
}

/** Wallet card saves have no metadata kind. Only laundry_setup is a mismatch candidate. */
export function walletSetupRecordsMismatch(
  metadata: Record<string, string | undefined> | null | undefined,
): boolean {
  return (metadata?.kind || "").trim() === "laundry_setup";
}

export interface LaundrySetupMismatch {
  orderId: string | null;
  reason: string;
  lease: string;
}

/**
 * Both SetupIntent mismatch branches. The lease is part of the result so the
 * webhook cannot record the alert without the processing lease it holds.
 */
export function laundrySetupMismatch(
  metadata: Record<string, string | undefined> | null | undefined,
  lease: string,
  orderId: string | null,
  reason: string | null,
): LaundrySetupMismatch | null {
  if (!walletSetupRecordsMismatch(metadata)) return null;
  if (!(metadata?.order_id || "").trim()) {
    return { orderId: null, reason: "Missing order id", lease };
  }
  return {
    orderId: orderId ?? metadata?.order_id ?? null,
    reason: reason && reason.trim() ? reason : "Order not found",
    lease,
  };
}

export function rpcMeansMigrationMissing(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const text = `${error.code ?? ""} ${error.message ?? ""}`.toLowerCase();
  return text.includes("pgrst202")
    || text.includes("42883")
    || text.includes("record_stripe_mismatch")
    || text.includes("backend_errors")
    || text.includes("schema cache")
    || text.includes("could not find the function");
}

/**
 * Write a caught error unless Stripe should simply retry, or the log table
 * is not there yet. Returns whether a row was requested.
 */
export async function noteCaughtWebhookError(
  error: unknown,
  record: (message: string) => Promise<void>,
): Promise<boolean> {
  if (isRetryableQueryError(error) || error instanceof MigrationNotAppliedError) return false;
  const message = error instanceof Error ? error.message : "webhook failed";
  await record(message);
  return true;
}
