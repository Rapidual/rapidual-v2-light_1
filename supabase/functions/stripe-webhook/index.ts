import {
  acknowledgeChargeReject,
  chargeRejectArgs,
  bagAckEnqueuesCountedPush,
  bagSettleNeedsMismatch,
  chargeRejectWasRecorded,
  type ChargeRejectInput,
} from "../../../packages/utils/src/chargeReject.ts";
import {
  applyRetrievedRefund,
  classifySucceededCharge,
  existingCanceledRefund,
  isChargeAlreadyRefunded,
  isRefundPermissionError,
  normalizeRefundStatus,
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
  laundrySetupMismatch,
  walletSetupRecordsMismatch,
} from "../../../packages/utils/src/webhookFailure.ts";
import {
  deliverStripeEvent,
  livemodeMatchesKey,
  parseStripeClaim,
  RetryableQueryError,
  type HandlerResult,
  type StripeEventOutcome,
} from "../../../packages/utils/src/stripeEvents.ts";
import { decideSetupIntent, type ExpectedOrderPayment } from "../../../packages/utils/src/billing.ts";
import {
  applyOrderRefundEvent,
  chargeViewFromStripe,
  type ChargeRefundIo,
} from "../../../packages/utils/src/chargeRefund.ts";
import { cardSaveKeepsPaymentStatus, countedChargeNotice, isLaundryAuthenticationFailure, LAUNDRY_AUTHENTICATION_FAILURE, stripeUnavailable } from "../../../packages/utils/src/charges.ts";
import { laundryCancelIdempotencyKey } from "../../../packages/utils/src/laundryLedger.ts";
import { settleAuthenticationFailure } from "../_shared/authenticationFailure.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { stripe, cryptoProvider, adminClient } from "../_shared/clients.ts";
import { recordRefundWebhook } from "../_shared/paymentLifecycle.ts";
import { chargeView, setupView, stripeIdOf } from "../_shared/stripeView.ts";
import { writeDown } from "../_shared/linkTips.ts";
import { linkTipDeps } from "../_shared/linkTipsLive.ts";
import { rateLimit } from "../_shared/rateLimit.ts";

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
  const limited = await rateLimit(req, "stripe-webhook");
  if (limited) return limited;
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
    const delivery = await deliverStripeEvent(event.id, event.type, stripeEventGate(), (lease) => applyEventLogged(event, lease));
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

async function applyEventLogged(event: { id: string; type: string; created?: number; data: { object: unknown } }, lease: string): Promise<HandlerResult> {
  try {
    return await applyEvent(event, lease);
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

async function applyEvent(event: { id: string; type: string; created?: number; data: { object: unknown } }, lease: string): Promise<HandlerResult> {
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
      const mismatch = laundrySetupMismatch(view.metadata, lease, null, null);
      return rejectCharge(
        event.id,
        "setup_intent.succeeded",
        view,
        "setup",
        mismatch?.orderId ?? null,
        mismatch?.reason ?? "Missing order id",
        null,
        mismatch?.lease ?? lease,
      );
    }
    const expected = await loadSetup(view.metadata.order_id);
    const decision = decideSetupIntent(view, expected);
    if (decision.action === "save" && expected) {
      const patch: { stripe_payment_method_id: string; payment_status?: "method_saved" } = {
        stripe_payment_method_id: decision.paymentMethodId,
      };
      // payment_needed and a 3DS hold stay until the PaymentIntent succeeds or the hold window expires.
      if (!cardSaveKeepsPaymentStatus(expected.paymentStatus)) patch.payment_status = "method_saved";
      const { error } = await adminClient.from("orders").update(patch)
        .eq("id", expected.orderId)
        .eq("user_id", expected.userId)
        .neq("payment_status", "charged")
        .neq("payment_status", "paid")
        .neq("payment_status", "partially_refunded")
        .neq("payment_status", "refunded");
      if (error) return { ok: false, retry: true };
      return { ok: true, outcome: "settled" };
    }
    const mismatch = laundrySetupMismatch(
      view.metadata,
      lease,
      expected?.orderId ?? view.metadata.order_id,
      decision.action === "reject" ? decision.reason : "Order not found",
    );
    return rejectCharge(
      event.id,
      "setup_intent.succeeded",
      view,
      "setup",
      mismatch?.orderId ?? null,
      mismatch?.reason ?? "Order not found",
      null,
      mismatch?.lease ?? lease,
    );
  }

  const onDemand = await applyJobEvent(event);
  if (onDemand) return onDemand;
  const shop = await applyShopEvent(event);
  if (shop) return shop;
  const linkTip = await applyLinkTipEvent(event);
  if (linkTip) return linkTip;

  if (event.type === "payment_intent.payment_failed" || event.type === "payment_intent.canceled") {
    const pi = event.data.object as {
      id: string;
      status?: string;
      metadata?: Record<string, string> | null;
      last_payment_error?: { code?: string | null } | null;
    };
    const kind = pi.metadata?.kind || "bags";
    if (kind === "tip") {
      const failed = await markTipFailed(pi);
      if (failed.retry) return { ok: false, retry: true };
      return { ok: failed.applied };
    }
    if (kind !== "bags") return { ok: false };
    if (
      event.type === "payment_intent.payment_failed"
      && isLaundryAuthenticationFailure({
        status: typeof pi.status === "string" ? pi.status : "requires_payment_method",
        errorCode: pi.last_payment_error?.code ?? null,
      })
    ) {
      const orderId = (pi.metadata?.order_id || "").trim();
      if (!orderId) {
        await recordBackendError("stripe-webhook", LAUNDRY_AUTHENTICATION_FAILURE, { intentId: pi.id, code: LAUNDRY_AUTHENTICATION_FAILURE });
        return { ok: false, retry: false };
      }
      const failed = await settleAuthenticationFailure({
        source: "stripe-webhook",
        orderId,
        intentId: pi.id,
        paymentId: paymentClaimId(pi.metadata),
        cancel: () => cancelBagIntent(pi.id),
        finishSucceeded: () => finishLaundryCharge(orderId, pi.id).then((ok) => ok ? null : "laundry charge was not finished"),
      });
      if (failed === "retry") return { ok: false, retry: true };
      return { ok: true };
    }
    const outcome = event.type === "payment_intent.canceled" ? "canceled" : "failed";
    const settled = await settleBag(pi, outcome);
    if (settled.retry) return { ok: false, retry: true };
    return { ok: settled.applied };
  }

  if (
    event.type === "refund.failed"
    || event.type === "refund.updated"
    || event.type === "charge.refund.updated"
  ) {
    const noted = await applyRefundEvent(event.type, event.data.object, event.created);
    if (!noted.ok) return noted;
    const paid = await applyPaidOrderRefund(event);
    if (!paid.ok) return paid;
    return recordRefundWebhook(event.id, event.type, event.data.object);
  }

  if (event.type === "charge.refunded") {
    const paid = await applyPaidOrderRefund(event);
    if (!paid.ok) return paid;
    return recordRefundWebhook(event.id, event.type, event.data.object);
  }

  if (event.type === "payment_intent.succeeded") {
    const pi = event.data.object as {
      id: string; amount: number; amount_received?: number | null; currency: string;
      customer: unknown; metadata?: Record<string, string> | null;
    };
    const view = chargeView(pi);
    const kind = (view.metadata.kind || "").trim();
    return settle(event.id, kind, view, lease);
  }

  return { ok: false, outcome: "ignored" };
}

/**
 * "Pick up now" payments: the hold, and the difference if WashHQ counts more bags.
 * Our own functions write these down too. The database ignores whichever is second.
 */
async function applyJobEvent(event: { id: string; type: string; data: { object: unknown } }): Promise<HandlerResult | null> {
  if (!event.type.startsWith("payment_intent.")) return null;
  const pi = event.data.object as {
    id: string; amount: number; amount_received?: number | null; payment_method?: unknown; metadata?: Record<string, string> | null;
  };
  const kind = pi.metadata?.kind;
  if (kind !== "job_hold" && kind !== "job_difference") return null;
  const failed = async (message: string): Promise<HandlerResult> => {
    await recordBackendError("stripe-webhook", message, { stripe_event_id: event.id, event_type: event.type, intentId: pi.id });
    return { ok: false, retry: true };
  };

  if (event.type === "payment_intent.amount_capturable_updated" && kind === "job_hold") {
    const { error } = await adminClient.rpc("job_hold_placed", {
      p_intent: pi.id, p_amount: pi.amount, p_method: stripeIdOf(pi.payment_method),
    });
    return error ? failed(error.message) : { ok: true, outcome: "settled" };
  }
  if (event.type === "payment_intent.succeeded") {
    const { data, error } = await adminClient.rpc("job_charge_captured", { p_intent: pi.id, p_captured: pi.amount_received ?? 0 });
    if (error) return failed(error.message);
    const orderId = isRecord(data) && typeof data.order_id === "string" ? data.order_id : null;
    if (orderId) {
      const { data: order } = await adminClient.from("orders").select("paid, stripe_payment_intent_id").eq("id", orderId).maybeSingle();
      // One receipt for the whole order, sent once it's all paid.
      if (order?.paid === true) {
        const push = await enqueueCountedCharge(orderId, typeof order.stripe_payment_intent_id === "string" ? order.stripe_payment_intent_id : pi.id);
        if (push.retry) return { ok: false, retry: true };
      }
    }
    return { ok: true, outcome: "settled" };
  }
  // A canceled hold or a declined card is written down by the function that asked for it.
  return { ok: true, outcome: "ignored" };
}

/** Store orders: the hold when they order, and the charge once the stores answer. Our own functions write these down too. */
async function applyShopEvent(event: { id: string; type: string; data: { object: unknown } }): Promise<HandlerResult | null> {
  if (!event.type.startsWith("payment_intent.")) return null;
  const pi = event.data.object as { id: string; amount: number; amount_received?: number | null; metadata?: Record<string, string> | null };
  if (pi.metadata?.kind !== "shop_hold") return null;
  const call = event.type === "payment_intent.amount_capturable_updated"
    ? adminClient.rpc("shop_hold_placed", { p_intent: pi.id, p_amount: pi.amount })
    : event.type === "payment_intent.succeeded" ? adminClient.rpc("shop_payment_captured", { p_intent: pi.id, p_captured: pi.amount_received ?? 0 }) : null;
  // A canceled hold or a declined card is written down by the function that asked for it.
  if (!call) return { ok: true, outcome: "ignored" };
  const { error } = await call;
  if (!error) return { ok: true, outcome: "settled" };
  await recordBackendError("stripe-webhook", error.message, { stripe_event_id: event.id, event_type: event.type, intentId: pi.id });
  return { ok: false, retry: true };
}

/** Tips from a tracking link. public-tracking writes these down too. This is for when it couldn't. Null when it isn't one. */
async function applyLinkTipEvent(event: { id: string; type: string; data: { object: unknown } }): Promise<HandlerResult | null> {
  const failed = async (message: string): Promise<HandlerResult> => {
    await recordBackendError("stripe-webhook", message, { stripe_event_id: event.id, event_type: event.type });
    return { ok: false, retry: true };
  };
  if (event.type.startsWith("payment_intent.")) {
    const pi = event.data.object as { id: string; status: string; amount: number; amount_received?: number | null; metadata?: Record<string, string> | null };
    if (pi.metadata?.kind !== "link_tip") return null;
    // Only money that moved is written from here. A no is written by whoever asked, and the bank's check can still be going on.
    if (event.type !== "payment_intent.succeeded") return { ok: true, outcome: "ignored" };
    try {
      const s = await writeDown(linkTipDeps, pi.metadata.tip_id ?? null, { id: pi.id, status: "succeeded", amount: pi.amount_received ?? pi.amount });
      return s.code === "unknown" ? failed("A tip was paid that we have no record of") : { ok: true, outcome: "settled" };
    } catch (e) { return failed(e instanceof Error ? e.message : "The tip wasn't written down"); }
  }
  if (event.type !== "charge.refunded" && event.type !== "refund.updated" && event.type !== "refund.failed") return null;
  const o = event.data.object as { payment_intent?: unknown; status?: unknown }, intent = stripeIdOf(o.payment_intent);
  if (!intent) return null;
  const ours = await adminClient.rpc("tracking_tip_refunded", { p_intent: intent, p_refunded: null });
  // Before 0140 is on, nothing is one of these.
  if (ours.error) return /PGRST202|42883/.test(ours.error.code ?? "") ? null : { ok: false, retry: true };
  if (ours.data !== true) return null;
  try {
    const whole = await stripe.paymentIntents.retrieve(intent, { expand: ["latest_charge"] }), charge = whole.latest_charge;
    await linkTipDeps.refunded(intent, charge && typeof charge === "object" ? charge.amount_refunded : 0);
    // It has to go back some other way, so somebody has to know.
    if (event.type === "refund.failed") await recordBackendError("stripe-webhook", "A tip refund didn't go through", { stripe_event_id: event.id, intentId: intent });
    return { ok: true, outcome: "settled" };
  } catch (e) { return failed(e instanceof Error ? e.message : "The refund wasn't written down"); }
}

/**
 * The day the driver is really booked to bring it back. Weekends and closed
 * dates move that stop, so the push reads it. The charge is already made, so a
 * failed read leaves the date out and never holds up the push.
 */
async function loadReturnDate(orderId: string): Promise<string | null> {
  const { data, error } = await adminClient.from("stops").select("service_date")
    .eq("order_id", orderId).eq("kind", "laundry_return").maybeSingle();
  if (error || typeof data?.service_date !== "string") return null;
  return data.service_date.slice(0, 10);
}

async function enqueueCountedCharge(
  orderId: string,
  intentId: string,
  row?: Record<string, unknown>,
): Promise<{ retry: boolean }> {
  const loaded = row ?? readRow(await adminClient.from("orders").select(
    "user_id, bag_count, estimated_bag_count, amount_cents, scheduled_for, stripe_payment_method_id",
  ).eq("id", orderId).maybeSingle()) ?? undefined;
  if (!loaded || typeof loaded.user_id !== "string" || typeof loaded.bag_count !== "number" || typeof loaded.amount_cents !== "number") {
    return { retry: false };
  }
  const card = await loadPushCard(typeof loaded.stripe_payment_method_id === "string" ? loaded.stripe_payment_method_id : "");
  const notice = countedChargeNotice({
    bagCount: loaded.bag_count,
    bookedBagCount: typeof loaded.estimated_bag_count === "number" ? loaded.estimated_bag_count : null,
    amountCents: loaded.amount_cents,
    brand: card?.brand ?? "",
    last4: card?.last4 ?? "",
    scheduledFor: typeof loaded.scheduled_for === "string" ? loaded.scheduled_for : "",
    returnOn: await loadReturnDate(orderId),
  });
  if (!notice) return { retry: false };
  const dedupeKey = `laundry:${orderId}:counted:${intentId}`;
  const queued = await adminClient.rpc("enqueue_customer_push", {
    p_user: loaded.user_id,
    p_dedupe: dedupeKey,
    p_title: notice.title,
    p_body: notice.body,
    p_url: `/orders/${orderId}`,
    p_event: null,
  });
  if (queued.error) {
    console.log(JSON.stringify({
      component: "stripe-webhook",
      event: "push_enqueue_failed",
      orderId,
      dedupeKey,
      message: queued.error.message,
    }));
    return { retry: true };
  }
  return { retry: false };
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
  lease: string,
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
      lease,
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
  if (classified.action === "already_settled") {
    if (kind === "bags" && orderId) {
      const cleared = await finishLaundryCharge(orderId, view.id);
      if (!cleared) return { ok: false, retry: true };
    }
    if (bagAckEnqueuesCountedPush({ kind, action: "already_settled" }) && orderId) {
      const push = await enqueueCountedCharge(orderId, view.id);
      if (push.retry) return { ok: false, retry: true };
    }
    return { ok: true, outcome: "settled" };
  }

  if (kind === "cart") {
    const retailStatus = expected && "status" in expected ? expected.status : undefined;
    if (retailStatus === "pending_payment" && expected) {
      const { error } = await adminClient.from("retail_orders")
        .update({ status: "paid", payment_status: "paid", stripe_payment_intent_id: view.id })
        .eq("id", expected.orderId)
        .eq("status", "pending_payment");
      if (error) return { ok: false, retry: true };
    }
    return { ok: true, outcome: "settled" };
  }

  if (!expected) return { ok: false, retry: true };

  if (kind === "bags") {
    const { data, error } = await adminClient.rpc("settle_bag_charge", {
      p_order: expected.orderId,
      p_intent: view.id,
      p_outcome: "succeeded",
      p_payment: paymentClaimId(view.metadata),
    });
    if (error) {
      await recordBackendError("stripe-webhook", error.message, { orderId: expected.orderId, intentId: view.id, outcome: "succeeded" });
      return { ok: false, retry: true };
    }
    const settled = isRecord(data) ? data : {};
    if (settled.already_settled === true) {
      if (bagAckEnqueuesCountedPush({ kind: "bags", alreadySettled: true })) {
        const push = await enqueueCountedCharge(expected.orderId, view.id);
        if (push.retry) return { ok: false, retry: true };
      }
      return { ok: true, outcome: "settled" };
    }
    if (bagSettleNeedsMismatch(settled)) {
      return rejectCharge(
        eventId,
        "payment_intent.succeeded",
        view,
        "bags",
        expected.orderId,
        "Laundry order missing for a succeeded charge",
        typeof expected.expectedAmountCents === "number" ? expected.expectedAmountCents : null,
        lease,
      );
    }
    if (settled.applied !== true) {
      await recordBackendError("stripe-webhook", typeof settled.reason === "string" ? settled.reason : "bag settlement was not applied", {
        orderId: expected.orderId,
        intentId: view.id,
        outcome: "succeeded",
      });
      return { ok: false, retry: true };
    }
    const cleared = await finishLaundryCharge(expected.orderId, view.id);
    if (!cleared) return { ok: false, retry: true };
    if (bagAckEnqueuesCountedPush({ kind: "bags", action: "settle" })) {
      const push = await enqueueCountedCharge(expected.orderId, view.id, settled);
      if (push.retry) return { ok: false, retry: true };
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

function stripeObjectId(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && "id" in value && typeof (value as { id: unknown }).id === "string") {
    const id = (value as { id: string }).id.trim();
    return id.length > 0 ? id : null;
  }
  return null;
}

function chargeRefundIo(): ChargeRefundIo {
  return {
    async retrieveCharge(id) {
      const charge = await stripe.charges.retrieve(id);
      const view = chargeViewFromStripe(charge);
      if (!view) throw new Error("charge retrieve returned no totals");
      return view;
    },
    async retrievePaymentIntent(id) {
      const intent = await stripe.paymentIntents.retrieve(id);
      return { id: intent.id, latestChargeId: stripeObjectId(intent.latest_charge) };
    },
    async retrieveRefund(id) {
      const refund = await stripe.refunds.retrieve(id);
      return {
        id: refund.id,
        paymentIntentId: stripeObjectId(refund.payment_intent),
        chargeId: stripeObjectId(refund.charge),
      };
    },
    async recordRefund(intent, amountRefunded, chargeAmount) {
      const { data, error } = await adminClient.rpc("record_order_refund", {
        p_intent: intent,
        p_amount_refunded: amountRefunded,
        p_charge_amount: chargeAmount,
      });
      if (error) throw new Error(error.message);
      const row = isRecord(data) ? data : {};
      const outcome = row.outcome;
      if (outcome !== "applied" && outcome !== "unknown" && outcome !== "over_refund" && outcome !== "illegal") {
        throw new Error("record_order_refund returned an unexpected outcome");
      }
      return {
        outcome,
        kind: typeof row.kind === "string" ? row.kind : undefined,
        orderId: typeof row.order_id === "string" ? row.order_id : undefined,
        amountRefunded: typeof row.amount_refunded === "number" ? row.amount_refunded : undefined,
        refundStatus: row.refund_status === "none" || row.refund_status === "partial" || row.refund_status === "full"
          ? row.refund_status
          : undefined,
        paymentStatus: typeof row.payment_status === "string" ? row.payment_status : undefined,
      };
    },
    async recordError(message, context) {
      console.error(message, context.stripe_event_id ?? "", context.intent_id ?? "");
      await recordBackendError("stripe-webhook", message, context);
    },
  };
}

async function applyPaidOrderRefund(event: { id: string; type: string; data: { object: unknown } }): Promise<HandlerResult> {
  const applied = await applyOrderRefundEvent(event.type, event.data.object, chargeRefundIo(), event.id);
  if (!applied.ok) return { ok: false, retry: true };
  return { ok: true, outcome: applied.outcome };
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
  // A bag count refund an admin sent. It has its own record.
  const ownRefund = retrieved.metadata?.rapidual_order_refund;
  if (ownRefund) {
    const { error } = await adminClient.rpc("finish_order_refund", {
      p_refund: ownRefund,
      p_attempt: Number(retrieved.metadata?.rapidual_attempt) || 1,
      p_status: normalizeRefundStatus(retrieved.status),
      p_stripe_id: refundId,
      p_failure: retrieved.failure_reason ?? null,
    });
    if (error) console.error("bag count refund was not recorded", refundId, error.message);
    return error ? { ok: false, retry: true } : { ok: true, outcome: "settled" };
  }
  const shopRefund = retrieved.metadata?.rapidual_shop_refund;
  if (shopRefund) {
    const status = normalizeRefundStatus(retrieved.status);
    const { error } = await adminClient.rpc("finish_shop_refund", {
      p_refund: shopRefund,
      p_attempt: Number(retrieved.metadata?.rapidual_attempt) || 1,
      p_status: status,
      p_stripe_id: refundId,
      p_failure: retrieved.failure_reason ?? null,
    });
    if (error) console.error("store order refund was not recorded", refundId, error.message);
    return error ? { ok: false, retry: true } : { ok: true, outcome: "settled" };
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
  lease: string,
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
    lease,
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

function readRow(result: unknown): Record<string, unknown> | null {
  const row = result as { data: unknown; error: { message: string } | null };
  if (row.error) throw new RetryableQueryError(row.error.message);
  if (!row.data || typeof row.data !== "object" || Array.isArray(row.data)) return null;
  return row.data as Record<string, unknown>;
}

function paymentClaimId(metadata: Record<string, string | undefined> | null | undefined): string | null {
  const id = (metadata?.payment_id || "").trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  return id;
}

async function cancelBagIntent(id: string): Promise<"canceled" | "succeeded" | "processing" | "open" | "failed"> {
  try {
    const canceled = await stripe.paymentIntents.cancel(id, {}, {
      idempotencyKey: laundryCancelIdempotencyKey(id),
    });
    if (canceled.status === "canceled") return "canceled";
    if (canceled.status === "succeeded") return "succeeded";
    if (canceled.status === "processing") return "processing";
  } catch (error) {
    if (stripeUnavailable(error)) throw error;
  }
  try {
    const current = await stripe.paymentIntents.retrieve(id);
    if (current.status === "succeeded") return "succeeded";
    if (current.status === "canceled") return "canceled";
    if (current.status === "processing") return "processing";
  } catch (error) {
    if (stripeUnavailable(error)) throw error;
    return "failed";
  }
  return "open";
}

async function finishLaundryCharge(orderId: string, intentId: string): Promise<boolean> {
  const finished = await adminClient.rpc("finish_laundry_charge", {
    p_order: orderId,
    p_intent: intentId,
  });
  if (finished.error) {
    await recordBackendError("stripe-webhook", finished.error.message, { orderId, intentId, step: "finish" });
    return false;
  }
  const applied = isRecord(finished.data) && finished.data.applied === true;
  if (!applied) {
    const reason = isRecord(finished.data) && typeof finished.data.reason === "string"
      ? finished.data.reason
      : "laundry charge was not finished";
    await recordBackendError("stripe-webhook", reason, { orderId, intentId, step: "finish" });
    return false;
  }
  return true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function settleBag(
  pi: { id: string; metadata?: Record<string, string> | null },
  outcome: "failed" | "canceled",
): Promise<{ applied: boolean; retry: boolean }> {
  const orderId = (pi.metadata?.order_id || "").trim();
  if (!orderId) {
    await recordBackendError("stripe-webhook", "bag terminal event missing order_id", { intentId: pi.id, outcome });
    return { applied: false, retry: false };
  }
  const { data, error } = await adminClient.rpc("settle_bag_charge", {
    p_order: orderId,
    p_intent: pi.id,
    p_outcome: outcome,
    p_payment: paymentClaimId(pi.metadata),
  });
  if (error) {
    await recordBackendError("stripe-webhook", error.message, { orderId, intentId: pi.id, outcome });
    return { applied: false, retry: true };
  }
  const settled = isRecord(data) ? data : {};
  if (settled.applied === true) return { applied: true, retry: false };
  const reason = typeof settled.reason === "string" ? settled.reason : "bag settlement was not applied";
  await recordBackendError("stripe-webhook", reason, { orderId, intentId: pi.id, outcome });
  return { applied: false, retry: false };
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
  const data = readRow(
    await adminClient.from("profiles").select("stripe_customer_id").eq("id", userId).maybeSingle(),
  ) as { stripe_customer_id: string | null } | null;
  return data?.stripe_customer_id ?? null;
}

async function loadLaundry(orderId: string, kind: string): Promise<ExpectedOrderPayment | null> {
  const order = readRow(await adminClient.from("orders").select(
    "id, user_id, amount_cents, stripe_payment_intent_id, stripe_tip_payment_intent_id, pending_tip_cents, paid, tip_cents, tip_status",
  ).eq("id", orderId).maybeSingle()) as {
    id: string;
    user_id: string;
    amount_cents: number | null;
    stripe_payment_intent_id: string | null;
    stripe_tip_payment_intent_id: string | null;
    pending_tip_cents: number;
    paid: boolean;
    tip_cents: number;
    tip_status: string;
  } | null;
  if (!order) return null;
  const stripeCustomerId = await customerFor(order.user_id);
  if (kind === "tip") {
    const pending = order.pending_tip_cents;
    const charged = order.tip_status === "charged" && order.tip_cents === pending && pending >= 50;
    return {
      orderId: order.id,
      userId: order.user_id,
      expectedAmountCents: pending,
      paymentIntentId: order.stripe_tip_payment_intent_id,
      stripeCustomerId,
      alreadySettled: charged,
    };
  }
  return {
    orderId: order.id,
    userId: order.user_id,
    expectedAmountCents: order.amount_cents,
    paymentIntentId: order.stripe_payment_intent_id,
    stripeCustomerId,
    alreadySettled: order.paid === true,
  };
}

async function loadRetail(orderId: string): Promise<(ExpectedOrderPayment & { status: string; blocked: boolean }) | null> {
  const order = readRow(await adminClient.from("retail_orders").select(
    "id, user_id, subtotal_cents, stripe_payment_intent_id, status",
  ).eq("id", orderId).maybeSingle()) as {
    id: string;
    user_id: string;
    subtotal_cents: number;
    stripe_payment_intent_id: string | null;
    status: string;
  } | null;
  if (!order) return null;
  const status = order.status;
  return {
    orderId: order.id,
    userId: order.user_id,
    expectedAmountCents: order.subtotal_cents,
    paymentIntentId: order.stripe_payment_intent_id,
    stripeCustomerId: await customerFor(order.user_id),
    alreadySettled: status !== "pending_payment",
    status,
    blocked: status === "canceled",
  };
}

async function loadSetup(orderId: string) {
  const order = readRow(await adminClient.from("orders").select(
    "id, user_id, payment_status, paid",
  ).eq("id", orderId).maybeSingle()) as {
    id: string;
    user_id: string;
    payment_status: string;
    paid: boolean;
  } | null;
  if (!order) return null;
  return {
    orderId: order.id as string,
    userId: order.user_id as string,
    stripeCustomerId: await customerFor(order.user_id as string),
    paymentStatus: order.payment_status as string,
    alreadyCharged: order.paid === true || order.payment_status === "charged" || order.payment_status === "paid",
  };
}
