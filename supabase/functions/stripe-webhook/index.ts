import {
  acknowledgeChargeReject,
  chargeRejectArgs,
  chargeRejectWasRecorded,
  type ChargeRejectInput,
} from "../../../packages/utils/src/chargeReject.ts";
import {
  applyRetrievedRefund,
  classifySucceededCharge,
  existingCanceledRefund,
  isChargeAlreadyRefunded,
  isRefundPermissionError,
  refundCanceledRetailCharge,
  refundKind,
  shouldRefundCanceledRetail,
  AUTO_REFUND_METADATA,
  type CanceledRetailRefund,
} from "../../../packages/utils/src/webhookMismatch.ts";
import {
  MigrationNotAppliedError,
  isRetryableQueryError,
  noteCaughtWebhookError,
  rpcMeansMigrationMissing,
  walletSetupRecordsMismatch,
} from "../../../packages/utils/src/webhookFailure.ts";
import {
  deliverStripeEvent,
  livemodeMatchesKey,
  parseStripeClaim,
  queryData,
  type HandlerResult,
  type StripeEventOutcome,
} from "../../../packages/utils/src/stripeEvents.ts";
import { decideSetupIntent, type ExpectedOrderPayment } from "../../../packages/utils/src/billing.ts";
import { notifyCountedCharge, postCustomerPush } from "../../../packages/utils/src/charges.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { stripe, cryptoProvider, adminClient } from "../_shared/clients.ts";
import { chargeView, setupView } from "../_shared/stripeView.ts";

// Built on the webhook idempotency in PR #6. The signature is checked first,
// then the event id is claimed. A database error releases the claim and
// returns 500 so Stripe delivers the same id again.
//
// A payment_intent.succeeded is marked processed only when the order is
// settled. A mismatch is written to private.backend_errors and the event
// becomes status mismatch, not processed. HTTP 200 follows that commit.
// A failed write releases the claim and returns 500. A redelivery of a
// mismatch is a duplicate and does not insert a second row. The order
// update below is unchanged: a mismatch never marks it paid.
// pg_cron raises while any backend error is unacknowledged.
//
// Deploy migration 0013_stripe_charge_rejects before this function. If that
// migration is missing, the response is HTTP 500 and the body names 0013.
// Stripe retries. A wallet SetupIntent with no laundry_setup kind is ignored
// and writes no backend_errors row. RetryableQueryError is not logged.
//
// A card update does not clear payment_needed. Only a succeeded bag charge does.

Deno.serve(async (req) => {
  const signature = req.headers.get("stripe-signature");
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  if (!signature || !secret) return new Response("Missing signature", { status: 400 });

  let event;
  try {
    event = await stripe.webhooks.constructEventAsync(
      await req.text(), signature, secret, undefined, cryptoProvider,
    );
  } catch (e) {
    return new Response(`Signature verification failed: ${e instanceof Error ? e.message : e}`, { status: 400 });
  }

  const secretKey = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
  if (!livemodeMatchesKey(event.livemode === true, secretKey)) {
    return new Response("Livemode does not match the API key", { status: 400 });
  }

  try {
    const delivery = await deliverStripeEvent(event.id, event.type, stripeEventGate(), () => applyEventLogged(event));
    return jsonDelivery(delivery);
  } catch (e) {
    if (e instanceof MigrationNotAppliedError) {
      return jsonDelivery({ httpStatus: 500, applied: false, duplicate: false }, e.message);
    }
    if (!isRetryableQueryError(e)) {
      console.error("stripe webhook failed", event.id);
      try {
        await noteCaughtWebhookError(e, (message) => recordBackendError("stripe-webhook", message, {
          stripe_event_id: event.id,
          event_type: event.type,
        }));
      } catch (writeError) {
        console.error("record_backend_error", event.id, writeError);
      }
    }
    return jsonDelivery({ httpStatus: 500, applied: false, duplicate: false });
  }
});

function stripeEventGate() {
  return {
    async claim(eventId: string, eventType: string) {
      const { data, error } = await adminClient.rpc("claim_stripe_event", { p_id: eventId, p_type: eventType });
      if (error) throw new Error(error.message);
      return parseStripeClaim(data);
    },
    async complete(eventId: string, lease: string, outcome?: StripeEventOutcome) {
      const { data, error } = await adminClient.rpc("complete_stripe_event", {
        p_id: eventId,
        p_lease: lease,
        p_outcome: outcome ?? "settled",
      });
      if (error) throw new Error(error.message);
      return data === true;
    },
    async release(eventId: string, lease: string) {
      const { error } = await adminClient.rpc("release_stripe_event", { p_id: eventId, p_lease: lease });
      if (error) throw new Error(error.message);
    },
  };
}

function jsonDelivery(
  delivery: { httpStatus: 200 | 500; applied: boolean; duplicate: boolean },
  error?: string,
) {
  return new Response(JSON.stringify({
    received: true,
    applied: delivery.applied,
    duplicate: delivery.duplicate,
    ...(error ? { error } : {}),
  }), {
    status: delivery.httpStatus,
    headers: { "Content-Type": "application/json" },
  });
}

async function applyEventLogged(event: { id: string; type: string; created?: number; data: { object: unknown } }): Promise<HandlerResult> {
  try {
    return await applyEvent(event);
  } catch (error) {
    try {
      await noteCaughtWebhookError(error, (message) => recordBackendError("stripe-webhook", message, {
        stripe_event_id: event.id,
        event_type: event.type,
      }));
    } catch (writeError) {
      console.error("record_backend_error", event.id, writeError);
    }
    throw error;
  }
}

async function applyEvent(event: { id: string; type: string; created?: number; data: { object: unknown } }): Promise<HandlerResult> {
  if (event.type === "setup_intent.succeeded") {
    const si = event.data.object as {
      id: string; status: string; customer: unknown; payment_method: unknown;
      metadata?: Record<string, string> | null;
    };
    const view = setupView(si);
    // Wallet card saves create a SetupIntent with no metadata. They are not mismatches.
    if (!walletSetupRecordsMismatch(view.metadata)) {
      return { ok: true, outcome: "ignored" };
    }
    if (!view.metadata.order_id) {
      return rejectCharge(event.id, "setup_intent.succeeded", view, "setup", null, "Missing order id", null);
    }
    const expected = await loadSetup(view.metadata.order_id);
    const decision = decideSetupIntent(view, expected);
    if (decision.action === "save" && expected) {
      const patch: { stripe_payment_method_id: string; payment_status?: "method_saved" } = {
        stripe_payment_method_id: decision.paymentMethodId,
      };
      // payment_needed stays until a bag charge succeeds. Saving a card must not clear it.
      if (expected.paymentStatus !== "payment_needed") patch.payment_status = "method_saved";
      const { error } = await adminClient.from("orders").update(patch)
        .eq("id", expected.orderId)
        .eq("user_id", expected.userId)
        .neq("payment_status", "charged");
      if (error) return { ok: false, retry: true };
      return { ok: true, outcome: "settled" };
    }
    return rejectCharge(
      event.id,
      "setup_intent.succeeded",
      view,
      "setup",
      expected?.orderId ?? view.metadata.order_id,
      decision.action === "reject" ? decision.reason : "Order not found",
      null,
    );
  }

  if (event.type === "payment_intent.payment_failed" || event.type === "payment_intent.canceled") {
    const pi = event.data.object as { id: string; metadata?: Record<string, string> | null };
    const failed = await markTipFailed(pi);
    if (failed.retry) return { ok: false, retry: true };
    return { ok: failed.applied };
  }

  if (
    event.type === "refund.failed"
    || event.type === "refund.updated"
    || event.type === "charge.refund.updated"
  ) {
    return applyRefundEvent(event.type, event.data.object, event.created);
  }

  if (event.type === "payment_intent.succeeded") {
    const pi = event.data.object as {
      id: string; amount: number; amount_received?: number | null; currency: string;
      customer: unknown; metadata?: Record<string, string> | null;
    };
    const view = chargeView(pi);
    const kind = (view.metadata.kind || "").trim();
    return settle(event.id, kind, view);
  }

  return { ok: false, outcome: "ignored" };
}

function chargeOrderId(kind: string, view: ReturnType<typeof chargeView>): string | null {
  const raw = kind === "cart" ? view.metadata.retail_order_id : view.metadata.order_id;
  const trimmed = (raw || "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function settle(
  eventId: string,
  kind: string,
  view: ReturnType<typeof chargeView>,
): Promise<HandlerResult> {
  const orderId = chargeOrderId(kind, view);
  const expected = kind === "cart" && orderId
    ? await loadRetail(orderId)
    : (kind === "bags" || kind === "tip") && orderId
      ? await loadLaundry(orderId, kind)
      : null;
  const classified = classifySucceededCharge({ kind, orderId, view, expected });
  if (classified.action === "mismatch") {
    const rejected = await rejectCharge(
      eventId,
      "payment_intent.succeeded",
      view,
      classified.kind,
      classified.orderId,
      classified.reason ?? "Charge rejected",
      classified.expectedAmountCents,
    );
    if (rejected.outcome === "mismatch" && shouldRefundCanceledRetail(classified.kind, classified.reason)) {
      const refunded = await refundCanceledRetailOrder(
        view.id,
        classified.kind,
        view.amountReceived ?? view.amount ?? null,
      );
      if (!refunded) return { ok: false, retry: true };
    }
    return rejected;
  }
  if (classified.action === "already_settled") return { ok: true, outcome: "settled" };

  if (kind === "cart") {
    if (expected && expected.status === "pending_payment") {
      const { error } = await adminClient.from("retail_orders")
        .update({ status: "paid", stripe_payment_intent_id: view.id })
        .eq("id", expected.orderId)
        .eq("status", "pending_payment");
      if (error) return { ok: false, retry: true };
    }
    return { ok: true, outcome: "settled" };
  }

  if (!expected) return { ok: false, retry: true };

  if (kind === "bags") {
    const { data: updated, error } = await adminClient.from("orders").update({
      paid: true,
      payment_status: "charged",
      stripe_payment_intent_id: view.id,
    }).eq("id", expected.orderId).eq("stripe_payment_intent_id", view.id).eq("paid", false)
      .select("user_id, bag_count, estimated_bag_count, amount_cents, scheduled_for, stripe_payment_method_id");
    if (error) return { ok: false, retry: true };
    const marked = await adminClient.from("payments").update({ status: "succeeded" })
      .eq("order_id", expected.orderId)
      .eq("stripe_payment_intent_id", view.id)
      .eq("status", "processing");
    if (marked.error) return { ok: false, retry: true };
    const row = Array.isArray(updated) ? updated[0] : null;
    if (row && typeof row.user_id === "string" && typeof row.bag_count === "number" && typeof row.amount_cents === "number") {
      const card = await loadPushCard(typeof row.stripe_payment_method_id === "string" ? row.stripe_payment_method_id : "");
      await notifyCountedCharge(
        {
          transitioned: true,
          userId: row.user_id,
          orderId: expected.orderId,
          bagCount: row.bag_count,
          bookedBagCount: typeof row.estimated_bag_count === "number" ? row.estimated_bag_count : null,
          amountCents: row.amount_cents,
          brand: card?.brand ?? "",
          last4: card?.last4 ?? "",
          scheduledFor: typeof row.scheduled_for === "string" ? row.scheduled_for : "",
        },
        (payload) => postCustomerPush(fetch, {
          supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
          pushSecret: Deno.env.get("PUSH_FN_SECRET"),
        }, payload),
      );
    }
    return { ok: true, outcome: "settled" };
  }

  const { error } = await adminClient.from("orders").update({
    tip_cents: expected.expectedAmountCents,
    tip_status: "charged",
    tip_charged_at: new Date().toISOString(),
  }).eq("id", expected.orderId).eq("stripe_tip_payment_intent_id", view.id).neq("tip_status", "charged");
  if (error) return { ok: false, retry: true };
  return { ok: true, outcome: "settled" };
}

function refundIntentId(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") {
    const id = (value as { id: string }).id.trim();
    return id.length > 0 ? id : null;
  }
  return null;
}

async function rememberRefund(
  paymentIntentId: string,
  refundId: string | null,
  status: "pending" | "succeeded" | "failed",
  detail: string | null,
  kind: string,
  amount: number | null,
  captured: number | null,
  ours: boolean,
  eventAt: string | null = null,
): Promise<boolean> {
  const noted = await adminClient.rpc("note_canceled_retail_refund", {
    p_intent: paymentIntentId,
    p_refund_id: refundId,
    p_status: status,
    p_detail: detail,
    p_kind: refundKind(kind),
    p_amount: amount,
    p_captured: captured,
    p_ours: ours,
    ...(eventAt ? { p_event_at: eventAt } : {}),
  });
  if (noted.error) {
    console.error("canceled retail refund was not recorded", paymentIntentId, noted.error);
    return false;
  }
  return true;
}

async function refundCanceledRetailOrder(
  paymentIntentId: string,
  kind: string,
  capturedCents: number | null,
): Promise<boolean> {
  let refund: CanceledRetailRefund;
  try {
    refund = await refundCanceledRetailCharge(
      (idempotencyKey) => stripe.refunds.create(
        {
          payment_intent: paymentIntentId,
          metadata: {
            rapidual_auto_refund: AUTO_REFUND_METADATA,
            rapidual_kind: refundKind(kind),
            rapidual_captured_cents: capturedCents == null ? "" : String(capturedCents),
          },
        },
        { idempotencyKey },
      ),
      paymentIntentId,
    );
  } catch (error) {
    if (isRefundPermissionError(error)) {
      const noted = await adminClient.rpc("note_refund_permission_error", { p_intent: paymentIntentId });
      if (noted.error) {
        console.error("refund permission error was not recorded", paymentIntentId, noted.error);
      }
      return false;
    }
    if (isChargeAlreadyRefunded(error)) {
      try {
        const listed = await stripe.refunds.list({ payment_intent: paymentIntentId, limit: 10 });
        const existing = existingCanceledRefund(listed.data);
        if (!existing) {
          await rememberRefund(paymentIntentId, null, "failed", "charge already refunded but no refund was found", kind, null, capturedCents, true);
          return false;
        }
        const full = existing.amount != null && capturedCents != null && existing.amount === capturedCents;
        return rememberRefund(
          paymentIntentId,
          existing.id,
          existing.status,
          null,
          kind,
          existing.amount,
          capturedCents,
          full,
        );
      } catch (lookupError) {
        console.error("existing refund lookup failed", paymentIntentId, lookupError);
        await rememberRefund(paymentIntentId, null, "failed", "could not look up the existing refund", kind, null, capturedCents, true);
        return false;
      }
    }
    const detail = error instanceof Error ? error.message : "refund failed";
    console.error("canceled retail refund failed", paymentIntentId, error);
    await rememberRefund(paymentIntentId, null, "failed", detail, kind, null, capturedCents, true);
    return false;
  }
  return rememberRefund(paymentIntentId, refund.id, refund.status, null, kind, refund.amount, capturedCents, true);
}

async function applyRefundEvent(eventType: string, object: unknown, eventCreated?: number): Promise<HandlerResult> {
  const refund = object && typeof object === "object" ? object as {
    id?: unknown;
    status?: unknown;
    payment_intent?: unknown;
    failure_reason?: unknown;
  } : {};
  const paymentIntentId = refundIntentId(refund.payment_intent);
  const refundId = typeof refund.id === "string" ? refund.id : null;
  if (!paymentIntentId || !refundId) return { ok: true, outcome: "ignored" };
  const eventStatus = typeof refund.status === "string" ? refund.status : null;
  let retrieved: {
    status?: string | null;
    amount?: number | null;
    metadata?: Record<string, string> | null;
    payment_intent?: unknown;
    failure_reason?: string | null;
  };
  try {
    retrieved = await stripe.refunds.retrieve(refundId);
  } catch (error) {
    console.error("refund retrieve failed", refundId, error);
    try {
      await adminClient.rpc("note_refund_retrieve_failure", {
        p_intent: paymentIntentId,
        p_refund: refundId,
        p_message: "refund retrieve failed",
      });
    } catch (recordError) {
      console.error("refund retrieve failure was not recorded", refundId, recordError);
    }
    return { ok: false, retry: true };
  }
  let captured: number | null = null;
  const metaCaptured = Number(retrieved.metadata?.rapidual_captured_cents);
  if (Number.isFinite(metaCaptured) && metaCaptured > 0) captured = metaCaptured;
  let kind = retrieved.metadata?.rapidual_kind ?? "";
  if (captured == null || (kind !== "bags" && kind !== "tip" && kind !== "cart")) {
    try {
      const intentId = refundIntentId(retrieved.payment_intent) ?? paymentIntentId;
      const payment = await stripe.paymentIntents.retrieve(intentId);
      if (captured == null) captured = payment.amount_received || payment.amount || null;
      if (kind !== "bags" && kind !== "tip" && kind !== "cart") kind = payment.metadata?.kind ?? "cart";
    } catch (error) {
      console.error("refund payment retrieve failed", paymentIntentId, error);
      try {
        await adminClient.rpc("note_refund_retrieve_failure", {
          p_intent: paymentIntentId,
          p_refund: refundId,
          p_message: "refund payment retrieve failed",
        });
      } catch (recordError) {
        console.error("refund payment retrieve failure was not recorded", refundId, recordError);
      }
      return { ok: false, retry: true };
    }
  }
  const decision = applyRetrievedRefund({
    eventStatus,
    retrieved: { ...retrieved, metadata: { ...retrieved.metadata, rapidual_kind: kind } },
    capturedCents: captured,
  });
  if (decision.retry) return { ok: false, retry: true };
  const detail = typeof retrieved.failure_reason === "string"
    ? retrieved.failure_reason
    : typeof refund.failure_reason === "string" ? refund.failure_reason : null;
  const noted = await rememberRefund(
    paymentIntentId,
    refundId,
    decision.status,
    detail,
    decision.kind,
    decision.amount,
    decision.captured,
    decision.ours,
    typeof eventCreated === "number" ? new Date(eventCreated * 1000).toISOString() : null,
  );
  if (!noted) return { ok: false, retry: true };
  return { ok: true, outcome: "settled" };
}

async function rejectCharge(
  eventId: string,
  eventType: string,
  view: { id: string; amount?: number; amountReceived?: number | null; currency?: string; customerId: string | null },
  orderKind: string,
  orderId: string | null,
  reason: string,
  expectedAmountCents: number | null,
): Promise<HandlerResult> {
  const input: ChargeRejectInput = {
    stripeEventId: eventId,
    eventType,
    paymentIntentId: view.id,
    orderId,
    orderKind,
    reason,
    expectedAmountCents,
    chargeAmountCents: typeof view.amount === "number" ? view.amount : null,
    amountReceivedCents: typeof view.amountReceived === "number" ? view.amountReceived : null,
    currency: view.currency ?? null,
    stripeCustomerId: view.customerId,
  };
  try {
    const args = chargeRejectArgs(input);
    const { data, error } = await adminClient.rpc("record_stripe_mismatch", args);
    if (rpcMeansMigrationMissing(error)) throw new MigrationNotAppliedError();
    if (error || !chargeRejectWasRecorded(data)) {
      console.error("stripe charge reject was not recorded", eventId);
      return acknowledgeChargeReject(false);
    }
    console.error("stripe charge rejected", eventId, args.p_reason);
    return acknowledgeChargeReject(true);
  } catch (error) {
    if (error instanceof MigrationNotAppliedError) throw error;
    console.error("stripe charge reject was not recorded", eventId);
    return acknowledgeChargeReject(false);
  }
}

async function markTipFailed(pi: { id: string; metadata?: Record<string, string> | null }): Promise<{ applied: boolean; retry: boolean }> {
  if (pi.metadata?.kind !== "tip") return { applied: false, retry: false };
  const orderId = (pi.metadata.order_id || "").trim();
  if (!orderId) return { applied: false, retry: false };
  const { error } = await adminClient.from("orders").update({ tip_status: "failed" })
    .eq("id", orderId)
    .eq("stripe_tip_payment_intent_id", pi.id)
    .eq("tip_status", "pending");
  if (error) return { applied: false, retry: true };
  return { applied: true, retry: false };
}

async function loadPushCard(paymentMethodId: string): Promise<{ brand: string; last4: string } | null> {
  if (!paymentMethodId) return null;
  try {
    const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
    const brand = pm.card?.brand ?? "";
    const last4 = pm.card?.last4 ?? "";
    if (!brand || !last4) return null;
    return { brand, last4 };
  } catch {
    return null;
  }
}

async function customerFor(userId: string): Promise<string | null> {
  const data = queryData(
    await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle(),
  );
  return (data?.stripe_customer_id as string | null) ?? null;
}

async function loadLaundry(orderId: string, kind: string): Promise<ExpectedOrderPayment | null> {
  const order = queryData(await adminClient.from("orders").select(
    "id, user_id, amount_cents, stripe_payment_intent_id, stripe_tip_payment_intent_id, pending_tip_cents, paid, tip_cents, tip_status",
  ).eq("id", orderId).maybeSingle());
  if (!order) return null;
  const stripeCustomerId = await customerFor(order.user_id as string);
  if (kind === "tip") {
    const pending = order.pending_tip_cents as number;
    const charged = order.tip_status === "charged" && (order.tip_cents as number) === pending && pending >= 50;
    return {
      orderId: order.id as string,
      userId: order.user_id as string,
      expectedAmountCents: pending,
      paymentIntentId: (order.stripe_tip_payment_intent_id as string | null) ?? null,
      stripeCustomerId,
      alreadySettled: charged,
    };
  }
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    expectedAmountCents: (order.amount_cents as number | null) ?? null,
    paymentIntentId: (order.stripe_payment_intent_id as string | null) ?? null,
    stripeCustomerId,
    alreadySettled: order.paid === true,
  };
}

async function loadRetail(orderId: string): Promise<(ExpectedOrderPayment & { status: string; blocked: boolean }) | null> {
  const order = queryData(await adminClient.from("retail_orders").select(
    "id, user_id, subtotal_cents, stripe_payment_intent_id, status",
  ).eq("id", orderId).maybeSingle());
  if (!order) return null;
  const status = order.status as string;
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    expectedAmountCents: order.subtotal_cents as number,
    paymentIntentId: (order.stripe_payment_intent_id as string | null) ?? null,
    stripeCustomerId: await customerFor(order.user_id as string),
    alreadySettled: status !== "pending_payment",
    status,
    blocked: status === "canceled",
  };
}

async function loadSetup(orderId: string) {
  const order = queryData(await adminClient.from("orders").select(
    "id, user_id, payment_status, paid",
  ).eq("id", orderId).maybeSingle());
  if (!order) return null;
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    stripeCustomerId: await customerFor(order.user_id as string),
    paymentStatus: order.payment_status as string,
    alreadyCharged: order.paid === true || order.payment_status === "charged",
  };
}
