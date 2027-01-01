/**
 * Both states of LAUNDRY_3DS_HOLDS_ENABLED.
 * This does not call Stripe or Supabase. The hosted job still skips without secrets.
 * The flag defaults off, so a deploy of the laundry follow-up keeps payment_needed
 * until build 7 turns the flag on.
 */
import assert from "node:assert/strict";
import { createIntentForClaim, decideClaimedExit, laundryConfirmIdempotencyKey } from "../packages/utils/src/laundryLedger.ts";
import {
  bagCountAuthenticationBody,
  cardSaveKeepsPaymentStatus,
  laundry3dsHoldsEnabled,
  laundry3dsHoldsForCustomer,
  laundry3dsConfirmIdempotencyKey,
  laundryRetryAuthenticationBody,
  openLaundryAuthentication,
  resumeOwnerLaundry3ds,
  planLaundryRetry,
  readPaymentIntentSnapshot,
  sweepPaymentIntent,
} from "../packages/utils/src/charges.ts";

const existing = {
  id: "pi_3ds",
  status: "requires_action",
  amount: 1800,
  errorCode: "authentication_required",
  clientSecret: "pi_3ds_secret_test",
};
const order = {
  orderId: "ord_1",
  bagCount: 3,
  amountCents: 1800,
  promoCode: null,
  paymentMethodId: "pm_old",
  rush: false,
  storedBagCount: 3,
  paid: false,
};

assert.equal(laundry3dsHoldsEnabled(undefined), false);
assert.equal(laundry3dsHoldsEnabled(""), false);
assert.equal(laundry3dsHoldsEnabled("false"), false);
assert.equal(laundry3dsHoldsEnabled("true"), true);
const tester = "a35af001-0000-4000-8000-0000000000af";
assert.equal(laundry3dsHoldsForCustomer({ flag: undefined, allowlist: tester, customerId: "b35af002-0000-4000-8000-0000000000b2" }).enabled, false);
assert.equal(laundry3dsHoldsForCustomer({ flag: "", allowlist: tester, customerId: tester }).enabled, true);
assert.equal(laundry3dsHoldsForCustomer({ flag: "true", allowlist: `${tester},nope`, customerId: tester }).enabled, false);
assert.equal(laundry3dsHoldsForCustomer({ flag: "true", allowlist: "", customerId: tester }).enabled, true);
assert.equal(laundry3dsHoldsForCustomer({ flag: "false", allowlist: tester, customerId: tester }).enabled, false);
assert.equal(laundry3dsHoldsForCustomer({ flag: "on", allowlist: tester, customerId: tester }).enabled, false);
assert.equal(laundry3dsHoldsForCustomer({ flag: "on", allowlist: tester, customerId: tester }).flagInvalid, true);
assert.equal(laundry3dsHoldsForCustomer({ flag: undefined, allowlist: `${tester},,`, customerId: tester }).enabled, true);

const off = planLaundryRetry({ ...order, cardUpdated: true, existing });
assert.equal(off.action, "confirm_existing");
assert.equal(off.paymentIntentId, "pi_3ds");
assert.equal(sweepPaymentIntent({ status: "requires_action", attempted: true }).valueOf(), "payment_needed");
assert.equal(
  decideClaimedExit({
    intentId: "pi_3ds",
    intentStatus: "requires_payment_method",
    errorCode: "authentication_required",
  }).cancelIntent,
  true,
);

const first = planLaundryRetry({ ...order, holdsEnabled: true, cardUpdated: false, existing });
const second = planLaundryRetry({ ...order, holdsEnabled: true, cardUpdated: true, existing });
assert.deepEqual(first, { action: "needs_authentication", paymentIntentId: "pi_3ds" });
assert.deepEqual(second, first);
assert.equal(openLaundryAuthentication({
  holdsEnabled: true,
  status: "requires_action",
  errorCode: "authentication_required",
}), true);
assert.equal(decideClaimedExit({
  intentId: "pi_3ds",
  intentStatus: "requires_action",
  errorCode: "authentication_required",
  holdsEnabled: true,
}).cancelIntent, false);
assert.equal(sweepPaymentIntent({
  status: "requires_action",
  attempted: true,
  holdsEnabled: true,
}), "authentication_required");

const snapshot = readPaymentIntentSnapshot({
  id: "pi_3ds",
  status: "requires_action",
  amount: 1800,
  client_secret: "pi_3ds_secret_test",
  last_payment_error: { code: "authentication_required" },
});
assert.equal(snapshot.clientSecret, "pi_3ds_secret_test");

const keys = [];
const claim = { action: "claimed", paymentId: "pay_1" };
await createIntentForClaim({
  claim,
  orderId: "ord_1",
  create: async (idempotencyKey) => {
    keys.push(idempotencyKey);
    return { id: "pi_3ds" };
  },
});
await createIntentForClaim({
  claim,
  orderId: "ord_1",
  create: async (idempotencyKey) => {
    keys.push(idempotencyKey);
    return { id: "pi_3ds" };
  },
});
assert.deepEqual(keys, ["laundry-ord_1-pay_1", "laundry-ord_1-pay_1"]);
assert.equal(laundryConfirmIdempotencyKey({ orderId: "ord_1", paymentId: "pay_1" }), "laundry-confirm-ord_1-pay_1");

assert.equal(cardSaveKeepsPaymentStatus("authentication_required"), true);
assert.equal(cardSaveKeepsPaymentStatus("payment_needed"), true);
assert.equal(cardSaveKeepsPaymentStatus("unpaid"), false);

const ownerBody = laundryRetryAuthenticationBody({
  ownsOrder: true,
  paymentIntentId: "pi_3ds",
  clientSecret: "pi_3ds_secret_test",
});
assert.equal(ownerBody.code, "authentication_required");
assert.equal(typeof ownerBody.clientSecret, "string");
assert.ok(ownerBody.clientSecret.length > 0);
const cronBody = laundryRetryAuthenticationBody({
  ownsOrder: false,
  paymentIntentId: "pi_3ds",
  clientSecret: "pi_3ds_secret_test",
});
assert.equal(cronBody.code, "authentication_required");
assert.equal(Object.hasOwn(cronBody, "clientSecret"), false);
assert.equal(laundryRetryAuthenticationBody({
  ownsOrder: true,
  paymentIntentId: "pi_3ds",
  clientSecret: null,
}), null);

const washBody = bagCountAuthenticationBody({ paymentIntentId: "pi_3ds", countSaved: true, bagCount: 2 });
assert.equal(washBody.code, "authentication_required");
assert.equal(Object.hasOwn(washBody, "clientSecret"), false);

const confirmKey = laundry3dsConfirmIdempotencyKey("pi_3ds", "nonce-1");
let confirms = 0;
const resumed = await resumeOwnerLaundry3ds({
  holdsEnabled: true,
  ownsOrder: true,
  paymentIntentId: "pi_3ds",
  paymentMethodId: "pm_saved",
  retrieve: async () => ({
    status: "requires_payment_method",
    errorCode: "authentication_required",
    clientSecret: null,
    nextAction: null,
  }),
  claim: async () => "nonce-1",
  confirm: async (args) => {
    confirms += 1;
    assert.equal(args.idempotencyKey, confirmKey);
    assert.equal(args.paymentIntentId, "pi_3ds");
    return { status: "requires_action", errorCode: "authentication_required", clientSecret: "pi_3ds_secret_test", nextAction: "use_stripe_sdk" };
  },
});
assert.equal(resumed.action, "authentication_required");
assert.equal(confirms, 1);
const finished = await resumeOwnerLaundry3ds({
  holdsEnabled: true,
  ownsOrder: true,
  paymentIntentId: "pi_3ds",
  paymentMethodId: "pm_saved",
  retrieve: async () => ({ status: "succeeded", errorCode: null, clientSecret: null, nextAction: null }),
  claim: async () => "nonce-1",
  confirm: async () => {
    throw new Error("a succeeded PaymentIntent is not confirmed again");
  },
});
assert.equal(finished.action, "finish");

console.log("e2e laundry 3ds flag: both states passed");
