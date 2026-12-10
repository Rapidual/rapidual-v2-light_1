import {
  decideClaimedExit,
  type ExitDecision,
  type LedgerStatus,
} from "../../../packages/utils/src/laundryLedger.ts";
import { adminClient } from "./clients.ts";

export { decideClaimedExit, type ExitDecision, type LedgerStatus };

const SECRET_KEY = /secret|authorization|card|pan|cvc|password/i;

export function logPayment(component: string, event: string, fields: Record<string, unknown>): void {
  const row: Record<string, unknown> = {
    ts: new Date().toISOString(),
    component,
    event,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (SECRET_KEY.test(key)) continue;
    row[key] = value;
  }
  console.log(JSON.stringify(row));
}

/** Records a caught failure. Throws when the row cannot be stored, so the caller cannot report success. */
export async function recordBackendError(
  source: string,
  message: string,
  context: Record<string, unknown> = {},
  sqlstate: string | null = null,
): Promise<void> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (SECRET_KEY.test(key)) continue;
    safe[key] = value;
  }
  const { error } = await adminClient.rpc("record_backend_error", {
    p_source: source.slice(0, 200),
    p_message: message.slice(0, 500),
    p_sqlstate: sqlstate,
    p_context: safe,
  });
  if (error) {
    logPayment(source, "backend_error_record_failed", { message: error.message });
    throw new Error(`failure was not recorded: ${message.slice(0, 200)}`);
  }
}

export async function transitionLaundryPayment(
  paymentId: string,
  status: LedgerStatus,
  reason: string,
): Promise<boolean> {
  const { data, error } = await adminClient.rpc("transition_laundry_payment", {
    p_payment: paymentId,
    p_status: status,
    p_reason: reason.slice(0, 200),
  });
  if (error) throw new Error(error.message);
  return data === true;
}

export function intentIdFromStripeError(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const row = error as Record<string, unknown>;
  const nested = row.payment_intent;
  if (nested && typeof nested === "object") {
    const id = (nested as Record<string, unknown>).id;
    if (typeof id === "string" && id.length > 0) return id;
  }
  const raw = row.raw;
  if (raw && typeof raw === "object") {
    const paymentIntent = (raw as Record<string, unknown>).payment_intent;
    if (paymentIntent && typeof paymentIntent === "object") {
      const id = (paymentIntent as Record<string, unknown>).id;
      if (typeof id === "string" && id.length > 0) return id;
    }
  }
  return null;
}
