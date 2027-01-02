import { applyChargeFailure, laundryChargeIdempotencyKey, quoteLaundryCharge, secretsEqual } from "../../../packages/utils/src/billing.ts";
import { confirmFailureResult, isLaundryAuthenticationFailure, LAUNDRY_AUTHENTICATION_FAILURE, laundryClientHold, laundryRetryAuthenticationBody, openLaundryAuthentication, parseLaundryRetryBody, payOrderIfCancelSucceeded, planAfterReleasedClaim, planLaundryRetry, readLaundryChargeGate, readPaymentIntentSnapshot, resumeOwnerLaundry3ds, runAuthenticationRetry, shouldReconfirmLaundry3ds, stripeUnavailable, sweepPaymentIntent, type LaundryChargeGate, type LaundryStripeClient } from "../../../packages/utils/src/charges.ts";
import { settleAuthenticationFailure } from "../_shared/authenticationFailure.ts";
import { holdsEnabledForOrderCustomer } from "../_shared/holds.ts";
import {
  createIntentForClaim,
  decideClaimedExit,
  laundryCancelIdempotencyKey,
  laundryConfirmIdempotencyKey,
  resolveInFlightClaim,
} from "../../../packages/utils/src/laundryLedger.ts";
import { stripe, userClient, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { checkoutIntegrityOn } from "../_shared/checkoutIntegrity.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { holdLaundryAuthentication, intentIdFromStripeError, logPayment, transitionLaundryPayment } from "../_shared/ledger.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";
import { collectOnDemand, isOnDemand } from "../_shared/jobPayments.ts";
import { refuseIfCardBlocked, withGuardRecovery } from "../_shared/paymentGuard.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// Customer retry after updating the card, and the scheduled retry batch.
// The idempotency key is the order plus the claimed payment row, not the card.
// The open PaymentIntent is cancelled before a new one is created.
// prepare_laundry_charge locks the row and refuses when paid is already true,
// so two PaymentIntents cannot both succeed for one counted order.
//
// The cron caller sends x-retry-secret. That value is LAUNDRY_RETRY_SECRET on
// the function and the secret column in private.laundry_retry. It is not in git.
async function handleRetryRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const limited = await rateLimit(req, "stripe-retry-laundry");
  if (limited) return limited;
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);
    const body = await readJson(req);
    const batch = secretsEqual(req.headers.get("x-retry-secret"), Deno.env.get("LAUNDRY_RETRY_SECRET"));

    if (body.sweepStuck === true) {
      if (!batch) return json({ ok: false, message: "Not authenticated" }, 401);
      const swept = await sweepStuckPayments();
      if (swept.failures.length > 0) {
        return json({
          ok: false,
          claimed: swept.claimed,
          failed: swept.failures.length,
          message: swept.failures[0],
        }, 500);
      }
      return json({ ok: true, claimed: swept.claimed, settled: swept.settled });
    }

    if (body.runDue === true) {
      if (!batch) return json({ ok: false, message: "Not authenticated" }, 401);
      const batchResult = await runDueRetries();
      if (batchResult.failures.length > 0) {
        return json({
          ok: false,
          claimed: batchResult.claimed,
          failed: batchResult.failures.length,
          message: batchResult.failures[0],
        }, 500);
      }
      return json({ ok: true, claimed: batchResult.claimed });
    }

    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    if (!orderId) return json({ ok: false, message: "Missing orderId" }, 400);

    let userId: string | null = null;
    if (!batch) {
      const { data: { user } } = await userClient(req).auth.getUser();
      if (!user) return json({ ok: false, message: "Not authenticated" }, 401);
      userId = user.id;
    }

    const result = await retryOrder(orderId, userId, body.cardUpdated === true);
    const answer = result.body && typeof result.body === "object" ? result.body as Record<string, unknown> : null;
    if (!answer) return json(result.body, result.status);
    const code = typeof answer.code === "string" ? answer.code : "";
    const piStatus = code === "authentication_required" ? "requires_action" : code === "payment_needed" ? "requires_payment_method" : "succeeded";
    return json(await withGuardRecovery(answer, piStatus), result.status);
  } catch (e) {
    caught(req, e);
    const message = e instanceof Error ? e.message : "Error";
    if (!message.startsWith("failure was not recorded:")) {
      try {
        await recordBackendError("stripe-retry-laundry", message, {});
      } catch {
        logPayment("stripe-retry-laundry", "backend_error_record_failed", {});
      }
    }
    return json({ ok: false, message }, 500);
  }
}

if ((import.meta as { main?: boolean }).main === true) {
  serve("stripe-retry-laundry", handleRetryRequest);
}

async function sweepStuckPayments(): Promise<{ claimed: number; settled: number; failures: string[] }> {
  const failures: string[] = [];
  let claimed = 0;
  let settled = 0;
  const { data, error } = await adminClient.rpc("claim_stuck_laundry_payments");
  if (error) {
    failures.push(error.message);
    await recordBackendError("stripe-retry-laundry", error.message, { step: "sweep_claim" });
    return { claimed, settled, failures };
  }
  const payload = data && typeof data === "object" ? data as { acquired?: boolean; rows?: unknown } : {};
  if (payload.acquired !== true) return { claimed, settled, failures };
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  for (const raw of rows) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as { order_id?: unknown; payment_id?: unknown; intent_id?: unknown };
    const orderId = typeof row.order_id === "string" ? row.order_id : "";
    const paymentId = typeof row.payment_id === "string" ? row.payment_id : null;
    const intentId = typeof row.intent_id === "string" ? row.intent_id : "";
    if (!orderId) continue;
    claimed += 1;
    try {
      if (!intentId) {
        const released = await adminClient.rpc("release_stuck_laundry_payment", {
          p_order: orderId,
          p_payment: paymentId,
          p_reason: "no_intent",
        });
        if (released.error) throw new Error(released.error.message);
        settled += 1;
        continue;
      }
      const pi = await stripe.paymentIntents.retrieve(intentId);
      const lastCode = pi.last_payment_error && typeof pi.last_payment_error === "object"
        ? (pi.last_payment_error as { code?: string }).code ?? null
        : null;
      const holdExpired = paymentId ? await authenticationHoldExpired(paymentId) : false;
      if (isLaundryAuthenticationFailure({ status: pi.status, errorCode: lastCode })) {
        const failed = await settleAuthenticationFailure({
          source: "stripe-retry-laundry",
          orderId,
          intentId,
          paymentId,
          cancel: () => cancelIfOpen(intentId),
          finishSucceeded: () => finishLaundryCharge(orderId, intentId),
        });
        if (failed === "retry") {
          failures.push(LAUNDRY_AUTHENTICATION_FAILURE);
          continue;
        }
        settled += 1;
        continue;
      }
      const { data: customer } = await adminClient.from("orders").select("user_id").eq("id", orderId).maybeSingle();
      const holdsEnabled = await holdsEnabledForOrderCustomer(
        typeof customer?.user_id === "string" ? customer.user_id : null,
      );
      const outcome = sweepPaymentIntent({
        status: pi.status,
        attempted: pi.last_payment_error != null,
        errorCode: lastCode,
        authenticationHoldExpired: holdExpired,
        holdsEnabled,
      });
      if (outcome === "skip") continue;
      if (outcome === "payment_needed" || outcome === "expire_authentication") {
        if (outcome === "expire_authentication" || outcome === "payment_needed") {
          await cancelIfOpen(intentId);
        }
        const released = await adminClient.rpc("release_stuck_laundry_payment", {
          p_order: orderId,
          p_payment: paymentId,
          p_reason: outcome,
        });
        if (released.error) throw new Error(released.error.message);
        settled += 1;
        continue;
      }
      if (outcome === "authentication_required") {
        const owner = await adminClient.from("orders").select("user_id").eq("id", orderId).maybeSingle();
        const userId = typeof owner.data?.user_id === "string" ? owner.data.user_id : "";
        if (!userId) throw new Error("stuck laundry order has no customer");
        await holdLaundryAuthentication({ orderId, userId, intentId });
        continue;
      }
      const settledRow = await adminClient.rpc("settle_bag_charge", {
        p_order: orderId,
        p_intent: intentId,
        p_outcome: outcome,
        p_payment: paymentId,
      });
      if (settledRow.error) throw new Error(settledRow.error.message);
      const body = settledRow.data && typeof settledRow.data === "object"
        ? settledRow.data as { applied?: unknown; already_settled?: unknown; reason?: unknown }
        : {};
      if (body.applied !== true && body.already_settled !== true) {
        throw new Error(typeof body.reason === "string" ? body.reason : "sweep settlement was not applied");
      }
      settled += 1;
    } catch (e) {
      const message = e instanceof Error ? e.message : "sweep failed";
      failures.push(message);
      await recordBackendError("stripe-retry-laundry", message, {
        orderId,
        paymentId: paymentId ?? "",
        intentId,
        step: "sweep",
      });
    }
  }
  return { claimed, settled, failures };
}

async function runDueRetries(): Promise<{ claimed: number; failures: string[] }> {
  const failures: string[] = [];
  let claimed = 0;
  for (let i = 0; i < 50; i += 1) {
    const { data, error } = await adminClient.rpc("claim_due_laundry_retry", {
      p_now: new Date().toISOString(),
      p_caller: "commit-after-attempt",
    });
    if (error) {
      failures.push(error.message);
      await recordBackendError("stripe-retry-laundry", error.message, { step: "claim_due" });
      break;
    }
    const row = readClaim(data);
    if (!row) break;
    claimed += 1;
    try {
      const result = await retryOrder(row.orderId, null, false);
      if (result.attempted) {
        const committed = await adminClient.rpc("commit_laundry_retry_attempt", { p_order: row.orderId });
        if (committed.error) {
          failures.push(committed.error.message);
          await recordBackendError("stripe-retry-laundry", committed.error.message, { orderId: row.orderId, step: "commit" });
        }
      } else {
        const released = await adminClient.rpc("release_laundry_retry_lease", { p_order: row.orderId });
        if (released.error) {
          failures.push(released.error.message);
          await recordBackendError("stripe-retry-laundry", released.error.message, { orderId: row.orderId, step: "release" });
        }
      }
      if (result.status >= 500) {
        const message = typeof result.body.message === "string" ? result.body.message : `retry failed (${result.status})`;
        failures.push(message);
        await recordBackendError("stripe-retry-laundry", message, { orderId: row.orderId, status: String(result.status) });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "retry failed";
      failures.push(message);
      await recordBackendError("stripe-retry-laundry", message, { orderId: row.orderId, step: "retry" });
      await adminClient.rpc("release_laundry_retry_lease", { p_order: row.orderId });
    }
  }
  return { claimed, failures };
}

export async function retryOrder(
  orderId: string,
  userId: string | null,
  cardUpdated: boolean,
): Promise<{ status: number; body: Record<string, unknown>; attempted: boolean }> {
  let query = adminClient.from("orders").select(
    "id, user_id, rush, promo_code, payment_status, stripe_payment_method_id, paid, amount_cents, stripe_payment_intent_id, bag_count, counted_at",
  ).eq("id", orderId);
  if (userId) query = query.eq("user_id", userId);
  const { data: order } = await query.maybeSingle();
  if (!order) return { status: 404, body: { ok: false, message: "Order not found" }, attempted: false };
  if (order.paid === true || order.payment_status === "charged" || order.payment_status === "paid") {
    const paidIntent = order.stripe_payment_intent_id as string | null;
    if (paidIntent) {
      const problem = await finishLaundryCharge(order.id as string, paidIntent);
      if (problem) {
        await recordBackendError("stripe-retry-laundry", problem, { orderId, intentId: paidIntent, step: "finish" });
        return { status: 500, body: { ok: false, message: "The charge could not be finished. It is safe to retry." }, attempted: false };
      }
    }
    return { status: 200, body: { ok: true, alreadyCharged: true, message: "This order is already paid." }, attempted: false };
  }
  const blocked = await refuseIfCardBlocked(order.user_id as string);
  if (blocked) return { status: 429, body: { ok: false, code: blocked.code, message: blocked.message }, attempted: false };
  const waiting = order.payment_status === "payment_needed" || order.payment_status === "authentication_required";
  if (!waiting || !order.counted_at || !order.stripe_payment_method_id) {
    return { status: 409, body: { ok: false, message: "This order is not waiting on a card." }, attempted: false };
  }
  // A "Pick up now" order owes only what its hold didn't cover.
  if (await isOnDemand(orderId)) {
    const onDemand = await collectOnDemand(orderId, null);
    if (onDemand.outcome === "paid") return { status: 200, body: { ok: true, amountCents: onDemand.amountCents }, attempted: true };
    if (onDemand.outcome === "pending") return { status: 200, body: { ok: true, pending: true }, attempted: true };
    return {
      status: 402,
      body: { ok: false, code: "payment_needed", message: "Your card was not charged. Update it and try again.", ...(onDemand.outcome === "payment_needed" ? { amountCents: onDemand.dueCents } : {}) },
      attempted: true,
    };
  }
  const holdsEnabled = await holdsEnabledForOrderCustomer(order.user_id as string);
  let protectHold = holdsEnabled;
  const amountCents = order.amount_cents as number;
  const count = order.bag_count as number;
  if (!Number.isInteger(amountCents) || !Number.isInteger(count)) {
    return { status: 409, body: { ok: false, message: "This order has no counted charge." }, attempted: false };
  }
  if (await checkoutIntegrityOn()) {
    const fresh = quoteLaundryCharge(count, (order.promo_code as string | null) ?? null);
    if (fresh.amountCents !== amountCents) {
      return { status: 409, body: { ok: false, code: "price_mismatch", message: "The counted charge does not match the server price." }, attempted: false };
    }
  }

  const { data: profile } = await adminClient.from("profiles").select("stripe_customer_id").eq("id", order.user_id as string).maybeSingle();
  const customerId = (profile?.stripe_customer_id as string | null) ?? null;
  if (!customerId) return { status: 409, body: { ok: false, message: "Customer has no Stripe profile" }, attempted: false };
  const paymentMethodId = order.stripe_payment_method_id as string;
  const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
  if (stripeIdOf(pm.customer) !== customerId) {
    return { status: 409, body: { ok: false, message: "Saved card does not belong to this customer" }, attempted: false };
  }

  let existing: { id: string; status: string; amount: number; errorCode: string | null; clientSecret: string | null } | null = null;
  const storedId = order.stripe_payment_intent_id as string | null;
  if (storedId) {
    const loaded = readPaymentIntentSnapshot(await stripe.paymentIntents.retrieve(storedId));
    existing = {
      id: loaded.id,
      status: loaded.status,
      amount: loaded.amount,
      errorCode: loaded.lastErrorCode,
      clientSecret: loaded.clientSecret,
    };
  }
  if (existing && openLaundryAuthentication({
    holdsEnabled,
    status: existing.status,
    errorCode: existing.errorCode,
  })) {
    const held = existing;
    const expired = await intentHoldExpired(held.id);
    if (!expired && shouldReconfirmLaundry3ds({
      holdsEnabled,
      ownsOrder: userId !== null,
      status: existing.status,
      errorCode: existing.errorCode,
    })) {
      const resumed = await resumeOwnerLaundry3ds({
        holdsEnabled,
        ownsOrder: true,
        paymentIntentId: existing.id,
        paymentMethodId,
        retrieve: () => retrieveFreshIntent(held.id),
        claim: () => claim3dsConfirm(order.id as string, held.id),
        confirm: (args) => confirmOnSession(args.paymentIntentId, args.paymentMethodId, args.idempotencyKey),
      });
      if (resumed.action === "finish") {
        const problem = await finishLaundryCharge(order.id as string, resumed.paymentIntentId);
        if (problem) {
          await recordBackendError("stripe-retry-laundry", problem, { orderId, intentId: resumed.paymentIntentId, step: "finish" });
          return { status: 500, body: { ok: false, message: "The charge could not be finished. It is safe to retry." }, attempted: false };
        }
        return { status: 200, body: { ok: true, status: resumed.status, paymentIntentId: resumed.paymentIntentId }, attempted: false };
      }
      if (resumed.action === "authentication_failed") {
        return authenticationFailureResponse(order.id as string, resumed.paymentIntentId, null);
      }
      if (resumed.action === "authentication_required") {
        await holdLaundryAuthentication({
          orderId: order.id as string,
          userId: order.user_id as string,
          intentId: held.id,
        });
        return authenticationHoldResponse(held.id, resumed.clientSecret, true);
      }
      if (resumed.action === "in_progress") {
        return { status: 409, body: laundryClientHold("payment_in_progress"), attempted: false };
      }
      return { status: 503, body: { ...laundryClientHold("payment_provider_unavailable"), message: "The card verification could not be started. It is safe to retry." }, attempted: false };
    }
    if (!expired) {
      await holdLaundryAuthentication({
        orderId: order.id as string,
        userId: order.user_id as string,
        intentId: held.id,
      });
      return authenticationHoldResponse(held.id, held.clientSecret, false);
    }
    protectHold = false;
  }
  const lastFailureReason = await readOrderFailureReason(order.id as string);
  const liveFailed = existing != null && isLaundryAuthenticationFailure({
    status: existing.status,
    errorCode: existing.errorCode,
  });
  if (liveFailed || lastFailureReason === LAUNDRY_AUTHENTICATION_FAILURE) {
    if (!holdsEnabled) {
      if (liveFailed && existing) {
        return authenticationFailureResponse(order.id as string, existing.id, null);
      }
      return {
        status: 402,
        body: {
          ok: false,
          code: "payment_needed",
          message: "The bank did not verify this card. You can try another card.",
        },
        attempted: true,
      };
    }
    const live = existing;
    const outcome = await runAuthenticationRetry({
      stripe: stripe as unknown as LaundryStripeClient,
      ownerRetry: userId !== null,
      orderId: order.id as string,
      paymentMethodId,
      amountCents,
      customerId,
      userId: (order.user_id as string) ?? "",
      bagCount: count,
      live: live ? { id: live.id, status: live.status, errorCode: live.errorCode } : null,
      lastFailureReason,
      rereadFailure: () => readOrderFailureReason(order.id as string),
      decline: async (intentId) => {
        const declined = await authenticationFailureResponse(order.id as string, intentId, null);
        return declined.status === 402 ? null : declined;
      },
      claimPayment: () => claimOnSessionRetry(order.id as string, amountCents, count),
      recordStripe5xx: async (message) => {
        await recordBackendError("stripe-retry-laundry", message, {
          orderId: order.id as string,
          code: "stripe_5xx",
        });
      },
      logStripe: (message) => {
        logPayment("stripe-retry-laundry", "stripe_decline", { orderId: order.id as string, message });
      },
    });
    if (outcome.intentId && outcome.paymentId && outcome.status === 200 && outcome.token) {
      await attachLaundryPayment(outcome.paymentId, outcome.intentId);
      const committed = await commitCharge(order.id as string, outcome.token, outcome.intentId);
      if (!committed?.allowed) {
        await releaseCharge(order.id as string, outcome.token);
        return { status: 409, body: laundryClientHold("payment_in_progress"), attempted: false };
      }
      await holdLaundryAuthentication({
        orderId: order.id as string,
        userId: order.user_id as string,
        intentId: outcome.intentId,
      });
      return { status: outcome.status, body: outcome.body, attempted: outcome.attempted };
    }
    if (outcome.status === 503) {
      let intentId = outcome.intentId;
      if (!intentId && outcome.paymentId) {
        intentId = await replayCreatedIntent(order.id as string, outcome.paymentId, amountCents, count, customerId, paymentMethodId, order.user_id as string);
      }
      if (intentId && outcome.paymentId && outcome.token) {
        await attachLaundryPayment(outcome.paymentId, intentId);
        await commitCharge(order.id as string, outcome.token, intentId);
      }
      if (outcome.paymentId) await transitionLaundryPayment(outcome.paymentId, "processing", "stripe_5xx");
      if (outcome.token) await releaseCharge(order.id as string, outcome.token);
      return { status: outcome.status, body: outcome.body, attempted: outcome.attempted };
    }
    if (outcome.status === 402 && outcome.paymentId && outcome.intentId) {
      await attachLaundryPayment(outcome.paymentId, outcome.intentId);
      await adminClient.from("orders").update({ payment_status: "payment_needed" }).eq("id", order.id);
      await transitionLaundryPayment(outcome.paymentId, "failed", "card_declined");
      await enqueuePaymentNeeded(order.id as string, order.user_id as string, amountCents);
    }
    if (outcome.token) await releaseCharge(order.id as string, outcome.token);
    return { status: outcome.status, body: outcome.body, attempted: outcome.attempted };
  }
  const quote = quoteLaundryCharge(count, (order.promo_code as string | null) ?? null);
  let plan = planLaundryRetry({
    orderId: order.id as string,
    bagCount: count,
    amountCents,
    promoCode: quote.promoCode,
    paymentMethodId,
    rush: order.rush === true,
    storedBagCount: count,
    paid: false,
    existing,
    cardUpdated,
    holdsEnabled: protectHold,
    holdExpired: !protectHold,
  });
  if (plan.action === "already_charged" || plan.action === "pending") {
    if (plan.action === "already_charged" && plan.paymentIntentId) {
      const problem = await finishLaundryCharge(order.id as string, plan.paymentIntentId);
      if (problem) {
        await recordBackendError("stripe-retry-laundry", problem, { orderId, intentId: plan.paymentIntentId, step: "finish" });
        return { status: 500, body: { ok: false, message: "The charge could not be finished. It is safe to retry." }, attempted: false };
      }
    }
    return { status: 200, body: { ok: true, alreadyCharged: plan.action === "already_charged", paymentIntentId: plan.paymentIntentId }, attempted: false };
  }
  if (plan.action === "needs_authentication") {
    await holdLaundryAuthentication({
      orderId: order.id as string,
      userId: order.user_id as string,
      intentId: plan.paymentIntentId,
    });
    return authenticationHoldResponse(plan.paymentIntentId, existing?.clientSecret ?? null, userId !== null);
  }
  if (plan.action === "reject_recount") return { status: 409, body: { ok: false, message: plan.message }, attempted: false };

  let claim = await claimLaundryPayment(order.id as string, amountCents, count);
  if (!claim) {
    await recordBackendError("stripe-retry-laundry", "Could not claim the charge", { orderId });
    return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: false };
  }
  if (claim.action === "missing") return { status: 404, body: { ok: false, message: "Order not found" }, attempted: false };
  if (claim.action === "already_paid") {
    return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: claim.paymentIntentId, message: "This order is already paid." }, attempted: false };
  }
  if (claim.action === "in_flight") {
    const resolved = await resolveInFlightClaim({
      paymentId: claim.paymentId,
      paymentIntentId: claim.paymentIntentId,
      loadIntent: async (id) => {
        const loaded = await stripe.paymentIntents.retrieve(id);
        return { status: loaded.status };
      },
      cancelIntent: cancelIfOpen,
      transition: transitionLaundryPayment,
      holdsEnabled: protectHold,
    });
    if (resolved.action === "needs_authentication" && claim.paymentIntentId) {
      return authenticationHoldResponse(claim.paymentIntentId, null, userId !== null);
    }
    if (resolved.action === "already_paid") {
      const paid = await payOrderIfCancelSucceeded({
        cancelResult: "succeeded",
        finish: () => finishLaundryCharge(order.id as string, resolved.paymentIntentId),
      });
      if (paid === "finish_failed") {
        await recordBackendError("stripe-retry-laundry", "laundry charge was not finished", { orderId, intentId: resolved.paymentIntentId, step: "finish" });
        return { status: 500, body: { ok: false, message: "The charge could not be finished. It is safe to retry." }, attempted: false };
      }
      return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: resolved.paymentIntentId, message: "This order is already paid." }, attempted: false };
    }
    if (resolved.action === "pending") {
      return { status: 200, body: { ok: true, pending: true, paymentIntentId: resolved.paymentIntentId }, attempted: false };
    }
    if (resolved.action === "released") {
      plan = planAfterReleasedClaim(plan);
      claim = await claimLaundryPayment(order.id as string, amountCents, count);
    }
    if (!claim || claim.action !== "claimed" || !claim.paymentId) {
      return { status: 409, body: { ...laundryClientHold("payment_in_progress"), paymentIntentId: claim?.paymentIntentId ?? null }, attempted: false };
    }
  }
  if (!claim.paymentId) {
    await recordBackendError("stripe-retry-laundry", "Could not claim the charge", { orderId });
    return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: false };
  }

  const paymentId = claim.paymentId;
  let intentId = "";
  let token: string | null = null;
  let disposition: "open" | "closed" = "open";
  let attempted = false;
  const close = async (status: "processing" | "succeeded" | "failed" | "canceled", reason: string) => {
    if (disposition !== "open") return;
    await transitionLaundryPayment(paymentId, status, reason);
    disposition = "closed";
  };

  try {
    const gate = await prepareCharge(order.id as string);
    if ("error" in gate) {
      await close("canceled", "prepare_failed");
      await recordBackendError("stripe-retry-laundry", gate.error, { orderId, paymentId });
      return { status: 503, body: { ...laundryClientHold("payment_provider_unavailable"), message: "The charge could not be started. It is safe to retry." }, attempted: false };
    }
    token = gate.token;
    if (!gate.allowed) {
      await close("canceled", gate.reason || "not_allowed");
      if (gate.reason === "already_paid") {
        return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: gate.paymentIntentId, message: "This order is already paid." }, attempted: false };
      }
      return { status: 409, body: laundryClientHold("payment_in_progress"), attempted: false };
    }
    if (plan.action === "confirm_existing") {
      intentId = plan.paymentIntentId;
    } else if (plan.action === "create") {
      const cancelId = plan.cancelPaymentIntentId ?? gate.cancelIntentId;
      if (cancelId) {
        const canceled = await cancelIfOpen(cancelId);
        const paidNow = await payOrderIfCancelSucceeded({
          cancelResult: canceled,
          finish: () => finishLaundryCharge(order.id as string, cancelId),
        });
        if (paidNow === "paid") {
          await close("canceled", "previous_intent_succeeded");
          return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: cancelId, message: "This order is already paid." }, attempted: false };
        }
        if (paidNow === "finish_failed") {
          await close("canceled", "previous_intent_succeeded");
          await recordBackendError("stripe-retry-laundry", "laundry charge was not finished", { orderId, intentId: cancelId, step: "finish" });
          return { status: 500, body: { ok: false, message: "The charge could not be finished. It is safe to retry." }, attempted: false };
        }
        if (paidNow === "pending") {
          await close("canceled", "previous_intent_processing");
          return { status: 200, body: { ok: true, pending: true, paymentIntentId: cancelId }, attempted: false };
        }
        if (canceled !== "canceled") {
          await close("canceled", "previous_intent_open");
          return { status: 409, body: laundryClientHold("previous_charge_open"), attempted: false };
        }
      }
      try {
        const created = await createIntentForClaim({
          claim: { action: "claimed", paymentId },
          orderId: order.id as string,
          create: async (idempotencyKey) => {
            const pi = await stripe.paymentIntents.create({
              amount: amountCents,
              currency: "usd",
              customer: customerId,
              payment_method: paymentMethodId,
              payment_method_types: ["card"],
              metadata: {
                kind: "bags",
                order_id: order.id as string,
                user_id: order.user_id as string,
                payment_id: paymentId,
                bags: String(count),
                amount_cents: String(amountCents),
              },
              description: `Rapidual laundry · ${count} bag(s)`,
            }, { idempotencyKey });
            return { id: pi.id };
          },
        });
        intentId = created.id ?? "";
      } catch (e) {
        intentId = intentIdFromStripeError(e) ?? "";
        if (!intentId) {
          const decision = decideClaimedExit({ intentId: null, intentStatus: null, createUncertain: true, holdsEnabled: protectHold });
          await close(decision.status, decision.reason);
          await recordBackendError("stripe-retry-laundry", e instanceof Error ? e.message : "create failed", { orderId, paymentId });
          return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: false };
        }
      }
    } else {
      await close("canceled", "unexpected_plan");
      await recordBackendError("stripe-retry-laundry", "unexpected plan after claim", { orderId, paymentId });
      return { status: 500, body: { ok: false, message: "Could not claim the charge" }, attempted: false };
    }

    await attachLaundryPayment(paymentId, intentId);
    const committed = await commitCharge(order.id as string, token, intentId);
    if (!committed?.allowed) {
      const current = await stripe.paymentIntents.retrieve(intentId).catch(() => null);
      const decision = decideClaimedExit({ intentId, intentStatus: current?.status ?? null, holdsEnabled: protectHold });
      if (decision.cancelIntent) await cancelIfOpen(intentId);
      await close(decision.status, decision.reason);
      if (committed?.reason === "already_paid" || decision.status === "succeeded") {
        return { status: 200, body: { ok: true, alreadyCharged: true, paymentIntentId: committed?.paymentIntentId ?? intentId, message: "This order is already paid." }, attempted: false };
      }
      return { status: 409, body: laundryClientHold("payment_in_progress"), attempted: false };
    }
    token = null;
    attempted = true;

    const confirmKey = laundryConfirmIdempotencyKey({ orderId: order.id as string, paymentId });
    const recordedAfterClaim = await readOrderFailureReason(order.id as string);
    const onSessionNow = userId !== null && protectHold && recordedAfterClaim === LAUNDRY_AUTHENTICATION_FAILURE;
    let confirmedStatus = "";
    let confirmedCode: string | null = null;
    try {
      const confirmed = await stripe.paymentIntents.confirm(intentId, onSessionNow ? {
        payment_method: paymentMethodId,
        off_session: false,
        use_stripe_sdk: true,
      } : {
        payment_method: paymentMethodId,
        off_session: true,
        error_on_requires_action: true,
      }, { idempotencyKey: confirmKey });
      confirmedStatus = confirmed.status;
      confirmedCode = readPaymentIntentSnapshot(confirmed).lastErrorCode;
    } catch (e) {
      const failure = confirmFailureResult(e);
      if (failure.kind === "unavailable") {
        await close("processing", "stripe_5xx");
        await recordBackendError("stripe-retry-laundry", failure.stripeText, {
          orderId,
          paymentId,
          intentId,
          code: "stripe_5xx",
        });
        logPayment("stripe-retry-laundry", "stripe_5xx", { orderId, paymentId, intentId, message: failure.stripeText });
        return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: true };
      }
      let current: { status: string; client_secret?: string | null; last_payment_error?: { code?: string } } | null = null;
      try {
        const retrieved = await stripe.paymentIntents.retrieve(intentId);
        current = {
          status: retrieved.status,
          client_secret: retrieved.client_secret,
          last_payment_error: retrieved.last_payment_error?.code
            ? { code: retrieved.last_payment_error.code }
            : undefined,
        };
      } catch (readError) {
        const decision = decideClaimedExit({ intentId, intentStatus: null, holdsEnabled: protectHold });
        await close(decision.status, decision.reason);
        const message = readError instanceof Error ? readError.message : "intent status unreadable";
        await recordBackendError("stripe-retry-laundry", message, { orderId, paymentId, intentId });
        logPayment("stripe-retry-laundry", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
        return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: false };
      }
      confirmedStatus = current.status;
      const lastCode = (current as { last_payment_error?: { code?: string } }).last_payment_error?.code ?? null;
      if (current.status !== "succeeded" && current.status !== "processing") {
        const decision = decideClaimedExit({
          intentId,
          intentStatus: current.status,
          errorCode: readStripeCode(e) ?? lastCode,
          holdsEnabled: protectHold,
        });
        if (decision.reason === LAUNDRY_AUTHENTICATION_FAILURE || decision.reason === "authentication_required" || current.status === "requires_payment_method") {
          const switched = await switchRecordedFailureToOnSession(order.id as string, order.user_id as string, intentId, paymentId, paymentMethodId, userId !== null && protectHold);
          if (switched) {
            disposition = "closed";
            return switched;
          }
        }
        if (decision.reason === LAUNDRY_AUTHENTICATION_FAILURE) {
          disposition = "closed";
          return authenticationFailureResponse(order.id as string, intentId, paymentId);
        }
        if (decision.reason === "authentication_required") {
          disposition = "closed";
          await holdLaundryAuthentication({
            orderId: order.id as string,
            userId: order.user_id as string,
            intentId,
          });
          return authenticationHoldResponse(intentId, typeof current.client_secret === "string" ? current.client_secret : null, userId !== null);
        }
        if (decision.status === "processing") {
          await close("processing", decision.reason);
          await recordBackendError("stripe-retry-laundry", e instanceof Error ? e.message : "intent status unreadable", { orderId, paymentId, intentId });
          return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: false };
        }
        if (decision.cancelIntent) await cancelIfOpen(intentId);
        const status = applyChargeFailure(current.status).paymentStatus;
        await adminClient.from("orders").update({ payment_status: status === "charging" ? "payment_needed" : status }).eq("id", order.id).eq("stripe_payment_intent_id", intentId);
        await close(decision.status, decision.reason);
        logPayment("stripe-retry-laundry", "exit", { orderId, paymentId, intentId, outcome: decision.reason, message: failure.stripeText });
        await enqueuePaymentNeeded(order.id as string, order.user_id as string, amountCents);
        return { status: 402, body: { ok: false, code: "payment_needed", message: failure.message }, attempted: true };
      }
    }

    if (confirmedStatus !== "succeeded" && confirmedStatus !== "processing") {
      const decision = decideClaimedExit({
        intentId,
        intentStatus: confirmedStatus || null,
        errorCode: confirmedCode,
        holdsEnabled: protectHold,
      });
      if (decision.reason === LAUNDRY_AUTHENTICATION_FAILURE || decision.reason === "authentication_required" || confirmedStatus === "requires_payment_method") {
        const switched = await switchRecordedFailureToOnSession(order.id as string, order.user_id as string, intentId, paymentId, paymentMethodId, userId !== null && protectHold);
        if (switched) {
          disposition = "closed";
          return switched;
        }
      }
      if (decision.reason === LAUNDRY_AUTHENTICATION_FAILURE) {
        disposition = "closed";
        return authenticationFailureResponse(order.id as string, intentId, paymentId);
      }
      if (decision.reason === "authentication_required") {
        disposition = "closed";
        await holdLaundryAuthentication({
          orderId: order.id as string,
          userId: order.user_id as string,
          intentId,
        });
        const refreshed = await stripe.paymentIntents.retrieve(intentId).catch(() => null);
        return authenticationHoldResponse(intentId, typeof refreshed?.client_secret === "string" ? refreshed.client_secret : null, userId !== null);
      }
      if (decision.status === "processing") {
        await close("processing", decision.reason);
        await recordBackendError("stripe-retry-laundry", "intent status unreadable", { orderId, paymentId, intentId });
        return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: false };
      }
      if (decision.cancelIntent) await cancelIfOpen(intentId);
      await adminClient.from("orders").update({ payment_status: "payment_needed" }).eq("id", order.id).eq("stripe_payment_intent_id", intentId);
      await close(decision.status, decision.reason);
      await enqueuePaymentNeeded(order.id as string, order.user_id as string, amountCents);
      return { status: 402, body: { ok: false, code: "payment_needed", message: "The card still needs attention." }, attempted: true };
    }

    if (confirmedStatus === "processing") {
      await close("processing", "intent_processing");
      return { status: 200, body: { ok: true, status: confirmedStatus, paymentIntentId: intentId }, attempted: true };
    }
    await close("succeeded", "confirmed");
    const problem = await finishLaundryCharge(order.id as string, intentId);
    if (problem) {
      await recordBackendError("stripe-retry-laundry", problem, { orderId, paymentId, intentId, step: "finish" });
      return { status: 500, body: { ok: false, message: "The charge could not be finished. It is safe to retry." }, attempted: true };
    }
    logPayment("stripe-retry-laundry", "exit", { orderId, paymentId, intentId, outcome: "succeeded" });
    return { status: 200, body: { ok: true, status: confirmedStatus, paymentIntentId: intentId, message: "Card updated. We'll retry this charge." }, attempted: true };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Error";
    if (disposition === "open") {
      const decision = decideClaimedExit({ intentId: intentId || null, intentStatus: null, createUncertain: !intentId, holdsEnabled: protectHold });
      if (decision.cancelIntent && intentId) await cancelIfOpen(intentId);
      await close(decision.status, decision.reason);
    }
    if (stripeUnavailable(e)) {
      await recordBackendError("stripe-retry-laundry", message, { orderId, paymentId, intentId, code: "stripe_5xx" });
      return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted };
    }
    await recordBackendError("stripe-retry-laundry", message, { orderId, paymentId, intentId });
    return { status: 500, body: { ok: false, message }, attempted };
  } finally {
    if (disposition === "open") {
      await close("canceled", "unclosed_exit");
      await recordBackendError("stripe-retry-laundry", "claim closed on the way out", { orderId, paymentId, intentId });
    }
    if (token) await releaseCharge(order.id as string, token);
  }
}

async function enqueuePaymentNeeded(orderId: string, userId: string, amountCents: number): Promise<void> {
  const dedupeKey = `laundry:${orderId}:payment_needed`;
  const dollars = (amountCents / 100).toFixed(2);
  const { error } = await adminClient.rpc("enqueue_customer_push", {
    p_user: userId,
    p_dedupe: dedupeKey,
    p_title: "Payment needed",
    p_body: `Your laundry charge of $${dollars} did not go through.`,
    p_url: `/orders/${orderId}`,
    p_event: "charge.failed",
  });
  if (error) {
    console.log(JSON.stringify({
      component: "stripe-retry-laundry",
      event: "push_enqueue_failed",
      orderId,
      dedupeKey,
      message: error.message,
    }));
    throw new Error(error.message);
  }
}

async function replayCreatedIntent(
  orderId: string,
  paymentId: string,
  amountCents: number,
  bagCount: number,
  customerId: string,
  paymentMethodId: string,
  userId: string,
): Promise<string | null> {
  const idempotencyKey = laundryChargeIdempotencyKey({ orderId, paymentId });
  try {
    const pi = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: "usd",
      customer: customerId,
      payment_method: paymentMethodId,
      payment_method_types: ["card"],
      metadata: {
        kind: "bags",
        order_id: orderId,
        user_id: userId,
        payment_id: paymentId,
        bags: String(bagCount),
        amount_cents: String(amountCents),
      },
      description: `Rapidual laundry · ${bagCount} bag(s)`,
    }, { idempotencyKey });
    return typeof pi.id === "string" ? pi.id : null;
  } catch {
    return null;
  }
}

async function switchRecordedFailureToOnSession(
  orderId: string,
  userId: string,
  intentId: string,
  paymentId: string,
  paymentMethodId: string,
  ownerHolds: boolean,
): Promise<{ status: number; body: Record<string, unknown>; attempted: boolean } | null> {
  if (!ownerHolds) return null;
  const recorded = await readOrderFailureReason(orderId);
  if (recorded !== LAUNDRY_AUTHENTICATION_FAILURE) return null;
  const confirmed = await stripe.paymentIntents.confirm(intentId, {
    payment_method: paymentMethodId,
    off_session: false,
    use_stripe_sdk: true,
  }, { idempotencyKey: laundryConfirmIdempotencyKey({ orderId, paymentId }) });
  const secret = typeof confirmed.client_secret === "string" ? confirmed.client_secret : null;
  await holdLaundryAuthentication({ orderId, userId, intentId });
  const body = laundryRetryAuthenticationBody({ ownsOrder: true, paymentIntentId: intentId, clientSecret: secret });
  if (!body) return { status: 503, body: laundryClientHold("payment_provider_unavailable"), attempted: true };
  return { status: 200, body, attempted: true };
}

async function readOrderFailureReason(orderId: string): Promise<string | null> {
  const { data } = await adminClient.from("payments")
    .select("failure_reason")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data && typeof data.failure_reason === "string" && data.failure_reason !== ""
    ? data.failure_reason
    : null;
}

async function claimOnSessionRetry(orderId: string, amountCents: number, bagCount: number) {
  const stopped = (
    status: number,
    body: Record<string, unknown>,
    token: string | null,
  ) => ({
    status,
    body,
    attempted: false,
    intentId: null,
    paymentId: null,
    token,
  });
  const gate = await prepareCharge(orderId);
  if ("error" in gate) {
    await recordBackendError("stripe-retry-laundry", gate.error, { orderId });
    return stopped(503, laundryClientHold("payment_provider_unavailable"), null);
  }
  if (!gate.allowed || !gate.token) {
    if (gate.token) await releaseCharge(orderId, gate.token);
    return stopped(409, laundryClientHold("payment_in_progress"), null);
  }
  const claim = await claimLaundryPayment(orderId, amountCents, bagCount);
  if (claim?.action === "price_mismatch") {
    await releaseCharge(orderId, gate.token);
    return stopped(409, { ok: false, code: "price_mismatch", message: "The counted charge does not match the server price." }, null);
  }
  if (!claim || claim.action !== "claimed" || !claim.paymentId) {
    await releaseCharge(orderId, gate.token);
    return stopped(409, laundryClientHold("payment_in_progress"), null);
  }
  return { ok: true as const, paymentId: claim.paymentId, token: gate.token };
}

async function claimLaundryPayment(orderId: string, amountCents: number, bagCount: number): Promise<{
  action: "claimed" | "in_flight" | "already_paid" | "missing" | "price_mismatch";
  paymentId: string | null;
  paymentIntentId: string | null;
} | null> {
  const { data, error } = await adminClient.rpc("claim_laundry_payment", {
    p_order: orderId,
    p_amount: amountCents,
    p_bags: bagCount,
  });
  if (error || !data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const action = row.action;
  if (action !== "claimed" && action !== "in_flight" && action !== "already_paid" && action !== "missing" && action !== "price_mismatch") return null;
  return {
    action,
    paymentId: typeof row.payment_id === "string" ? row.payment_id : null,
    paymentIntentId: typeof row.payment_intent_id === "string" ? row.payment_intent_id : null,
  };
}

async function attachLaundryPayment(paymentId: string, intentId: string): Promise<void> {
  await adminClient.rpc("attach_laundry_payment_intent", { p_payment: paymentId, p_intent: intentId });
}

async function prepareCharge(orderId: string): Promise<LaundryChargeGate | { error: string }> {
  const { data, error } = await adminClient.rpc("prepare_laundry_charge", { p_order: orderId });
  if (error) return { error: error.message };
  return readLaundryChargeGate(data) ?? { error: "Could not lock the order" };
}

async function commitCharge(orderId: string, token: string | null, intentId: string): Promise<LaundryChargeGate | null> {
  const { data, error } = await adminClient.rpc("commit_laundry_charge_intent", {
    p_order: orderId,
    p_token: token,
    p_intent: intentId,
  });
  if (error) return null;
  return readLaundryChargeGate(data);
}

async function releaseCharge(orderId: string, token: string | null): Promise<void> {
  if (!token) return;
  await adminClient.rpc("release_laundry_charge", { p_order: orderId, p_token: token });
}

async function cancelIfOpen(id: string): Promise<"canceled" | "succeeded" | "processing" | "open"> {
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
    return "open";
  }
  return "open";
}

function readClaim(data: unknown): { orderId: string } | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== "object") return null;
  const orderId = (row as Record<string, unknown>).order_id;
  return typeof orderId === "string" ? { orderId } : null;
}

async function readJson(req: Request): Promise<{ orderId?: string; cardUpdated?: boolean; runDue?: boolean; sweepStuck?: boolean }> {
  try {
    return parseLaundryRetryBody(await req.json());
  } catch {
    return {};
  }
}

function readStripeCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const row = error as Record<string, unknown>;
  if (typeof row.code === "string") return row.code;
  const raw = row.raw;
  if (raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).code === "string") {
    return (raw as Record<string, unknown>).code as string;
  }
  return null;
}

async function authenticationHoldResponse(
  intentId: string,
  knownSecret: string | null,
  ownsOrder: boolean,
): Promise<{ status: number; body: Record<string, unknown>; attempted: boolean }> {
  let secret = knownSecret;
  if (ownsOrder && !secret) {
    const loaded = await stripe.paymentIntents.retrieve(intentId).catch(() => null);
    secret = loaded && typeof loaded.client_secret === "string" ? loaded.client_secret : null;
  }
  const body = laundryRetryAuthenticationBody({ ownsOrder, paymentIntentId: intentId, clientSecret: secret });
  if (!body) {
    return {
      status: 503,
      body: laundryClientHold("payment_provider_unavailable"),
      attempted: false,
    };
  }
  return { status: 200, body, attempted: false };
}

async function claim3dsConfirm(orderId: string, intentId: string): Promise<string | null> {
  const { data, error } = await adminClient.rpc("claim_laundry_3ds_confirm", {
    p_order: orderId,
    p_intent: intentId,
  });
  if (error || typeof data !== "string" || data.length === 0) return null;
  return data;
}

async function retrieveFreshIntent(paymentIntentId: string): Promise<{
  status: string;
  errorCode: string | null;
  clientSecret: string | null;
  nextAction: string | null;
}> {
  const loaded = await stripe.paymentIntents.retrieve(paymentIntentId);
  const snap = readPaymentIntentSnapshot(loaded);
  const next = loaded.next_action;
  const nextAction = next && typeof next === "object" && typeof next.type === "string" ? next.type : null;
  return {
    status: snap.status,
    errorCode: snap.lastErrorCode,
    clientSecret: snap.clientSecret,
    nextAction,
  };
}

async function confirmOnSession(
  paymentIntentId: string,
  paymentMethodId: string,
  idempotencyKey: string,
): Promise<{ status: string; clientSecret: string | null; errorCode: string | null }> {
  try {
    const confirmed = await stripe.paymentIntents.confirm(paymentIntentId, {
      payment_method: paymentMethodId,
      off_session: false,
      use_stripe_sdk: true,
    }, { idempotencyKey });
    const snap = readPaymentIntentSnapshot(confirmed);
    return { status: snap.status, clientSecret: snap.clientSecret, errorCode: snap.lastErrorCode };
  } catch {
    const loaded = await stripe.paymentIntents.retrieve(paymentIntentId);
    const snap = readPaymentIntentSnapshot(loaded);
    return { status: snap.status, clientSecret: snap.clientSecret, errorCode: snap.lastErrorCode };
  }
}

async function authenticationFailureResponse(
  orderId: string,
  intentId: string,
  paymentId: string | null,
): Promise<{ status: number; body: Record<string, unknown>; attempted: boolean }> {
  const outcome = await settleAuthenticationFailure({
    source: "stripe-retry-laundry",
    orderId,
    intentId,
    paymentId,
    cancel: () => cancelIfOpen(intentId),
    finishSucceeded: () => finishLaundryCharge(orderId, intentId),
  });
  if (outcome === "retry") {
    return { status: 500, body: { ok: false, message: "The card failure could not be recorded. It is safe to retry." }, attempted: false };
  }
  if (outcome === "succeeded") {
    return { status: 200, body: { ok: true, status: "succeeded", paymentIntentId: intentId }, attempted: false };
  }
  if (outcome === "processing") {
    return { status: 200, body: { ok: true, status: "processing", paymentIntentId: intentId }, attempted: false };
  }
  return {
    status: 402,
    body: {
      ok: false,
      code: "payment_needed",
      paymentIntentId: intentId,
      message: "The bank did not verify this card. You can try another card.",
    },
    attempted: true,
  };
}

async function finishLaundryCharge(orderId: string, intentId: string): Promise<string | null> {
  const finished = await adminClient.rpc("finish_laundry_charge", {
    p_order: orderId,
    p_intent: intentId,
  });
  if (finished.error) return finished.error.message;
  const applied = finished.data && typeof finished.data === "object"
    && (finished.data as { applied?: unknown }).applied === true;
  return applied ? null : "laundry charge was not finished";
}

async function intentHoldExpired(intentId: string): Promise<boolean> {
  const { data } = await adminClient.from("payments")
    .select("id")
    .eq("stripe_payment_intent_id", intentId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const paymentId = typeof data?.id === "string" ? data.id : "";
  if (!paymentId) return false;
  return authenticationHoldExpired(paymentId);
}

async function authenticationHoldExpired(paymentId: string): Promise<boolean> {
  const { data } = await adminClient.from("payments")
    .select("authentication_expires_at, failure_reason")
    .eq("id", paymentId)
    .maybeSingle();
  if (!data || data.failure_reason !== "authentication_required" || !data.authentication_expires_at) return false;
  return Date.parse(String(data.authentication_expires_at)) <= Date.now();
}
