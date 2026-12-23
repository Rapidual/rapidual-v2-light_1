import {
  decideClaimedExit,
  type ExitDecision,
  type LedgerStatus,
} from "../../../packages/utils/src/laundryLedger.ts";
import { recordBackendError } from "./backendErrors.ts";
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

/** 3DS stays on this PaymentIntent. The push is not the payment_needed copy. */
export async function holdLaundryAuthentication(input: {
  orderId: string;
  userId: string;
  intentId: string;
}): Promise<void> {
  const marked = await adminClient.rpc("mark_laundry_authentication_required", {
    p_order: input.orderId,
    p_intent: input.intentId,
  });
  if (marked.error) throw new Error(marked.error.message);
  const dedupeKey = `laundry:${input.orderId}:authentication_required:${input.intentId}`;
  const queued = await adminClient.rpc("enqueue_customer_push", {
    p_user: input.userId,
    p_dedupe: dedupeKey,
    p_title: "Verify your card",
    p_body: "Your bank needs to verify this laundry charge.",
    p_url: `/orders/${input.orderId}`,
    p_event: null,
  });
  if (queued.error) {
    await recordBackendError("laundry-authentication", queued.error.message, {
      orderId: input.orderId,
      intentId: input.intentId,
    });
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
