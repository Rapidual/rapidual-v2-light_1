import { describe, expect, it, vi } from "vitest";
import {
  ACTIVE_ORDER_CODE,
  ACTIVE_ORDER_MESSAGE,
  removeStoredPhotos,
  ANONYMIZE_FAILED_MESSAGE,
  AUTH_DELETE_FAILED_MESSAGE,
  STRIPE_RETRY_AFTER_PENDING_MESSAGE,
  BLOCK_CHECK_FAILED_MESSAGE,
  CONFIRM_MESSAGE,
  PROFILE_CHECK_FAILED_MESSAGE,
  SESSION_FAILED_MESSAGE,
  STRIPE_LIST_FAILED_MESSAGE,
  STRIPE_UNCONFIGURED_MESSAGE,
  appleSkipLog,
  firstOpenPaymentIntent,
  isStripeCustomerAlreadyGone,
  planAppleRevoke,
  runAccountDeletion,
  signedInWithApple,
  stripeCustomerDeleteIdempotencyKey,
  type AccountDeletionIO,
  type AnonymizeResult,
  type AppleRevokePlan,
  type AuthUserDeleteResult,
  type StripeCustomerDeleteResult,
} from "./accountDeletion.ts";

function track<A extends unknown[], R>(
  name: string,
  fn: (...args: A) => R,
  steps: string[],
): (...args: A) => R {
  return (...args: A) => {
    steps.push(name);
    return fn(...args);
  };
}

function recording(overrides: Partial<AccountDeletionIO> = {}): {
  io: AccountDeletionIO;
  steps: string[];
} {
  const steps: string[] = [];
  const defaults: AccountDeletionIO = {
    getUser: async () => ({ id: "user-1" }),
    blockReason: async () => null,
    markDeletionPending: async () => "marked",
    removeStoredFiles: async () => undefined,
    stripeCustomerId: async () => "cus_123",
    stripeConfigured: () => true,
    listPaymentIntentStatuses: async () => ["succeeded", "requires_payment_method", "canceled"],
    deleteStripeCustomer: async () => "deleted" satisfies StripeCustomerDeleteResult,
    applePlan: async () => ({ action: "skip", reason: "not_apple" }) satisfies AppleRevokePlan,
    revokeApple: async () => "revoked",
    recordAppleSkip: () => undefined,
    anonymize: async () => ({ ok: true }) satisfies AnonymizeResult,
    deleteAuthUser: async () => "deleted" satisfies AuthUserDeleteResult,
  };
  const io: AccountDeletionIO = {
    getUser: track("getUser", overrides.getUser ?? defaults.getUser, steps),
    blockReason: track("blockReason", overrides.blockReason ?? defaults.blockReason, steps),
    markDeletionPending: track(
      "markDeletionPending",
      overrides.markDeletionPending ?? defaults.markDeletionPending,
      steps,
    ),
    removeStoredFiles: track(
      "removeStoredFiles",
      overrides.removeStoredFiles ?? defaults.removeStoredFiles,
      steps,
    ),
    stripeCustomerId: track(
      "stripeCustomerId",
      overrides.stripeCustomerId ?? defaults.stripeCustomerId,
      steps,
    ),
    stripeConfigured: track(
      "stripeConfigured",
      overrides.stripeConfigured ?? defaults.stripeConfigured,
      steps,
    ),
    listPaymentIntentStatuses: track(
      "listPaymentIntentStatuses",
      overrides.listPaymentIntentStatuses ?? defaults.listPaymentIntentStatuses,
      steps,
    ),
    deleteStripeCustomer: track(
      "deleteStripeCustomer",
      overrides.deleteStripeCustomer ?? defaults.deleteStripeCustomer,
      steps,
    ),
    applePlan: track("applePlan", overrides.applePlan ?? defaults.applePlan, steps),
    revokeApple: track("revokeApple", overrides.revokeApple ?? defaults.revokeApple, steps),
    recordAppleSkip: track(
      "recordAppleSkip",
      overrides.recordAppleSkip ?? defaults.recordAppleSkip,
      steps,
    ),
    anonymize: track("anonymize", overrides.anonymize ?? defaults.anonymize, steps),
    deleteAuthUser: track("deleteAuthUser", overrides.deleteAuthUser ?? defaults.deleteAuthUser, steps),
  };
  return { io, steps };
}

describe("B-115 storage API", () => {
  it("removes custody files through storage.from(bucket).remove", async () => {
    const remove = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ remove }));
    const failures = await removeStoredPhotos({ from }, [
      { bucket: "custody-photos", path: "user/order/bag.jpg" },
      { bucket: "custody-photos", path: "user/order/bag.jpg" },
      { bucket: "custody-photos", path: "user/profile.jpg" },
    ]);
    expect(failures).toEqual([]);
    expect(from).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith("custody-photos");
    expect(remove).toHaveBeenCalledWith(["user/order/bag.jpg", "user/profile.jpg"]);
  });
});

describe("account deletion policy", () => {
  it("uses the active-order sentence exactly", () => {
    expect(ACTIVE_ORDER_MESSAGE).toBe("We'll finish returning your bags first");
    expect(ACTIVE_ORDER_CODE).toBe("order_active");
  });

  it("builds a stable Stripe idempotency key from the member id", () => {
    expect(stripeCustomerDeleteIdempotencyKey("user-1")).toBe("delete-customer-user-1");
  });

  it("treats a missing Stripe customer as already deleted", () => {
    expect(isStripeCustomerAlreadyGone({ statusCode: 404 })).toBe(true);
    expect(isStripeCustomerAlreadyGone({ code: "resource_missing" })).toBe(true);
    expect(isStripeCustomerAlreadyGone({ statusCode: 500 })).toBe(false);
  });

  it("treats only in-flight payment intents as open", () => {
    expect(firstOpenPaymentIntent(["succeeded", "canceled", "requires_payment_method"])).toBeNull();
    expect(firstOpenPaymentIntent(["processing", "requires_capture"])).toBe("requires_capture");
  });

  it("plans an Apple revoke only when the member, secret, and token are all present", () => {
    expect(signedInWithApple({ provider: "email", providers: ["apple"] })).toBe(true);
    expect(signedInWithApple({ provider: "email", identityProviders: ["email"] })).toBe(false);
    expect(planAppleRevoke({
      signedInWithApple: true,
      secretConfigured: false,
      hasRefreshToken: true,
    })).toEqual({ action: "skip", reason: "secret_not_configured" });
    expect(planAppleRevoke({
      signedInWithApple: true,
      secretConfigured: true,
      hasRefreshToken: false,
    })).toEqual({ action: "skip", reason: "no_refresh_token" });
    expect(planAppleRevoke({
      signedInWithApple: true,
      secretConfigured: true,
      hasRefreshToken: true,
    })).toEqual({ action: "revoke" });
    expect(appleSkipLog("secret_not_configured")).toMatch(/not configured/);
    expect(appleSkipLog("secret_not_configured")).toMatch(/will continue/);
  });
});

describe("runAccountDeletion ordering", () => {
  it("refuses active orders before Stripe, then deletes the customer, revokes Apple, anonymizes, and deletes the login", async () => {
    const { io, steps } = recording({
      applePlan: async () => ({ action: "revoke" }),
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result).toEqual({ ok: true, status: 200 });
    expect(steps).toEqual([
      "getUser",
      "blockReason",
      "stripeCustomerId",
      "stripeConfigured",
      "listPaymentIntentStatuses",
      "markDeletionPending",
      "removeStoredFiles",
      "anonymize",
      "deleteStripeCustomer",
      "applePlan",
      "revokeApple",
      "deleteAuthUser",
    ]);
  });

  it("stops on an active order and shows the exact sentence", async () => {
    const { io, steps } = recording({
      blockReason: async () => "laundry still out",
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result).toEqual({
      ok: false,
      status: 409,
      retryable: true,
      code: ACTIVE_ORDER_CODE,
      message: ACTIVE_ORDER_MESSAGE,
      nothingDeleted: true,
    });
    expect(steps).toEqual(["getUser", "blockReason"]);
  });

  it("stops on an uncaptured charge before deleting the customer", async () => {
    const { io, steps } = recording({
      listPaymentIntentStatuses: async () => ["succeeded", "requires_capture"],
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.message).toBe("A payment is still open. You can delete your account after it finishes.");
    expect(result.status).toBe(409);
    expect(result.code).toBe("payment_open");
    expect(steps).not.toContain("markDeletionPending");
    expect(steps).not.toContain("removeStoredFiles");
    expect(steps).not.toContain("deleteStripeCustomer");
    expect(steps).not.toContain("anonymize");
  });

  it("does not read orders when the confirmation phrase is wrong", async () => {
    const { io, steps } = recording();
    const result = await runAccountDeletion("delete", io);
    expect(result).toEqual({ ok: false, status: 400, message: CONFIRM_MESSAGE });
    expect(steps).toEqual(["getUser"]);
  });

  it("does nothing else when the session is missing", async () => {
    const { io, steps } = recording({ getUser: async () => null });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.status).toBe(401);
    expect(steps).toEqual(["getUser"]);
  });
});

describe("runAccountDeletion retry", () => {
  it("does not delete the login when Stripe refuses after the data is anonymized", async () => {
    const { io, steps } = recording({ deleteStripeCustomer: async () => "error" });
    const result = await runAccountDeletion("DELETE", io);
    expect(result).toEqual({
      ok: false,
      status: 503,
      retryable: true,
      message: STRIPE_RETRY_AFTER_PENDING_MESSAGE,
      nothingDeleted: false,
    });
    expect(steps).toContain("anonymize");
    expect(steps.indexOf("anonymize")).toBeLessThan(steps.indexOf("deleteStripeCustomer"));
    expect(steps).not.toContain("deleteAuthUser");
  });

  it("continues when the Stripe customer is already gone", async () => {
    let calls = 0;
    const { io, steps } = recording({
      deleteStripeCustomer: async () => {
        calls += 1;
        return calls === 1 ? "error" : "already_gone";
      },
    });
    expect((await runAccountDeletion("DELETE", io)).ok).toBe(false);
    expect((await runAccountDeletion("DELETE", io)).ok).toBe(true);
    expect(steps.filter((step) => step === "anonymize")).toHaveLength(2);
  });

  it("does not delete the login when anonymizing throws", async () => {
    const { io, steps } = recording({
      anonymize: async () => {
        throw new Error("db down");
      },
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.message).toBe(ANONYMIZE_FAILED_MESSAGE);
    expect(result.nothingDeleted).toBe(false);
    expect(steps).not.toContain("deleteStripeCustomer");
    expect(steps).not.toContain("deleteAuthUser");
  });

  it("does not delete the login when photo removal throws", async () => {
    const { io, steps } = recording({
      removeStoredFiles: async () => {
        throw new Error("storage down");
      },
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.message).toBe("Photos could not be deleted. The login is still here. Try again.");
    expect(steps).not.toContain("anonymize");
    expect(steps).not.toContain("deleteStripeCustomer");
    expect(steps).not.toContain("deleteAuthUser");
  });

  it("retries after the database step failed and Stripe has not been called yet", async () => {
    // resource_missing is what Stripe returns once the customer is already gone.
    expect(isStripeCustomerAlreadyGone({ code: "resource_missing", statusCode: 404 })).toBe(true);

    let stripeCalls = 0;
    let dbCalls = 0;
    const { io, steps } = recording({
      stripeCustomerId: async () => "cus_123",
      deleteStripeCustomer: async () => {
        stripeCalls += 1;
        // First call deletes the customer. The retry sees resource_missing.
        return stripeCalls === 1 ? "deleted" : "already_gone";
      },
      anonymize: async () => {
        dbCalls += 1;
        if (dbCalls === 1) throw new Error("db down");
        return { ok: true };
      },
    });

    const first = await runAccountDeletion("DELETE", io);
    expect(first.ok).toBe(false);
    expect(first.nothingDeleted).toBe(false);
    expect(first.message).toBe(ANONYMIZE_FAILED_MESSAGE);
    expect(steps.filter((step) => step === "deleteStripeCustomer")).toHaveLength(0);
    expect(steps.filter((step) => step === "deleteAuthUser")).toHaveLength(0);

    const second = await runAccountDeletion("DELETE", io);
    expect(second).toEqual({ ok: true, status: 200 });
    expect(stripeCalls).toBe(1);
    expect(dbCalls).toBe(2);
    expect(steps.filter((step) => step === "anonymize")).toHaveLength(2);
    expect(steps.filter((step) => step === "deleteAuthUser")).toHaveLength(1);
  });

  it("does not mention Stripe when there was no customer to delete", async () => {
    const { io, steps } = recording({
      stripeCustomerId: async () => null,
      anonymize: async () => {
        throw new Error("db down");
      },
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.message).toBe(ANONYMIZE_FAILED_MESSAGE);
    expect(result.nothingDeleted).toBe(false);
    expect(steps).toContain("markDeletionPending");
  });

  it("returns the active-order sentence if anonymizing finds a new active order", async () => {
    const { io, steps } = recording({
      anonymize: async () => ({ ok: false, blocked: true, message: "too late" }),
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.message).toBe(ACTIVE_ORDER_MESSAGE);
    expect(result.code).toBe(ACTIVE_ORDER_CODE);
    expect(steps).not.toContain("deleteStripeCustomer");
    expect(steps).not.toContain("deleteAuthUser");
  });

  it("finishes a retry after the login delete failed and the customer id is already gone", async () => {
    let lookups = 0;
    let authCalls = 0;
    const { io, steps } = recording({
      stripeCustomerId: async () => {
        lookups += 1;
        return lookups === 1 ? "cus_123" : null;
      },
      deleteAuthUser: async () => {
        authCalls += 1;
        return authCalls === 1 ? "error" : "already_gone";
      },
    });
    const first = await runAccountDeletion("DELETE", io);
    expect(first.message).toBe(AUTH_DELETE_FAILED_MESSAGE);
    expect((await runAccountDeletion("DELETE", io)).ok).toBe(true);
    expect(steps.filter((step) => step === "deleteStripeCustomer")).toHaveLength(1);
    expect(steps.filter((step) => step === "anonymize")).toHaveLength(2);
  });
});

describe("Sign in with Apple during deletion", () => {
  it("logs and continues when the Apple client secret is not configured", async () => {
    const reasons: string[] = [];
    const { io, steps } = recording({
      applePlan: async () => ({ action: "skip", reason: "secret_not_configured" }),
      recordAppleSkip: (reason) => {
        reasons.push(reason);
      },
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.ok).toBe(true);
    expect(reasons).toEqual(["secret_not_configured"]);
    expect(steps).not.toContain("revokeApple");
    expect(steps).toContain("anonymize");
  });

  it("logs and continues when Apple revoke fails", async () => {
    const reasons: string[] = [];
    const { io, steps } = recording({
      applePlan: async () => ({ action: "revoke" }),
      revokeApple: async () => "failed",
      recordAppleSkip: (reason) => {
        reasons.push(reason);
      },
    });
    const result = await runAccountDeletion("DELETE", io);
    expect(result.ok).toBe(true);
    expect(reasons).toEqual(["revoke_failed"]);
    expect(steps.indexOf("anonymize")).toBeLessThan(steps.indexOf("revokeApple"));
    expect(steps.indexOf("revokeApple")).toBeLessThan(steps.indexOf("deleteAuthUser"));
  });

  it("skips Apple entirely for an email login", async () => {
    const { io, steps } = recording();
    expect((await runAccountDeletion("DELETE", io)).ok).toBe(true);
    expect(steps).toContain("applePlan");
    expect(steps).not.toContain("revokeApple");
    expect(steps).not.toContain("recordAppleSkip");
  });
});

describe("runAccountDeletion guards", () => {
  it("deletes nothing when Stripe cannot be listed or is not configured", async () => {
    const listed = await runAccountDeletion("DELETE", recording({
      listPaymentIntentStatuses: async () => {
        throw new Error("stripe down");
      },
    }).io);
    expect(listed.message).toBe(STRIPE_LIST_FAILED_MESSAGE);

    const unconfigured = await runAccountDeletion("DELETE", recording({
      stripeConfigured: () => false,
    }).io);
    expect(unconfigured.message).toBe(STRIPE_UNCONFIGURED_MESSAGE);
  });

  it("retries when a check throws before any delete", async () => {
    const session = await runAccountDeletion("DELETE", recording({
      getUser: async () => {
        throw new Error("auth down");
      },
    }).io);
    expect(session.message).toBe(SESSION_FAILED_MESSAGE);

    const blocked = await runAccountDeletion("DELETE", recording({
      blockReason: async () => {
        throw new Error("db down");
      },
    }).io);
    expect(blocked.message).toBe(BLOCK_CHECK_FAILED_MESSAGE);

    const profile = await runAccountDeletion("DELETE", recording({
      stripeCustomerId: async () => {
        throw new Error("db down");
      },
    }).io);
    expect(profile.message).toBe(PROFILE_CHECK_FAILED_MESSAGE);
  });
});
