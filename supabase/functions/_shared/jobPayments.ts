import type { JobIntent, JobLedger, JobStripe, NextCharge } from "../../../packages/utils/src/jobCharge.ts";
import { collectForJob, settleEndedHold, type CollectResult } from "../../../packages/utils/src/jobCharge.ts";
import { adminClient, stripe } from "./clients.ts";
import { paymentLifecycleOn, refuseCaptureOutsideHold } from "./paymentLifecycle.ts";

interface RawIntent {
  id: string;
  status: string;
  amount: number;
  amount_received?: number | null;
  last_payment_error?: { code?: string | null } | null;
}

const view = (pi: RawIntent, errorCode?: string | null): JobIntent => ({
  id: pi.id,
  status: pi.status,
  amount: pi.amount,
  amountReceived: pi.amount_received ?? 0,
  errorCode: errorCode ?? pi.last_payment_error?.code ?? null,
});

function cardErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || (error as { type?: unknown }).type !== "StripeCardError") return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : "card_declined";
}

export const jobStripe: JobStripe = {
  retrieve: async (id) => view(await stripe.paymentIntents.retrieve(id)),
  capture: async (id, cents, idempotencyKey) => {
    if (await paymentLifecycleOn()) {
      const current = await stripe.paymentIntents.retrieve(id);
      await refuseCaptureOutsideHold(current.amount, cents);
    }
    return view(await stripe.paymentIntents.capture(id, { amount_to_capture: cents }, { idempotencyKey }));
  },
  cancel: async (id, idempotencyKey) => {
    try {
      return view(await stripe.paymentIntents.cancel(id, {}, { idempotencyKey }));
    } catch {
      // It finished while we were asking. Its real state decides what happens next.
      return view(await stripe.paymentIntents.retrieve(id));
    }
  },
  create: async (input, idempotencyKey) => view(await stripe.paymentIntents.create({
    amount: input.cents,
    currency: "usd",
    customer: input.customerId,
    payment_method: input.methodId,
    payment_method_types: ["card"],
    metadata: input.metadata,
    description: "Rapidual laundry · difference after counting",
  }, { idempotencyKey })),
  confirm: async (id, methodId, idempotencyKey) => {
    try {
      return view(await stripe.paymentIntents.confirm(id, { payment_method: methodId, off_session: true, error_on_requires_action: true }, { idempotencyKey }));
    } catch (error) {
      const code = cardErrorCode(error);
      if (!code) throw error;
      return view(await stripe.paymentIntents.retrieve(id), code);
    }
  },
};

export async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await adminClient.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { hint: error.hint ?? null, details: error.details ?? null, code: error.code });
  return data as T;
}

function ledgerFor(orderId: string): JobLedger {
  return {
    next: (count) => rpc<NextCharge>("next_job_charge", {
      p_order: orderId, p_count: count?.bags ?? null, p_bag_cents: count?.bagCents ?? null, p_per_bag: count?.perBag ?? null,
    }),
    attach: (chargeId, intentId) => rpc("attach_job_charge", { p_charge: chargeId, p_intent: intentId }),
    captured: async (intentId, cents) => { await rpc("job_charge_captured", { p_intent: intentId, p_captured: cents }); },
    released: (chargeId, reason) => rpc("job_hold_released", { p_charge: chargeId, p_reason: reason }),
    failed: (chargeId, reason) => rpc("job_difference_failed", { p_charge: chargeId, p_reason: reason }),
    customerId: async (userId) => {
      const { data, error } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle();
      if (error) throw new Error(error.message);
      return typeof data?.stripe_customer_id === "string" ? data.stripe_customer_id : null;
    },
  };
}

/** If this can't be answered, nothing is charged. Guessing wrong would mean charging the wrong way. */
export async function isOnDemand(orderId: string): Promise<boolean> {
  const { data, error } = await adminClient.from("jobs").select("mode").eq("order_id", orderId).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.mode === "on_demand";
}

export function collectOnDemand(orderId: string, count: { bags: number; bagCents: number; perBag: number } | null): Promise<CollectResult> {
  return collectForJob(orderId, count, jobStripe, ledgerFor(orderId));
}

/** Every ended pickup that still holds money, or just one. A failure leaves that one for the next run. */
export async function settleEndedHolds(jobId: string | null): Promise<{ settled: number; failed: string[] }> {
  const { data, error } = await adminClient.rpc("claim_job_holds", { p_job: jobId });
  if (error) throw new Error(error.message);
  let settled = 0;
  const failed: string[] = [];
  for (const row of (data ?? []) as { charge_id: string; job_id: string; intent_id: string; fee_cents: number }[]) {
    try {
      const result = await settleEndedHold({ chargeId: row.charge_id, jobId: row.job_id, intentId: row.intent_id, feeCents: row.fee_cents }, jobStripe, ledgerFor(""));
      if (result !== "pending") settled += 1;
    } catch (e) {
      failed.push(e instanceof Error ? e.message : "unknown");
    }
  }
  return { settled, failed };
}
