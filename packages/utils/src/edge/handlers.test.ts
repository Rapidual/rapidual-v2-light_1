import { describe, expect, it, vi } from "vitest";
import type { ExpectedOrderPayment } from "../billing.ts";
import {
  handleChargeTip,
  handleDeleteAccount,
  handleRecordBagCount,
  handleStripeWebhook,
  type BagCountDeps,
  type LaundryOrderRow,
  type StripeEvent,
  type TipDeps,
  type WebhookDeps,
} from "./handlers.ts";

const ORDER = "ord_test_laundry";
const USER = "user_test";
const PM = "pm_test_placeholder";
const CUSTOMER = "cus_test_placeholder";

function laundryOrder(over: Partial<LaundryOrderRow> = {}): LaundryOrderRow {
  return {
    id: ORDER,
    user_id: USER,
    rush: false,
    promo_code: null,
    payment_status: "method_saved",
    stripe_payment_method_id: PM,
    paid: false,
    amount_cents: null,
    stripe_payment_intent_id: null,
    bag_count: 3,
    ...over,
  };
}

function bagDeps(over: Partial<BagCountDeps> = {}): BagCountDeps {
  return {
    authorized: true,
    stripeConfigured: true,
    getOrder: async () => laundryOrder(),
    getStripeCustomerId: async () => CUSTOMER,
    retrievePaymentMethodCustomer: async () => CUSTOMER,
    retrievePaymentIntent: async (id) => ({ id, status: "requires_payment_method", amount: 1800 }),
    createPaymentIntent: async (input) => ({ id: "pi_test_created" }),
    confirmPaymentIntent: async (id) => ({ id, status: "succeeded", amount: 1800 }),
    updateOrder: async () => null,
    ...over,
  };
}

describe("stripe-record-bag-count", () => {
  it("returns 403 when the caller is not WashHQ", async () => {
    const getOrder = vi.fn();
    const result = await handleRecordBagCount({ orderId: ORDER, bagCount: 3 }, bagDeps({ authorized: false, getOrder }));
    expect(result.status).toBe(403);
    expect(result.body?.message).toBe("Forbidden");
    expect(getOrder).not.toHaveBeenCalled();
  });

  it("charges the server ladder for 3 bags (1800 cents)", async () => {
    const createPaymentIntent = vi.fn(async () => ({ id: "pi_test_created" }));
    const result = await handleRecordBagCount({ orderId: ORDER, bagCount: 3 }, bagDeps({ createPaymentIntent }));
    expect(result.status).toBe(200);
    expect(result.body?.ok).toBe(true);
    expect(result.body?.amountCents).toBe(1800);
    expect(createPaymentIntent).toHaveBeenCalledWith(expect.objectContaining({ amount: 1800, customer: CUSTOMER, paymentMethod: PM }));
  });

  it("returns alreadyCharged when the order is already paid", async () => {
    const createPaymentIntent = vi.fn();
    const result = await handleRecordBagCount(
      { orderId: ORDER, bagCount: 3 },
      bagDeps({
        createPaymentIntent,
        getOrder: async () => laundryOrder({ paid: true, payment_status: "charged", amount_cents: 1800, bag_count: 3 }),
      }),
    );
    expect(result.status).toBe(200);
    expect(result.body?.alreadyCharged).toBe(true);
    expect(result.body?.amountCents).toBe(1800);
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it("returns alreadyCharged when the existing PaymentIntent succeeded for the same count", async () => {
    const createPaymentIntent = vi.fn();
    const result = await handleRecordBagCount(
      { orderId: ORDER, bagCount: 3 },
      bagDeps({
        createPaymentIntent,
        getOrder: async () => laundryOrder({ stripe_payment_intent_id: "pi_test_existing", amount_cents: 1800 }),
        retrievePaymentIntent: async () => ({ id: "pi_test_existing", status: "succeeded", amount: 1800 }),
      }),
    );
    expect(result.body?.alreadyCharged).toBe(true);
    expect(result.body?.paymentIntentId).toBe("pi_test_existing");
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it("refuses a recount before a card is saved", async () => {
    const createPaymentIntent = vi.fn();
    const result = await handleRecordBagCount(
      { orderId: ORDER, bagCount: 3 },
      bagDeps({
        createPaymentIntent,
        getOrder: async () => laundryOrder({ payment_status: "unpaid", stripe_payment_method_id: null }),
      }),
    );
    expect(result.status).toBe(409);
    expect(result.body?.message).toMatch(/no saved payment method/);
    expect(createPaymentIntent).not.toHaveBeenCalled();
  });

  it.skip("B-3: the idempotency key does not change between rush and standard", async () => {
    // The key currently embeds rush/std, so a rush flag difference creates a second PaymentIntent.
    const createPaymentIntent = vi.fn(async (input: { idempotencyKey: string }) => {
      void input;
      return { id: "pi_test_created" };
    });
    await handleRecordBagCount({ orderId: ORDER, bagCount: 3 }, bagDeps({
      createPaymentIntent,
      getOrder: async () => laundryOrder({ rush: false }),
    }));
    await handleRecordBagCount({ orderId: ORDER, bagCount: 3 }, bagDeps({
      createPaymentIntent,
      getOrder: async () => laundryOrder({ rush: true }),
    }));
    const keys = createPaymentIntent.mock.calls.map((call) => call[0]?.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toMatch(/rush|std/);
  });
});

function tipDeps(over: Partial<TipDeps> = {}): TipDeps {
  return {
    stripeConfigured: true,
    getOrder: async () => ({ id: ORDER, stage: "delivered", tip_cents: 0, stripe_tip_payment_intent_id: null }),
    ensureCustomer: async () => CUSTOMER,
    createPaymentIntent: async () => ({ id: "pi_tip_new", client_secret: "pi_tip_new_secret_test", status: "requires_payment_method" }),
    cancelPaymentIntent: async () => {},
    saveTip: async () => null,
    ...over,
  };
}

describe("stripe-charge-tip", () => {
  it("rejects a tip below 50 cents, above 20000, or not an integer", async () => {
    for (const tipCents of [49, 20001, 10.5, 0]) {
      const result = await handleChargeTip({ orderId: ORDER, tipCents }, { id: USER }, tipDeps());
      expect(result.status).toBe(400);
      expect(result.body?.message).toBe("Invalid tip");
    }
  });

  it("requires a signed-in member", async () => {
    const result = await handleChargeTip({ orderId: ORDER, tipCents: 500 }, null, tipDeps());
    expect(result.status).toBe(401);
  });

  it.skip("B-2: the order must be delivered and must not already have a tip", async () => {
    const open = await handleChargeTip(
      { orderId: ORDER, tipCents: 500 },
      { id: USER },
      tipDeps({ getOrder: async () => ({ id: ORDER, stage: "picked_up", tip_cents: 0, stripe_tip_payment_intent_id: null }) }),
    );
    expect(open.status).toBe(409);

    const tipped = await handleChargeTip(
      { orderId: ORDER, tipCents: 500 },
      { id: USER },
      tipDeps({ getOrder: async () => ({ id: ORDER, stage: "delivered", tip_cents: 500, stripe_tip_payment_intent_id: "pi_tip_old" }) }),
    );
    expect(tipped.status).toBe(409);
  });

  it.skip("B-1: an existing tip PaymentIntent is reused or cancelled, not orphaned", async () => {
    const cancelPaymentIntent = vi.fn(async (_id: string) => {});
    const createPaymentIntent = vi.fn(async (_input: { amount: number }) => ({ id: "pi_tip_new", client_secret: "pi_tip_new_secret_test", status: "requires_payment_method" }));
    await handleChargeTip(
      { orderId: ORDER, tipCents: 500 },
      { id: USER },
      tipDeps({
        cancelPaymentIntent,
        createPaymentIntent,
        getOrder: async () => ({ id: ORDER, stage: "delivered", tip_cents: 0, stripe_tip_payment_intent_id: "pi_tip_old" }),
      }),
    );
    const cancelledOld = cancelPaymentIntent.mock.calls.some((call) => call[0] === "pi_tip_old");
    const reused = createPaymentIntent.mock.calls.length === 0;
    expect(cancelledOld || reused).toBe(true);
  });
});

function succeededEvent(id: string, created: number, amount = 1800): StripeEvent {
  return {
    id,
    type: "payment_intent.succeeded",
    created,
    data: {
      object: {
        id: "pi_test_bags",
        amount,
        amount_received: amount,
        currency: "usd",
        customer: CUSTOMER,
        metadata: { kind: "bags", order_id: ORDER, user_id: USER },
      },
    },
  };
}

function expectedOrder(over: Partial<ExpectedOrderPayment> = {}): ExpectedOrderPayment {
  return {
    orderId: ORDER,
    userId: USER,
    expectedAmountCents: 1800,
    paymentIntentId: "pi_test_bags",
    stripeCustomerId: CUSTOMER,
    alreadySettled: false,
    ...over,
  };
}

function webhookDeps(event: StripeEvent, over: Partial<WebhookDeps> = {}): WebhookDeps {
  return {
    webhookSecret: "whsec_test_placeholder",
    constructEvent: async () => event,
    loadSetup: async () => null,
    saveSetup: async () => null,
    loadLaundry: async () => expectedOrder(),
    markBagsPaid: async () => null,
    markTipPaid: async () => null,
    loadRetail: async () => null,
    markRetailPaid: async () => null,
    ...over,
  };
}

describe("stripe-webhook", () => {
  it("returns 400 when the signature is missing or invalid", async () => {
    const missing = await handleStripeWebhook("{}", null, webhookDeps(succeededEvent("evt_1", 1)));
    expect(missing.status).toBe(400);
    expect(missing.text).toMatch(/Missing signature/);

    const invalid = await handleStripeWebhook("{}", "sig_test", webhookDeps(succeededEvent("evt_1", 1), {
      constructEvent: async () => {
        throw new Error("bad signature");
      },
    }));
    expect(invalid.status).toBe(400);
    expect(invalid.text).toMatch(/Signature verification failed/);
  });

  it("payment_intent.succeeded marks the matching order paid", async () => {
    const markBagsPaid = vi.fn(async () => null);
    const result = await handleStripeWebhook("{}", "sig_test", webhookDeps(succeededEvent("evt_1", 10), { markBagsPaid }));
    expect(result.status).toBe(200);
    expect(result.body?.applied).toBe(true);
    expect(markBagsPaid).toHaveBeenCalledTimes(1);
    expect(markBagsPaid).toHaveBeenCalledWith(ORDER, "pi_test_bags");
  });

  it("W8d records an event with no metadata kind as unknown", async () => {
    const markBagsPaid = vi.fn(async () => null);
    const event = succeededEvent("evt_kind", 11);
    const object = event.data.object as { metadata: Record<string, string> };
    object.metadata = { order_id: ORDER, user_id: USER };
    const result = await handleStripeWebhook("{}", "sig_test", webhookDeps(event, { markBagsPaid }));
    expect(result.status).toBe(200);
    expect(result.body?.applied).toBe(false);
    expect(result.body?.reason).toBe("Unknown payment kind");
    expect(markBagsPaid).not.toHaveBeenCalled();
  });

  it("does not mark paid when the PaymentIntent does not match the order", async () => {
    const markBagsPaid = vi.fn(async () => null);
    const result = await handleStripeWebhook("{}", "sig_test", webhookDeps(succeededEvent("evt_1", 10), {
      markBagsPaid,
      loadLaundry: async () => expectedOrder({ paymentIntentId: "pi_other" }),
    }));
    expect(result.body?.applied).toBe(false);
    expect(markBagsPaid).not.toHaveBeenCalled();
  });

  it.skip("B-5: a duplicate event and an older event are not applied again", async () => {
    const markBagsPaid = vi.fn(async () => null);
    const deps = webhookDeps(succeededEvent("evt_new", 200), { markBagsPaid });
    await handleStripeWebhook("{}", "sig_test", deps);
    await handleStripeWebhook("{}", "sig_test", {
      ...deps,
      constructEvent: async () => succeededEvent("evt_new", 200),
    });
    await handleStripeWebhook("{}", "sig_test", {
      ...deps,
      constructEvent: async () => succeededEvent("evt_old", 100),
    });
    expect(markBagsPaid).toHaveBeenCalledTimes(1);
  });

  it.skip("B-4: payment_intent.payment_failed and a refund update the order", async () => {
    const updates: Record<string, unknown>[] = [];
    const deps = webhookDeps(succeededEvent("evt_fail", 20), {
      markBagsPaid: async () => null,
    });
    const failed = await handleStripeWebhook("{}", "sig_test", {
      ...deps,
      constructEvent: async () => ({
        id: "evt_fail",
        type: "payment_intent.payment_failed",
        created: 20,
        data: { object: { id: "pi_test_bags", metadata: { kind: "bags", order_id: ORDER } } },
      }),
      markBagsPaid: async (_orderId, _paymentIntentId) => {
        updates.push({ paid: false, payment_status: "failed" });
        return null;
      },
    });
    expect(failed.body?.applied).toBe(true);
    expect(updates).toContainEqual(expect.objectContaining({ paid: false, payment_status: "failed" }));

    const refunded = await handleStripeWebhook("{}", "sig_test", {
      ...deps,
      constructEvent: async () => ({
        id: "evt_refund",
        type: "charge.refunded",
        created: 30,
        data: { object: { payment_intent: "pi_test_bags", amount_refunded: 1800 } },
      }),
    });
    expect(refunded.body?.applied).toBe(true);
    expect(updates.some((row) => row.paid === false)).toBe(true);
  });
});

describe("delete-account", () => {
  it("requires DELETE confirmation and a signed-in member", async () => {
    const deleteUser = vi.fn(async () => null);
    const unconfirmed = await handleDeleteAccount({ confirm: "no" }, { id: USER }, { deleteUser });
    expect(unconfirmed.status).toBe(400);
    const anon = await handleDeleteAccount({ confirm: "DELETE" }, null, { deleteUser });
    expect(anon.status).toBe(401);
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("deletes the auth user so owned rows cascade", async () => {
    const deleteUser = vi.fn(async () => null);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, { deleteUser });
    expect(result.status).toBe(200);
    expect(result.body?.ok).toBe(true);
    expect(deleteUser).toHaveBeenCalledWith(USER);
  });

  it("T-DEL-ACTIVE: refuses while an order is still active", async () => {
    const deleteUser = vi.fn(async () => null);
    const deleteStripeCustomer = vi.fn(async () => undefined);
    const markDeletionPending = vi.fn(async () => "marked" as const);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      deleteStripeCustomer,
      markDeletionPending,
      stripeCustomerId: CUSTOMER,
      orders: [{ stage: "picked_up" }],
    });
    expect(result.status).toBe(409);
    expect(result.body?.ok).toBe(false);
    expect(result.body?.message).toBe("We'll finish returning your bags first");
    expect(deleteUser).not.toHaveBeenCalled();
    expect(deleteStripeCustomer).not.toHaveBeenCalled();
    expect(markDeletionPending).not.toHaveBeenCalled();
  });

  it("B-117: a delivered order with a failed payment blocks deletion", async () => {
    const deleteUser = vi.fn(async () => null);
    const deleteStripeCustomer = vi.fn(async () => undefined);
    const markDeletionPending = vi.fn(async () => "marked" as const);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      deleteStripeCustomer,
      markDeletionPending,
      stripeCustomerId: CUSTOMER,
      orders: [{ stage: "delivered", paymentStatus: "failed", paid: false }],
    });
    expect(result.status).toBe(409);
    expect(deleteStripeCustomer).not.toHaveBeenCalled();
    expect(markDeletionPending).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("B-167: an open PaymentIntent blocks before anything is deleted", async () => {
    const deleteUser = vi.fn(async () => null);
    const deleteStripeCustomer = vi.fn(async () => undefined);
    const markDeletionPending = vi.fn(async () => "marked" as const);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      deleteStripeCustomer,
      markDeletionPending,
      stripeCustomerId: CUSTOMER,
      orders: [],
      listPaymentIntentStatuses: async () => ["requires_action", "processing", "requires_capture"],
    });
    expect(result.status).toBe(409);
    expect(result.body?.message).toBe("A payment is still open. You can delete your account after it finishes.");
    expect(result.body?.code).toBe("payment_open");
    expect(markDeletionPending).not.toHaveBeenCalled();
    expect(deleteStripeCustomer).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("keeps the auth user when photo removal fails", async () => {
    const deleteUser = vi.fn(async () => null);
    const deleteStripeCustomer = vi.fn(async () => undefined);
    const anonymize = vi.fn(async () => null);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      deleteStripeCustomer,
      anonymize,
      stripeCustomerId: CUSTOMER,
      orders: [],
      photos: [{ bucket: "custody-photos", path: "bag.jpg" }],
      removePhotos: async () => {
        throw new Error("storage down");
      },
    });
    expect(result.status).toBe(503);
    expect(anonymize).not.toHaveBeenCalled();
    expect(deleteStripeCustomer).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("keeps the auth user when anonymize fails", async () => {
    const deleteUser = vi.fn(async () => null);
    const deleteStripeCustomer = vi.fn(async () => undefined);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      deleteStripeCustomer,
      stripeCustomerId: CUSTOMER,
      orders: [],
      anonymize: async () => "db down",
    });
    expect(result.status).toBe(503);
    expect(deleteStripeCustomer).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("B-168: a blocked anonymize returns 409 and does not delete the login", async () => {
    const deleteUser = vi.fn(async () => null);
    const deleteStripeCustomer = vi.fn(async () => undefined);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      deleteStripeCustomer,
      stripeCustomerId: CUSTOMER,
      orders: [],
      anonymize: async () => "We'll finish returning your bags first",
    });
    expect(result.status).toBe(409);
    expect(result.body?.message).toBe("We'll finish returning your bags first");
    expect(deleteStripeCustomer).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("keeps the auth user when Stripe delete fails after the data is anonymized", async () => {
    const deleteUser = vi.fn(async () => null);
    const anonymize = vi.fn(async () => null);
    const deleteStripeCustomer = vi.fn(async () => {
      throw new Error("stripe down");
    });
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      deleteStripeCustomer,
      anonymize,
      stripeCustomerId: CUSTOMER,
      orders: [],
    });
    expect(result.status).toBe(503);
    expect(anonymize).toHaveBeenCalledWith(USER);
    expect(deleteStripeCustomer).toHaveBeenCalledWith(CUSTOMER);
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("deletes the auth user only after files, data, and Stripe succeed", async () => {
    const order: string[] = [];
    const deleteUser = vi.fn(async () => {
      order.push("auth");
      return null;
    });
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser,
      orders: [],
      stripeCustomerId: CUSTOMER,
      photos: [{ bucket: "custody-photos", path: "bag.jpg" }],
      markDeletionPending: async () => {
        order.push("pending");
        return "marked";
      },
      removePhotos: async () => {
        order.push("files");
      },
      anonymize: async () => {
        order.push("data");
        return null;
      },
      deleteStripeCustomer: async () => {
        order.push("stripe");
      },
    });
    expect(result.status).toBe(200);
    expect(result.body?.ok).toBe(true);
    expect(order).toEqual(["pending", "files", "data", "stripe", "auth"]);
  });

  it("T-DEL-CASCADE: deletes the Stripe customer when the account is removed", async () => {
    const deleteStripeCustomer = vi.fn(async () => undefined);
    const result = await handleDeleteAccount({ confirm: "DELETE" }, { id: USER }, {
      deleteUser: async () => null,
      stripeCustomerId: CUSTOMER,
      deleteStripeCustomer,
      orders: [],
    });
    expect(result.body?.ok).toBe(true);
    expect(deleteStripeCustomer).toHaveBeenCalledWith(CUSTOMER);
  });
});
