import { MIN_CHARGE_CENTS, applyChargeFailure, quoteLaundryCharge } from "../../../packages/utils/src/billing.ts";
import { bagCountAuthenticationBody, classifyStripeTipError, confirmFailureResult, LAUNDRY_AUTHENTICATION_FAILURE, laundryClientHold, paymentNeededNotice, planAfterReleasedClaim, planBagCharge, readLaundryChargeGate, type LaundryChargeGate } from "../../../packages/utils/src/charges.ts";
import { settleAuthenticationFailure } from "../_shared/authenticationFailure.ts";
import {
  createIntentForClaim,
  decideClaimedExit,
  laundryCancelIdempotencyKey,
  laundryConfirmIdempotencyKey,
  resolveInFlightClaim,
} from "../../../packages/utils/src/laundryLedger.ts";
import { stripe, adminClient, stripeConfigured } from "../_shared/clients.ts";
import { checkoutIntegrityOn, laundryAmountUpdateIdempotencyKey } from "../_shared/checkoutIntegrity.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { holdsEnabledForOrderCustomer } from "../_shared/holds.ts";
import { refuseIfCardBlocked, withGuardRecovery } from "../_shared/paymentGuard.ts";
import { holdLaundryAuthentication, intentIdFromStripeError, logPayment, transitionLaundryPayment } from "../_shared/ledger.ts";
import { authorizeWashhq } from "../_shared/staff.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";
import { collectOnDemand, isOnDemand } from "../_shared/jobPayments.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// WashHQ records the bags that actually went out and charges the saved card
// for the server-side ladder (plus an allow-listed promo). Does not mark the
// order paid — the webhook does that after the PaymentIntent matches.
// An open PaymentIntent is reused when the amount still matches, and cancelled
// before a recount creates a replacement, so two intents cannot both capture.
const MAX_BAGS = 40;

interface IntentSnapshot {
  id: string;
  status: string;
  amount: number;
  lastErrorCode: string | null;
}

serve("stripe-record-bag-count", async (req) => {
  const limited = await rateLimit(req, "stripe-record-bag-count");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  let orderId = "";
  try {
    const auth = await authorizeWashhq(req);
    if (!auth.ok) return auth.response;
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Stripe is not configured" }, 503);

    const body = await readJson(req);
    orderId = typeof body.orderId === "string" ? body.orderId : "";
    const count = Number(body.bagCount);
    if (!orderId || !Number.isInteger(count) || count < 1 || count > MAX_BAGS) {
      return json({ ok: false, message: "orderId and a bag count from 1 to 40 are required" }, 400);
    }

    // An on-demand pickup already has a hold on the card. Everything below is for scheduled ones.
    if (await isOnDemand(orderId)) return await countOnDemand(orderId, count);

    const { data: order } = await adminClient.from("orders").select(
      "id, user_id, rush, promo_code, payment_status, stripe_payment_method_id, paid, amount_cents, stripe_payment_intent_id, bag_count",
    ).eq("id", orderId).maybeSingle();
    if (!order) return json({ ok: false, message: "Order not found" }, 404);
    if (order.paid === true || order.payment_status === "charged" || order.payment_status === "paid") {
      return json({
        ok: true,
        alreadyCharged: true,
        amountCents: order.amount_cents,
        bagCount: order.bag_count,
        message: "Order is already charged.",
      });
    }
    if (order.payment_status === "payment_needed" && order.bag_count === count) {
      return json({
        ok: false,
        code: "payment_needed",
        countSaved: true,
        amountCents: order.amount_cents,
        message: "Count saved. The card was not charged. Bags can still be returned.",
      }, 402);
    }
    const canCharge = order.payment_status === "method_saved"
      || order.payment_status === "payment_needed"
      || order.payment_status === "failed"
      || order.payment_status === "charging"
      || order.payment_status === "authentication_required";
    if (!canCharge || !order.stripe_payment_method_id) {
      return json({ ok: false, message: "This order has no saved payment method yet" }, 409);
    }

    const promoCode = (order.promo_code as string | null) ?? null;
    const quote = quoteLaundryCharge(count, promoCode);
    if (quote.amountCents < MIN_CHARGE_CENTS) {
      return json({ ok: false, message: "Computed charge is below the minimum" }, 400);
    }

    const blocked = await refuseIfCardBlocked(order.user_id as string);
    if (blocked) return json({ ok: false, code: blocked.code, message: blocked.message, countSaved: true }, 429);

    const holdsEnabled = await holdsEnabledForOrderCustomer(order.user_id as string);
    const { data: profile } = await adminClient.from("profiles")
      .select("stripe_customer_id")
      .eq("id", order.user_id as string)
      .maybeSingle();
    const customerId = (profile?.stripe_customer_id as string | null) ?? null;
    if (!customerId) return json({ ok: false, message: "Customer has no Stripe profile" }, 409);

    const paymentMethodId = order.stripe_payment_method_id as string;
    const pm = await stripe.paymentMethods.retrieve(paymentMethodId);
    if (stripeIdOf(pm.customer) !== customerId) {
      return json({ ok: false, message: "Saved card does not belong to this customer" }, 409);
    }

    let existing: IntentSnapshot | null = null;
    const storedIntentId = (order.stripe_payment_intent_id as string | null) ?? null;
    if (storedIntentId) {
      existing = await loadIntent(storedIntentId);
      if (!existing) return json(laundryClientHold("payment_provider_unavailable"), 503);
    }

    let plan = planBagCharge({
      orderId: order.id as string,
      bagCount: count,
      amountCents: quote.amountCents,
      promoCode: quote.promoCode,
      paymentMethodId,
      rush: order.rush === true,
      storedBagCount: typeof order.bag_count === "number" ? order.bag_count : null,
      paid: false,
      existing,
      holdsEnabled,
    });

    if (plan.action === "already_charged") {
      return json({
        ok: true,
        alreadyCharged: true,
        amountCents: plan.amountCents,
        bagCount: order.bag_count,
        paymentIntentId: plan.paymentIntentId,
      });
    }
    if (plan.action === "pending") {
      return json({ ok: true, pending: true, amountCents: plan.amountCents, paymentIntentId: plan.paymentIntentId });
    }
    if (plan.action === "reject_recount") return json({ ok: false, message: plan.message }, 409);
    if (plan.action === "authenticate") {
      if (existing && existing.amount !== quote.amountCents) {
        if (await checkoutIntegrityOn()) {
          await stripe.paymentIntents.update(
            plan.paymentIntentId,
            { amount: quote.amountCents },
            { idempotencyKey: laundryAmountUpdateIdempotencyKey({ orderId: order.id as string, intentId: plan.paymentIntentId, amountCents: quote.amountCents }) },
          );
        } else {
          await stripe.paymentIntents.update(plan.paymentIntentId, { amount: quote.amountCents });
        }
      }
      const { error: saveError } = await adminClient.from("orders").update({
        bag_count: count,
        per_bag_price: quote.tierCents / 100,
        amount_cents: quote.amountCents,
        counted_at: new Date().toISOString(),
        stripe_payment_intent_id: plan.paymentIntentId,
        payment_status: "authentication_required",
        paid: false,
      }).eq("id", order.id);
      if (saveError) {
        await recordBackendError("stripe-record-bag-count", saveError.message, { orderId, intentId: plan.paymentIntentId });
        return json({ ok: false, message: saveError.message }, 500);
      }
      await holdLaundryAuthentication({
        orderId: order.id as string,
        userId: order.user_id as string,
        intentId: plan.paymentIntentId,
      });
      logPayment("stripe-record-bag-count", "exit", { orderId, intentId: plan.paymentIntentId, outcome: "authentication_required" });
      return json(await withGuardRecovery(bagCountAuthenticationBody({
        paymentIntentId: plan.paymentIntentId,
        countSaved: true,
        amountCents: quote.amountCents,
        bagCount: count,
      }), "requires_action"), 402);
    }

    let claim = await claimLaundryPayment(order.id as string, quote.amountCents, count);
    if (!claim) {
      await recordBackendError("stripe-record-bag-count", "Could not claim the charge", { orderId });
      return json(laundryClientHold("payment_provider_unavailable"), 503);
    }
    if (claim.action === "price_mismatch") {
      return json({ ok: false, code: "price_mismatch", message: "The counted charge does not match the server price." }, 409);
    }
    if (claim.action === "missing") return json({ ok: false, message: "Order not found" }, 404);
    if (claim.action === "already_paid") {
      return json({
        ok: true,
        alreadyCharged: true,
        paymentIntentId: claim.paymentIntentId,
        message: "Order is already charged.",
      });
    }
    if (claim.action === "in_flight") {
      const resolved = await resolveInFlightClaim({
        paymentId: claim.paymentId,
        paymentIntentId: claim.paymentIntentId,
        loadIntent: async (id) => loadIntent(id),
        cancelIntent: async (id) => {
          const result = await cancelIfOpen(id);
          return result === "failed" ? "open" : result;
        },
        transition: transitionLaundryPayment,
        holdsEnabled,
      });
      if (resolved.action === "needs_authentication") {
        return json(await withGuardRecovery(bagCountAuthenticationBody({
          paymentIntentId: resolved.paymentIntentId,
          countSaved: true,
        }), "requires_action"), 402);
      }
      if (resolved.action === "already_paid") {
        return json({
          ok: true,
          alreadyCharged: true,
          paymentIntentId: resolved.paymentIntentId,
          message: "Order is already charged.",
        });
      }
      if (resolved.action === "pending") {
        return json({ ok: true, pending: true, paymentIntentId: resolved.paymentIntentId });
      }
      if (resolved.action === "released") {
        plan = planAfterReleasedClaim(plan);
        claim = await claimLaundryPayment(order.id as string, quote.amountCents, count);
      }
      if (!claim || claim.action === "in_flight") {
        logPayment("stripe-record-bag-count", "exit", { orderId, outcome: "in_flight" });
        return json({
          ok: false,
          pending: true,
          paymentIntentId: claim?.paymentIntentId ?? null,
          message: "A charge for this count is already in progress.",
        }, 409);
      }
      if (claim.action === "already_paid") {
        return json({ ok: true, alreadyCharged: true, paymentIntentId: claim.paymentIntentId, message: "Order is already charged." });
      }
      if (claim.action === "price_mismatch") {
        return json({ ok: false, code: "price_mismatch", message: "The counted charge does not match the server price." }, 409);
      }
      if (claim.action === "missing" || !claim.paymentId) {
        return json({ ok: false, message: "Order not found" }, 404);
      }
    }
    if (!claim.paymentId) {
      await recordBackendError("stripe-record-bag-count", "Could not claim the charge", { orderId });
      return json(laundryClientHold("payment_provider_unavailable"), 503);
    }

    const paymentId = claim.paymentId;
    let intentId = "";
    let token: string | null = null;
    let disposition: "open" | "closed" = "open";
    const close = async (status: "processing" | "succeeded" | "failed" | "canceled", reason: string) => {
      if (disposition !== "open") return;
      await transitionLaundryPayment(paymentId, status, reason);
      disposition = "closed";
    };

    try {
      const gate = await prepareCharge(order.id as string);
      if ("error" in gate) {
        await close("canceled", "prepare_failed");
        await recordBackendError("stripe-record-bag-count", gate.error, { orderId, paymentId });
        logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, outcome: "prepare_failed" });
        return json(laundryClientHold("payment_provider_unavailable"), 503);
      }
      token = gate.token;
      if (!gate.allowed) {
        await close("canceled", gate.reason || "not_allowed");
        if (gate.reason === "already_paid") {
          return json({
            ok: true,
            alreadyCharged: true,
            paymentIntentId: gate.paymentIntentId,
            message: "Order is already charged.",
          });
        }
        logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, outcome: "gate_blocked", reason: gate.reason });
        return json({ ok: false, message: "A charge for this order is already in progress." }, 409);
      }

      if (plan.action === "confirm_existing") {
        intentId = plan.paymentIntentId;
      } else if (plan.action === "create") {
        const cancelId = plan.cancelPaymentIntentId ?? gate.cancelIntentId;
        if (cancelId) {
          const canceled = await cancelIfOpen(cancelId);
          if (canceled === "succeeded") {
            await close("canceled", "previous_intent_succeeded");
            return json({
              ok: false,
              message: `Already charged for ${order.bag_count} bags. Refund that payment in Stripe before recounting.`,
            }, 409);
          }
          if (canceled === "processing") {
            await close("canceled", "previous_intent_processing");
            return json({ ok: true, pending: true, paymentIntentId: cancelId });
          }
          if (canceled !== "canceled") {
            await close("canceled", "previous_intent_open");
            return json({ ok: false, message: "The previous charge is still open. Try again before recounting." }, 409);
          }
        }

        try {
          const created = await createIntentForClaim({
            claim: { action: "claimed", paymentId },
            orderId: order.id as string,
            create: async (idempotencyKey) => {
              const pi = await stripe.paymentIntents.create({
                amount: quote.amountCents,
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
                  amount_cents: String(quote.amountCents),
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
            const decision = exitDecision({ intentId: null, intentStatus: null, createUncertain: true, holdsEnabled });
            await close(decision.status, decision.reason);
            await recordBackendError("stripe-record-bag-count", e instanceof Error ? e.message : "create failed", { orderId, paymentId });
            logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, outcome: decision.reason });
            return json(laundryClientHold("payment_provider_unavailable"), 503);
          }
        }
      } else {
        await close("canceled", "unexpected_plan");
        await recordBackendError("stripe-record-bag-count", "unexpected plan after claim", { orderId, paymentId });
        return json({ ok: false, message: "Could not claim the charge" }, 500);
      }

      await attachLaundryPayment(paymentId, intentId);
      const committed = await commitCharge(order.id as string, token, intentId);
      if (!committed?.allowed) {
        const current = await loadIntent(intentId);
        const decision = exitDecision({ intentId, intentStatus: current?.status ?? null, holdsEnabled });
        if (decision.cancelIntent) await cancelIfOpen(intentId);
        await close(decision.status, decision.reason);
        if (committed?.reason === "already_paid" || decision.status === "succeeded") {
          return json({ ok: true, alreadyCharged: true, paymentIntentId: committed?.paymentIntentId ?? intentId, message: "Order is already charged." });
        }
        logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
        return json({ ok: false, message: "This order already has a charge in progress." }, 409);
      }
      token = null;

      const perBag = quote.tierCents / 100;
      const { error: saveError } = await adminClient.from("orders").update({
        bag_count: count,
        per_bag_price: perBag,
        amount_cents: quote.amountCents,
        counted_at: new Date().toISOString(),
        stripe_payment_intent_id: intentId,
        payment_status: "charging",
        paid: false,
      }).eq("id", order.id);
      if (saveError) {
        await cancelIfOpen(intentId);
        await close("failed", "order_save_failed");
        await recordBackendError("stripe-record-bag-count", saveError.message, { orderId, paymentId, intentId });
        return json({ ok: false, message: saveError.message }, 500);
      }

      const confirmKey = laundryConfirmIdempotencyKey({ orderId: order.id as string, paymentId });
      let confirmed: IntentSnapshot | null = null;
      try {
        confirmed = viewIntent(await stripe.paymentIntents.confirm(intentId, {
          payment_method: paymentMethodId,
          off_session: true,
          error_on_requires_action: true,
        }, { idempotencyKey: confirmKey }));
      } catch (e) {
        confirmed = await loadIntent(intentId);
        if (!confirmed || (confirmed.status !== "succeeded" && confirmed.status !== "processing")) {
          const card = readCardError(e);
          const decision = exitDecision({
            intentId,
            intentStatus: confirmed?.status ?? card.paymentIntentStatus ?? null,
            errorCode: card.code === "authentication_required" ? card.code : confirmed?.lastErrorCode ?? card.code ?? null,
            holdsEnabled,
          });
          if (decision.reason === LAUNDRY_AUTHENTICATION_FAILURE) {
            disposition = "closed";
            return bagAuthenticationFailure(order.id as string, intentId, paymentId);
          }
          if (decision.reason === "authentication_required") {
            disposition = "closed";
            await holdLaundryAuthentication({
              orderId: order.id as string,
              userId: order.user_id as string,
              intentId,
            });
            logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
            return json(await withGuardRecovery(bagCountAuthenticationBody({
              paymentIntentId: intentId,
              countSaved: true,
            }), "requires_action"), 402);
          }
          if (decision.status === "processing") {
            await close("processing", decision.reason);
            await recordBackendError("stripe-record-bag-count", e instanceof Error ? e.message : "intent status unreadable", { orderId, paymentId, intentId });
            logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
            return json({
              ...laundryClientHold("payment_provider_unavailable"),
              countSaved: true,
              paymentIntentId: intentId,
            }, 503);
          }
          if (decision.cancelIntent) await cancelIfOpen(intentId);
          const failure = applyChargeFailure(confirmed?.status ?? "requires_payment_method");
          await markUnpaid(order.id as string, intentId, failure.paymentStatus === "charging" ? "payment_needed" : failure.paymentStatus);
          await close(decision.status, decision.reason);
          await notifyPaymentNeeded(order.user_id as string, order.id as string, quote.amountCents, paymentMethodId);
          logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
          return json(await withGuardRecovery({
            ok: false,
            code: "payment_needed",
            countSaved: true,
            message: "Count saved. The card was not charged. Bags can still be returned.",
            paymentIntentId: intentId,
          }, "requires_payment_method"), 402);
        }
      }

      if (!confirmed || (confirmed.status !== "succeeded" && confirmed.status !== "processing")) {
        const decision = exitDecision({
          intentId,
          intentStatus: confirmed?.status ?? null,
          errorCode: confirmed?.lastErrorCode ?? null,
          holdsEnabled,
        });
        if (decision.reason === LAUNDRY_AUTHENTICATION_FAILURE) {
          disposition = "closed";
          return bagAuthenticationFailure(order.id as string, intentId, paymentId);
        }
        if (decision.reason === "authentication_required") {
          disposition = "closed";
          await holdLaundryAuthentication({
            orderId: order.id as string,
            userId: order.user_id as string,
            intentId,
          });
          logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
          return json(await withGuardRecovery(bagCountAuthenticationBody({
            paymentIntentId: intentId,
            countSaved: true,
          }), "requires_action"), 402);
        }
        if (decision.status === "processing") {
          await close("processing", decision.reason);
          await recordBackendError("stripe-record-bag-count", "intent status unreadable", { orderId, paymentId, intentId });
          logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
          return json({
            ...laundryClientHold("payment_provider_unavailable"),
            countSaved: true,
            paymentIntentId: intentId,
          }, 503);
        }
        if (decision.cancelIntent) await cancelIfOpen(intentId);
        const failure = applyChargeFailure(confirmed?.status ?? "requires_payment_method");
        await markUnpaid(order.id as string, intentId, failure.paymentStatus === "charging" ? "payment_needed" : failure.paymentStatus);
        await close(decision.status, decision.reason);
        await notifyPaymentNeeded(order.user_id as string, order.id as string, quote.amountCents, paymentMethodId);
        logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: decision.reason });
        return json(await withGuardRecovery({
          ok: false,
          code: "payment_needed",
          countSaved: true,
          message: "Count saved. The card was not charged. Bags can still be returned.",
          status: confirmed?.status,
          paymentIntentId: intentId,
        }, "requires_payment_method"), 402);
      }

      if (confirmed.status === "processing") {
        await close("processing", "intent_processing");
        logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: "processing" });
        return json({
          ok: true,
          status: confirmed.status,
          amountCents: quote.amountCents,
          bagCount: count,
          paymentIntentId: intentId,
          message: "Charge submitted. The order is marked paid when the webhook verifies the amount and customer.",
        });
      }

      await close("succeeded", "confirmed");
      logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: "succeeded" });
      return json({
        ok: true,
        status: confirmed.status,
        amountCents: quote.amountCents,
        bagCount: count,
        paymentIntentId: intentId,
        message: "Charge submitted. The order is marked paid when the webhook verifies the amount and customer.",
      });
    } catch (e) {
      const failure = confirmFailureResult(e);
      if (failure.kind === "unavailable") {
        await recordBackendError("stripe-record-bag-count", failure.stripeText, { orderId, paymentId, intentId, code: "stripe_5xx" });
        logPayment("stripe-record-bag-count", "stripe_5xx", { orderId, paymentId, intentId, message: failure.stripeText });
        return json(laundryClientHold("payment_provider_unavailable"), 503);
      }
      const message = failure.kind === "declined" ? failure.stripeText : (e instanceof Error ? e.message : "Error");
      if (disposition === "open") {
        const decision = exitDecision({
          intentId: intentId || null,
          intentStatus: intentId ? (await loadIntent(intentId))?.status ?? null : null,
          createUncertain: !intentId,
          holdsEnabled,
        });
        if (decision.cancelIntent && intentId) await cancelIfOpen(intentId);
        await close(decision.status, decision.reason);
      }
      await recordBackendError("stripe-record-bag-count", message, { orderId, paymentId, intentId });
      logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: "exception" });
      return json({ ok: false, message }, 500);
    } finally {
      if (disposition === "open") {
        await close("canceled", "unclosed_exit");
        await recordBackendError("stripe-record-bag-count", "claim closed on the way out", { orderId, paymentId, intentId });
      }
      if (token) await releaseCharge(order.id as string, token);
    }
  } catch (e) {
    caught(req, e);
    const message = e instanceof Error ? e.message : "Error";
    if (!message.startsWith("failure was not recorded:")) {
      try {
        await recordBackendError("stripe-record-bag-count", message, { orderId });
      } catch {
        logPayment("stripe-record-bag-count", "backend_error_record_failed", { orderId });
      }
    }
    logPayment("stripe-record-bag-count", "exit", { orderId, outcome: "exception" });
    return json({ ok: false, message }, 500);
  }
});

async function markUnpaid(orderId: string, intentId: string, paymentStatus: "payment_needed" | "charging"): Promise<void> {
  await adminClient.from("orders").update({
    payment_status: paymentStatus,
    payment_failed_at: new Date().toISOString(),
  }).eq("id", orderId).eq("stripe_payment_intent_id", intentId).is("payment_failed_at", null);
  await adminClient.from("orders").update({
    payment_status: paymentStatus,
  }).eq("id", orderId).eq("stripe_payment_intent_id", intentId);
}

async function notifyPaymentNeeded(userId: string, orderId: string, amountCents: number, paymentMethodId: string): Promise<void> {
  const card = await loadCard(paymentMethodId);
  // The charge failed whether or not Stripe can name the card, so the customer is always told.
  const notice = paymentNeededNotice({ orderId, amountCents, brand: card?.brand ?? "", last4: card?.last4 ?? "" });
  if (!notice) return;
  const dedupeKey = `laundry:${orderId}:payment_needed`;
  const { error } = await adminClient.rpc("enqueue_customer_push", {
    p_user: userId,
    p_dedupe: dedupeKey,
    p_title: notice.title,
    p_body: notice.body,
    p_url: notice.url,
    p_event: "charge.failed",
  });
  if (error) {
    console.log(JSON.stringify({
      component: "stripe-record-bag-count",
      event: "push_enqueue_failed",
      orderId,
      dedupeKey,
      message: error.message,
    }));
    throw new Error(error.message);
  }
}

async function loadCard(paymentMethodId: string): Promise<{ brand: string; last4: string } | null> {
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

interface LaundryPaymentClaim {
  action: "claimed" | "in_flight" | "already_paid" | "missing" | "price_mismatch";
  paymentId: string | null;
  paymentIntentId: string | null;
}

function readLaundryPaymentClaim(data: unknown): LaundryPaymentClaim | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const action = row.action;
  if (action !== "claimed" && action !== "in_flight" && action !== "already_paid" && action !== "missing" && action !== "price_mismatch") return null;
  return {
    action,
    paymentId: typeof row.payment_id === "string" ? row.payment_id : null,
    paymentIntentId: typeof row.payment_intent_id === "string" ? row.payment_intent_id : null,
  };
}

async function claimLaundryPayment(orderId: string, amountCents: number, bagCount: number): Promise<LaundryPaymentClaim | null> {
  const { data, error } = await adminClient.rpc("claim_laundry_payment", {
    p_order: orderId,
    p_amount: amountCents,
    p_bags: bagCount,
  });
  if (error) return null;
  return readLaundryPaymentClaim(data);
}

async function attachLaundryPayment(paymentId: string, intentId: string): Promise<void> {
  await adminClient.rpc("attach_laundry_payment_intent", { p_payment: paymentId, p_intent: intentId });
}

async function finishLaundryPayment(paymentId: string, status: "succeeded" | "failed" | "canceled"): Promise<void> {
  await adminClient.rpc("finish_laundry_payment", { p_payment: paymentId, p_status: status });
}

async function prepareCharge(orderId: string): Promise<LaundryChargeGate | { error: string }> {
  const { data, error } = await adminClient.rpc("prepare_laundry_charge", { p_order: orderId });
  if (error) return { error: error.message };
  const gate = readLaundryChargeGate(data);
  return gate ?? { error: "Could not lock the order" };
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

function readCardError(e: unknown): { type?: string; code?: string; declineCode?: string; paymentIntentStatus?: string } {
  if (!e || typeof e !== "object") return {};
  const row = e as Record<string, unknown>;
  const nested = row.payment_intent;
  let paymentIntentStatus: string | undefined;
  if (nested && typeof nested === "object") {
    const status = (nested as Record<string, unknown>).status;
    if (typeof status === "string") paymentIntentStatus = status;
  }
  return {
    type: typeof row.type === "string" ? row.type : undefined,
    code: typeof row.code === "string" ? row.code : undefined,
    declineCode: typeof row.decline_code === "string" ? row.decline_code : undefined,
    paymentIntentStatus,
  };
}

async function loadIntent(id: string): Promise<IntentSnapshot | null> {
  try {
    return viewIntent(await stripe.paymentIntents.retrieve(id));
  } catch {
    return null;
  }
}

async function cancelIfOpen(id: string): Promise<"canceled" | "succeeded" | "processing" | "failed"> {
  try {
    const canceled = viewIntent(await stripe.paymentIntents.cancel(id, {}, {
      idempotencyKey: laundryCancelIdempotencyKey(id),
    }));
    if (canceled.status === "canceled") return "canceled";
    if (canceled.status === "succeeded") return "succeeded";
    if (canceled.status === "processing") return "processing";
  } catch {
    // Retrieve below covers a success that landed during cancel.
  }
  const current = await loadIntent(id);
  if (!current) return "failed";
  if (current.status === "succeeded") return "succeeded";
  if (current.status === "processing") return "processing";
  if (current.status === "canceled") return "canceled";
  return "failed";
}

function viewIntent(pi: {
  id: string;
  status: string;
  amount: number;
  last_payment_error?: { code?: string | null } | null;
}): IntentSnapshot {
  return {
    id: pi.id,
    status: pi.status,
    amount: pi.amount,
    lastErrorCode: pi.last_payment_error?.code ?? null,
  };
}

async function bagAuthenticationFailure(orderId: string, intentId: string, paymentId: string): Promise<Response> {
  const outcome = await settleAuthenticationFailure({
    source: "stripe-record-bag-count",
    orderId,
    intentId,
    paymentId,
    cancel: () => cancelIfOpen(intentId),
    finishSucceeded: async () => {
      const finished = await adminClient.rpc("finish_laundry_charge", { p_order: orderId, p_intent: intentId });
      if (finished.error) return finished.error.message;
      const applied = finished.data && typeof finished.data === "object"
        && (finished.data as { applied?: unknown }).applied === true;
      return applied ? null : "laundry charge was not finished";
    },
  });
  if (outcome === "retry") {
    return json({ ok: false, message: "The card failure could not be recorded. It is safe to retry." }, 500);
  }
  if (outcome === "succeeded") {
    return json({ ok: true, alreadyCharged: true, paymentIntentId: intentId, message: "Order is already charged." });
  }
  if (outcome === "processing") {
    return json({ ok: true, status: "processing", paymentIntentId: intentId });
  }
  logPayment("stripe-record-bag-count", "exit", { orderId, paymentId, intentId, outcome: LAUNDRY_AUTHENTICATION_FAILURE });
  return json({
    ok: false,
    code: "payment_needed",
    countSaved: true,
    message: "Count saved. The bank did not verify this card. Bags can still be returned.",
    paymentIntentId: intentId,
  }, 402);
}

function exitDecision(input: {
  intentId: string | null;
  intentStatus: string | null;
  createUncertain?: boolean;
  errorCode?: string | null;
  holdsEnabled: boolean;
}) {
  return decideClaimedExit({
    ...input,
    holdsEnabled: input.holdsEnabled,
  });
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== "object") return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** The count for a "Pick up now" order: take the hold, then only the difference if there are more bags. */
async function countOnDemand(orderId: string, count: number): Promise<Response> {
  // The code they asked for the pickup with takes the same off the real count.
  const { data: order } = await adminClient.from("orders").select("promo_code").eq("id", orderId).maybeSingle();
  const quote = quoteLaundryCharge(count, (order?.promo_code as string | null) ?? null);
  const result = await collectOnDemand(orderId, { bags: count, bagCents: quote.amountCents, perBag: quote.tierCents / 100 });
  logPayment("stripe-record-bag-count", "exit", { orderId, outcome: `on_demand_${result.outcome}` });
  switch (result.outcome) {
    case "paid":
      return json({ ok: true, amountCents: result.amountCents, bagCount: result.bagCount });
    case "pending":
      return json({ ok: true, pending: true, countSaved: true });
    case "payment_needed":
      return json({
        ok: false,
        code: "payment_needed",
        countSaved: true,
        amountCents: result.dueCents,
        message: "Count saved. The extra bags were not charged. Bags can still be returned.",
      }, 402);
    case "refund_first":
      return json({ ok: false, message: `Already charged for ${result.bagCount} bags. Refund the difference in Stripe before recounting.` }, 409);
    default:
      return json({ ok: false, message: "This order has no saved payment method yet" }, 409);
  }
}
