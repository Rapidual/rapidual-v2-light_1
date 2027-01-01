import { quoteLaundryCharge } from "../../../packages/utils/src/billing.ts";
import { recordBackendError } from "../_shared/backendErrors.ts";
import { corsHeaders, json } from "../_shared/cors.ts";
import { adminClient, customerErrorResponse, ensureCustomer, stripe, stripeConfigured, userClient } from "../_shared/clients.ts";
import { checkoutIntegrityOn, clientMoneyFields } from "../_shared/checkoutIntegrity.ts";
import { rpc } from "../_shared/jobPayments.ts";
import { recordCardFailure, recoveryWhenGuarded, refuseIfCardBlocked, refuseIfGuarded } from "../_shared/paymentGuard.ts";
import { stripeIdOf } from "../_shared/stripeView.ts";
import { rateLimit } from "../_shared/rateLimit.ts";
import { caught, serve } from "../_shared/crash.ts";

// "Pick up now".
//
//   action "request"  makes the job and a payment that only holds the money, for
//                     exactly the price the customer saw. The app confirms it, so
//                     any bank check happens while they're there.
//   action "confirm"  asks Stripe whether the hold went through, and starts the
//                     search. The webhook says the same thing. Whichever is first
//                     wins, and the search never starts without one of them.
//
// The same requestId always gets the same job and the same payment.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGES: Record<string, string> = {
  off: "Pick up now isn't open yet. You can schedule a pickup.",
  area: "Pick up now isn't in your area yet. You can schedule a pickup.",
  closed: "We're closed today. You can schedule a pickup.",
  hours: "Pick up now is closed at this hour. You can schedule a pickup.",
  price: "The price changed. Check it and try again.",
  active: "You already have a pickup on the way.",
  unpaid: "Your last pickup still needs a payment. Settle that first.",
  deleting: "This account is being deleted.",
  address: "Check the pin on your address first.",
  bags: "Choose a different number of bags.",
};

serve("request-pickup", async (req) => {
  const limited = await rateLimit(req, "request-pickup");
  if (limited) return limited;
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  let jobId = "";
  try {
    if (!stripeConfigured()) return json({ ok: false, code: "not_configured", message: "Payments aren't set up yet" }, 503);
    const { data: { user } } = await userClient(req).auth.getUser();
    if (!user) return json({ ok: false, message: "Sign in to continue" }, 401);
    const body = await req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body) return json({ ok: false, message: "Bad request" }, 400);
    if (await checkoutIntegrityOn()) {
      const money = clientMoneyFields(body);
      if (money.length > 0) return json({ ok: false, code: "client_price_rejected", message: "The server sets the price." }, 400);
    }

    if (body.action === "confirm") {
      jobId = typeof body.jobId === "string" && UUID.test(body.jobId) ? body.jobId : "";
      const { data: job } = jobId
        ? await adminClient.from("jobs").select("id, state").eq("id", jobId).eq("user_id", user.id).maybeSingle()
        : { data: null };
      if (!job) return json({ ok: false, message: "That pickup is gone" }, 404);
      const { data: hold } = await adminClient.from("job_charges").select("stripe_payment_intent_id, status").eq("job_id", jobId).eq("kind", "hold").maybeSingle();
      if (typeof hold?.stripe_payment_intent_id !== "string") return json({ ok: false, code: "no_hold", message: "Your card isn't confirmed yet" }, 409);
      const placed = await placeHold(hold.stripe_payment_intent_id);
      if (placed) return json({ ok: true, jobId, state: placed });
      const pi = await stripe.paymentIntents.retrieve(hold.stripe_payment_intent_id);
      const recovery = await recoveryWhenGuarded(pi.status, pi.last_payment_error?.code ?? null);
      if (recovery) {
        if (recovery.recover === "use_another_card") await recordCardFailure(user.id, pi.id);
        return json({ ok: false, code: recovery.code, recover: recovery.recover, retryable: recovery.retryable, message: recovery.recover === "complete_authentication" ? "Finish the bank check to hold your card." : "Your card isn't confirmed yet" }, 409);
      }
      return json({ ok: false, code: "no_hold", message: "Your card isn't confirmed yet" }, 409);
    }

    if (body.action !== "request") return json({ ok: false, message: "action must be request or confirm" }, 400);
    const requestId = String(body.requestId ?? "");
    const addressId = String(body.addressId ?? "");
    const bags = Number(body.bags);
    const seenCents = Number(body.seenCents);
    if (!UUID.test(requestId) || !UUID.test(addressId) || !Number.isInteger(bags) || !Number.isInteger(seenCents)) {
      return json({ ok: false, message: "requestId, addressId, bags, and seenCents are required" }, 400);
    }

    const blocked = await refuseIfCardBlocked(user.id) ?? await refuseIfGuarded(user.id, "order", requestId);
    if (blocked) return json({ ok: false, code: blocked.code, message: blocked.message }, 429);

    // The word they typed. The database says whether it's theirs to use, and what it's worth.
    const typed = typeof body.promoCode === "string" ? body.promoCode.trim().slice(0, 40) : "";
    const code = typed ? await rpc<{ priced?: string; say?: string }>("check_pickup_code", { p_user: user.id, p_code: typed }) : null;
    // A retry finds its own pickup using the code, so only a new one is refused here. open_job_with_code checks again.
    const { data: known } = code?.say ? await adminClient.from("jobs").select("promo_code").eq("user_id", user.id).eq("client_request_id", requestId).maybeSingle() : { data: null };
    const priced = code?.priced ?? (known?.promo_code as string | undefined);
    if (code?.say && !priced) return json({ ok: false, code: "code", message: code.say }, 409);
    const asked = {
      p_user: user.id,
      p_address: addressId,
      p_bags: bags,
      p_bag_cents: quoteLaundryCharge(bags, priced).amountCents,
      p_seen_cents: seenCents,
      p_client_request: requestId,
      p_handoff: body.handoff === "leave_at_door" ? "leave_at_door" : "in_person",
      p_instructions: typeof body.instructions === "string" ? body.instructions.slice(0, 300) : null,
      p_return_mode: body.returnMode === "on_demand" ? "on_demand" : "scheduled",
    };
    const job = await (priced ? rpc<{ id: string; state: string }>("open_job_with_code", { ...asked, p_code: priced }) : rpc<{ id: string; state: string }>("open_job", asked));
    jobId = job.id;
    // A retry after the hold already went through. There's nothing left to pay.
    if (job.state !== "requested") return json({ ok: true, jobId, state: job.state });

    const hold = await rpc<{ id: string; amount_cents: number; stripe_payment_intent_id: string | null }>("start_job_hold", { p_job: jobId });
    const customer = await ensureCustomer(user.id, user.email ?? undefined);
    let methodId: string | null = null;
    if (typeof body.paymentMethodId === "string" && body.paymentMethodId) {
      const method = await stripe.paymentMethods.retrieve(body.paymentMethodId);
      if (stripeIdOf(method.customer) !== customer) return json({ ok: false, message: "That card isn't on your account" }, 409);
      methodId = method.id;
    }
    const intent = hold.stripe_payment_intent_id
      ? await stripe.paymentIntents.retrieve(hold.stripe_payment_intent_id)
      : await stripe.paymentIntents.create({
        amount: hold.amount_cents,
        currency: "usd",
        customer,
        // Hold now. WashHQ's count decides what's taken.
        capture_method: "manual",
        // Lets us charge only the difference if they count more bags.
        setup_future_usage: "off_session",
        payment_method_types: ["card"],
        ...(methodId ? { payment_method: methodId } : {}),
        metadata: { kind: "job_hold", job_id: jobId, user_id: user.id, charge_id: hold.id },
        description: `Rapidual pick up now · ${bags} bag${bags === 1 ? "" : "s"}`,
      }, { idempotencyKey: `hold:${jobId}` });
    if (!hold.stripe_payment_intent_id) await rpc("attach_job_charge", { p_charge: hold.id, p_intent: intent.id });

    const key = await stripe.ephemeralKeys.create({ customer }, { apiVersion: "2024-06-20" });
    return json({ ok: true, jobId, state: job.state, amountCents: hold.amount_cents, clientSecret: intent.client_secret, customer, ephemeralKey: key.secret });
  } catch (e) {
    caught(req, e);
    const customerError = customerErrorResponse(e);
    if (customerError) return json({ ok: false, code: customerError.code, message: customerError.message }, customerError.status);
    const hint = (e as { hint?: string | null }).hint ?? "";
    // The database's own words about a code.
    if (hint === "code") return json({ ok: false, code: hint, message: (e as Error).message }, 409);
    if (hint in MESSAGES) return json({ ok: false, code: hint, message: MESSAGES[hint] }, 409);
    const message = e instanceof Error ? e.message : "Error";
    await recordBackendError("request-pickup", message, { jobId }).catch(() => undefined);
    return json({ ok: false, message: "That didn't go through. Nothing was charged. Try again." }, 500);
  }
});

/** The job's new state, or null when Stripe isn't holding the money. */
async function placeHold(intentId: string): Promise<string | null> {
  const pi = await stripe.paymentIntents.retrieve(intentId, { expand: ["latest_charge"] });
  if (pi.status !== "requires_capture") return null;
  const charge = pi.latest_charge as { payment_method_details?: { card?: { capture_before?: number | null } | null } | null } | null;
  const before = charge?.payment_method_details?.card?.capture_before;
  const job = await rpc<{ state: string }>("job_hold_placed", {
    p_intent: pi.id,
    p_amount: pi.amount,
    p_method: stripeIdOf(pi.payment_method),
    p_capture_before: typeof before === "number" ? new Date(before * 1000).toISOString() : null,
  });
  return job.state;
}
