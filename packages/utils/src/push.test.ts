import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { countedChargeNotice, notifyCountedCharge, paymentNeededNotice, postCustomerPush } from "./charges.ts";

const counted = {
  bagCount: 3,
  bookedBagCount: 3,
  amountCents: 1800,
  brand: "visa",
  last4: "4242",
  scheduledFor: "2026-06-01T18:00:00Z",
};

describe("counted charge push", () => {
  // The label drops the year only for dates near today.
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-06-01T18:00:00Z") }); });
  afterEach(() => { vi.useRealTimers(); });

  it("uses the designer copy and the stored charge amount", () => {
    expect(countedChargeNotice(counted)).toEqual({
      title: "WashHQ counted 3 bags",
      body: "$18.00 charged to Visa ••4242. Back Tue, Jun 2.",
    });
    expect(countedChargeNotice({ ...counted, bagCount: 1, bookedBagCount: 1, amountCents: 1530 })).toEqual({
      title: "WashHQ counted 1 bag",
      body: "$15.30 charged to Visa ••4242. Back Tue, Jun 2.",
    });
    expect(countedChargeNotice({ ...counted, bookedBagCount: 2 })).toEqual({
      title: "WashHQ counted 3 bags",
      body: "You booked 2. $18.00 charged to Visa ••4242. See photos.",
    });
  });

  it("still tells the customer when Stripe can't name the card", () => {
    const noCard = { ...counted, brand: "", last4: "" };
    expect(countedChargeNotice(noCard)?.body).toBe("$18.00 charged to your card. Back Tue, Jun 2.");
    expect(countedChargeNotice({ ...noCard, bookedBagCount: 2 })?.body).toBe("You booked 2. $18.00 charged to your card. See photos.");
    expect(countedChargeNotice({ ...counted, scheduledFor: "" })?.body).toBe("$18.00 charged to Visa ••4242.");
  });

  it("gives the return stop's real date, across a closed day, or no date at all", () => {
    const eve = { ...counted, scheduledFor: "2026-12-24T18:00:00Z" };
    expect(countedChargeNotice({ ...eve, returnOn: "2026-12-28" })?.body).toBe("$18.00 charged to Visa ••4242. Back Mon, Dec 28.");
    expect(countedChargeNotice({ ...eve, returnOn: null })?.body).toBe("$18.00 charged to Visa ••4242.");
    expect(countedChargeNotice({ ...eve, returnOn: "soon" })?.body).toBe("$18.00 charged to Visa ••4242.");
    expect(paymentNeededNotice({ orderId: "ord_1", amountCents: 1800, brand: "", last4: "" })?.body).toBe("We couldn't charge your card for $18.00. Update your card.");
  });

  it("never sends without a bag count", () => {
    expect(countedChargeNotice({ ...counted, bagCount: 0 })).toBeNull();
  });

  it("sends once when the charge first settles and swallows a push failure", async () => {
    const post = vi.fn(async (_payload: { userId: string; title: string; body: string; url?: string }) => ({ ok: true }));
    const payload = {
      transitioned: true,
      userId: "user_1",
      orderId: "ord_1",
      ...counted,
    };
    const first = await notifyCountedCharge(payload, post);
    const again = await notifyCountedCharge({ ...payload, transitioned: false }, post);
    expect(first).toEqual({ sent: true });
    expect(again).toEqual({ sent: false });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toEqual({
      userId: "user_1",
      title: "WashHQ counted 3 bags",
      body: "$18.00 charged to Visa ••4242. Back Tue, Jun 2.",
      url: "/orders/ord_1",
    });

    const failing = vi.fn(async () => {
      throw new Error("expo down");
    });
    await expect(notifyCountedCharge(payload, failing)).resolves.toEqual({ sent: false });
  });

  it("does not throw when the push endpoint is down", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(
      postCustomerPush(fetchImpl, { supabaseUrl: "https://example.supabase.co", pushSecret: "secret" }, {
        userId: "user_1",
        title: "WashHQ counted 3 bags",
        body: "$18.00 charged to Visa ••4242. Back Tue, Jun 2.",
      }),
    ).resolves.toEqual({ ok: false });

    const denied = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response("no", { status: 500 }));
    await expect(
      postCustomerPush(denied, { supabaseUrl: "https://example.supabase.co/", pushSecret: "secret" }, {
        userId: "user_1",
        title: "t",
        body: "b",
      }),
    ).resolves.toEqual({ ok: false });
    expect(denied).toHaveBeenCalledTimes(1);
    const init = denied.mock.calls[0]?.[1];
    expect(new Headers(init?.headers).get("x-push-secret")).toBe("secret");
  });
});

import {
  normalizePermission,
  planPushSync,
  runPushSync,
  shouldRefreshPush,
  unregisterPushToken,
  pushAlertsAllowed,
  type PushDeps,
} from "./push.ts";

function deps(overrides: Partial<PushDeps> = {}): PushDeps {
  return {
    signedIn: true,
    isExpoGo: false,
    platform: "ios",
    getPermission: async () => "granted",
    requestPermission: async () => "granted",
    getToken: async () => "ExponentPushToken[device]",
    saveToken: async () => undefined,
    ...overrides,
  };
}

describe("normalizePermission", () => {
  it("treats provisional as granted and everything else unknown as undetermined", () => {
    expect(normalizePermission("granted")).toBe("granted");
    expect(normalizePermission("provisional")).toBe("granted");
    expect(normalizePermission("denied")).toBe("denied");
    expect(normalizePermission("undetermined")).toBe("undetermined");
    expect(normalizePermission("")).toBe("undetermined");
  });
});

describe("planPushSync", () => {
  const base = {
    signedIn: true,
    isExpoGo: false,
    platform: "ios" as const,
    permission: "undetermined" as const,
    mode: "sign_in" as const,
  };

  it("does not prompt before sign-in, in Expo Go, or on the web", () => {
    expect(planPushSync({ ...base, signedIn: false })).toEqual({ type: "skip", reason: "signed_out" });
    expect(planPushSync({ ...base, isExpoGo: true })).toEqual({ type: "skip", reason: "expo_go" });
    expect(planPushSync({ ...base, platform: "web" })).toEqual({ type: "skip", reason: "web" });
  });

  it("prompts once at sign-in when the OS has not been asked", () => {
    expect(planPushSync(base)).toEqual({ type: "prompt" });
  });

  it("does not prompt again on refresh or after a denial", () => {
    expect(planPushSync({ ...base, mode: "refresh" })).toEqual({ type: "skip", reason: "undetermined" });
    expect(planPushSync({ ...base, permission: "denied" })).toEqual({ type: "skip", reason: "denied" });
    expect(planPushSync({ ...base, permission: "denied", mode: "refresh" })).toEqual({
      type: "skip",
      reason: "denied",
    });
  });

  it("registers without prompting when permission is already granted", () => {
    expect(planPushSync({ ...base, permission: "granted", mode: "refresh" })).toEqual({ type: "register" });
  });
});

describe("pushAlertsAllowed", () => {
  it("stays off after the member disables push, including on the next foreground", () => {
    expect(pushAlertsAllowed("0")).toBe(false);
    expect(pushAlertsAllowed("1")).toBe(true);
    expect(pushAlertsAllowed(null)).toBe(true);
    expect(pushAlertsAllowed(undefined)).toBe(true);
  });
});

describe("shouldRefreshPush", () => {
  it("registers on sign-in and refreshes the token when the session refreshes", () => {
    expect(shouldRefreshPush("SIGNED_IN")).toBe("sign_in");
    expect(shouldRefreshPush("TOKEN_REFRESHED")).toBe("refresh");
    expect(shouldRefreshPush("SIGNED_OUT")).toBe("ignore");
    expect(shouldRefreshPush("INITIAL_SESSION")).toBe("ignore");
  });
});

describe("runPushSync", () => {
  it("asks, then saves the token when the member allows notifications", async () => {
    const requestPermission = vi.fn(async () => "granted" as const);
    const saveToken = vi.fn(async () => undefined);
    const result = await runPushSync(
      deps({
        getPermission: async () => "undetermined",
        requestPermission,
        saveToken,
      }),
      "sign_in",
    );
    expect(result).toEqual({ ok: true, token: "ExponentPushToken[device]" });
    expect(requestPermission).toHaveBeenCalledOnce();
    expect(saveToken).toHaveBeenCalledWith("ExponentPushToken[device]", "ios");
  });

  it("does not save a token when permission is denied", async () => {
    const requestPermission = vi.fn(async () => "denied" as const);
    const saveToken = vi.fn(async () => undefined);
    const result = await runPushSync(
      deps({ getPermission: async () => "undetermined", requestPermission, saveToken }),
      "sign_in",
    );
    expect(result).toEqual({ ok: false, reason: "denied" });
    expect(saveToken).not.toHaveBeenCalled();
  });

  it("does not show the dialog on refresh when permission is still undetermined", async () => {
    const requestPermission = vi.fn(async () => "granted" as const);
    const result = await runPushSync(
      deps({ getPermission: async () => "undetermined", requestPermission }),
      "refresh",
    );
    expect(result).toEqual({ ok: false, reason: "undetermined" });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("skips the dialog when already granted and reports a failed save", async () => {
    const requestPermission = vi.fn(async () => "granted" as const);
    const failed = await runPushSync(
      deps({
        requestPermission,
        saveToken: async () => {
          throw new Error("row level security");
        },
      }),
      "refresh",
    );
    expect(failed).toEqual({ ok: false, reason: "save_failed" });
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it("treats a missing token or a thrown permission read as a soft failure", async () => {
    expect(await runPushSync(deps({ getToken: async () => null }), "sign_in")).toEqual({
      ok: false,
      reason: "no_token",
    });
    expect(await runPushSync(deps({ getToken: async () => { throw new Error("apns"); } }), "sign_in")).toEqual({
      ok: false,
      reason: "no_token",
    });
    expect(
      await runPushSync(deps({ getPermission: async () => { throw new Error("unavailable"); } }), "sign_in"),
    ).toEqual({ ok: false, reason: "denied" });
  });

  it("does nothing when signed out", async () => {
    const getPermission = vi.fn(async () => "granted" as const);
    const result = await runPushSync(deps({ signedIn: false, getPermission }), "sign_in");
    expect(result).toEqual({ ok: false, reason: "signed_out" });
    expect(getPermission).toHaveBeenCalledOnce();
  });
});

describe("unregisterPushToken", () => {
  it("removes the saved device token and ignores a missing one", async () => {
    const remove = vi.fn(async () => undefined);
    await unregisterPushToken("ExponentPushToken[device]", remove);
    await unregisterPushToken(null, remove);
    await unregisterPushToken("", remove);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("ExponentPushToken[device]");
  });
});
