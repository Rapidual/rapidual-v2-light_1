import { LAUNDRY_AUTHENTICATION_FAILURE } from "../../../packages/utils/src/laundryLedger.ts";
import { recordBackendError, recordBackendInfo } from "./backendErrors.ts";
import { adminClient } from "./clients.ts";

export type AuthenticationCancelResult = "canceled" | "succeeded" | "processing" | "open" | "failed";

/**
 * A failed 3DS challenge is a retryable decline. Cancel the PaymentIntent when
 * it is still cancelable. A late success on that same PaymentIntent finishes
 * the charge. This never creates a second PaymentIntent.
 */
export async function settleAuthenticationFailure(input: {
  source: string;
  orderId: string;
  intentId: string;
  paymentId?: string | null;
  cancel: () => Promise<AuthenticationCancelResult>;
  finishSucceeded: () => Promise<string | null>;
}): Promise<"succeeded" | "processing" | "declined" | "retry"> {
  const prior = await adminClient.from("payments")
    .select("status, failure_reason")
    .eq("stripe_payment_intent_id", input.intentId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (prior.data?.status === "succeeded") {
    const problem = await input.finishSucceeded();
    if (problem) {
      await recordBackendError(input.source, problem, {
        orderId: input.orderId,
        intentId: input.intentId,
        code: LAUNDRY_AUTHENTICATION_FAILURE,
      });
      return "retry";
    }
    return "succeeded";
  }

  const canceled = await input.cancel();
  if (canceled === "succeeded") {
    const problem = await input.finishSucceeded();
    if (problem) {
      await recordBackendError(input.source, problem, {
        orderId: input.orderId,
        intentId: input.intentId,
        code: LAUNDRY_AUTHENTICATION_FAILURE,
      });
      return "retry";
    }
    return "succeeded";
  }
  if (canceled === "processing") return "processing";

  const settled = await adminClient.rpc("settle_bag_charge", {
    p_order: input.orderId,
    p_intent: input.intentId,
    p_outcome: "failed",
    p_payment: input.paymentId ?? null,
  });
  if (settled.error) {
    await recordBackendError(input.source, settled.error.message, {
      orderId: input.orderId,
      intentId: input.intentId,
      code: LAUNDRY_AUTHENTICATION_FAILURE,
    });
    return "retry";
  }
  if (prior.data?.failure_reason !== LAUNDRY_AUTHENTICATION_FAILURE) {
    await recordBackendInfo(input.source, LAUNDRY_AUTHENTICATION_FAILURE, {
      orderId: input.orderId,
      intentId: input.intentId,
      code: LAUNDRY_AUTHENTICATION_FAILURE,
    });
    await adminClient.from("payments").update({
      failure_reason: LAUNDRY_AUTHENTICATION_FAILURE,
    }).eq("stripe_payment_intent_id", input.intentId).eq("status", "failed");
  }
  return "declined";
}
