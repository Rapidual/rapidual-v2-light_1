import { describe, it, expect, vi } from "vitest";
import { countedChargeNotice, notifyCountedCharge, postCustomerPush } from "./charges";

const counted = {
  bagCount: 3,
  bookedBagCount: 3,
  amountCents: 1800,
  brand: "visa",
  last4: "4242",
  scheduledFor: "2026-06-01T18:00:00Z",
};

describe("counted charge push", () => {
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
    expect(countedChargeNotice({ ...counted, brand: "", last4: "" })).toBeNull();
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
