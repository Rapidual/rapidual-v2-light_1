import { describe, expect, it, vi } from "vitest";
import { handleDeleteAccount } from "./handlers.ts";

const USER = "user_test";
const CUSTOMER = "cus_test_placeholder";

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
