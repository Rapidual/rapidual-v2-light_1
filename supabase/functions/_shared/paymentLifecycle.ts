import {
  captureWithinHold,
  isRefundWebhookEvent,
  paymentLifecycleEnabled,
} from "../../../packages/utils/src/paymentLifecycle.ts";
import { adminClient } from "./clients.ts";

export { captureWithinHold, isRefundWebhookEvent };

/** Reads app_settings.payment_lifecycle. Missing, unreadable, or not enabled means off. */
export async function paymentLifecycleOn(): Promise<boolean> {
  const { data, error } = await adminClient.from("app_settings").select("value").eq("key", "payment_lifecycle").maybeSingle();
  if (error) return false;
  return paymentLifecycleEnabled(data?.value);
}

/** When the switch is on, refuse a capture above the authorized hold. */
export async function refuseCaptureOutsideHold(holdCents: number, captureCents: number): Promise<void> {
  if (!(await paymentLifecycleOn())) return;
  if (!captureWithinHold(holdCents, captureCents)) {
    throw new Error("capture is outside the hold");
  }
}

/**
 * Records one refund webhook beside the existing handlers.
 * The same Stripe event id is a no-op. Does nothing while the switch is off.
 */
export async function recordRefundWebhook(
  eventId: string,
  eventType: string,
  object: unknown,
): Promise<{ ok: true } | { ok: false; retry: true }> {
  if (!(await paymentLifecycleOn())) return { ok: true };
  if (!isRefundWebhookEvent(eventType)) return { ok: true };
  const row = object && typeof object === "object" ? object as Record<string, unknown> : {};
  const stripeId = typeof row.id === "string" ? row.id : null;
  const { error } = await adminClient.rpc("record_refund_webhook", {
    p_event_id: eventId,
    p_event_type: eventType,
    p_stripe_id: stripeId,
    p_detail: row,
  });
  if (error) return { ok: false, retry: true };
  return { ok: true };
}
