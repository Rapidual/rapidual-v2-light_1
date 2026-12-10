import { describe, it, expect, vi } from "vitest";
import { countedChargeNotice, notifyCountedCharge, postCustomerPush } from "./charges";

describe("counted charge push", () => {
  it("uses the stored charge amount", () => {
    expect(countedChargeNotice(3, 1800)).toEqual({
      title: "WashHQ counted 3 bags",
      body: "WashHQ counted 3 bags · $18.00 charged",
    });
    expect(countedChargeNotice(1, 1530).body).toBe("WashHQ counted 1 bag · $15.30 charged");
  });

  it("sends once when the charge first settles and swallows a push failure", async () => {
    const post = vi.fn(async (_payload: { userId: string; title: string; body: string }) => ({ ok: true }));
    const first = await notifyCountedCharge(
      { transitioned: true, userId: "user_1", bagCount: 3, amountCents: 1800 },
      post,
    );
    const again = await notifyCountedCharge(
      { transitioned: false, userId: "user_1", bagCount: 3, amountCents: 1800 },
      post,
    );
    expect(first).toEqual({ sent: true });
    expect(again).toEqual({ sent: false });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toMatchObject({
      userId: "user_1",
      body: "WashHQ counted 3 bags · $18.00 charged",
    });

    const failing = vi.fn(async () => {
      throw new Error("expo down");
    });
    await expect(
      notifyCountedCharge({ transitioned: true, userId: "user_1", bagCount: 3, amountCents: 1800 }, failing),
    ).resolves.toEqual({ sent: false });
  });

  it("does not throw when the push endpoint is down", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network");
    });
    await expect(
      postCustomerPush(fetchImpl, { supabaseUrl: "https://example.supabase.co", pushSecret: "secret" }, {
        userId: "user_1",
        title: "WashHQ counted 3 bags",
        body: "WashHQ counted 3 bags · $18.00 charged",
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
