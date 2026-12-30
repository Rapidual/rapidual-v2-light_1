import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkLinkTip, payLinkTip, stripeKey } from "./linkTip";

const TAP = { token: "rdl1.x.y", amountCents: 400, confirmationToken: "ctoken_local1", attemptId: "a" }, TIP = "b1400000-0000-4000-8000-000000000001";
const now = async () => undefined;
/** Answers in order. "line" is a dropped connection. */
function server(...answers: ([number, unknown] | "line")[]) {
  const asked: Record<string, unknown>[] = [];
  const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    asked.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    const a = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (a === "line") throw new TypeError("network");
    return new Response(JSON.stringify(a[1]), { status: a[0] });
  });
  return { f: f as unknown as typeof fetch, asked };
}
beforeEach(() => { vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.test"); vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon"); });
afterEach(() => vi.unstubAllEnvs());

describe("sending a tip", () => {
  it("sends the link, an amount, and the card's token. No order, no driver, no name", async () => {
    const s = server([200, { ok: true, tip: { state: "paid", amountCents: 400 } }]);
    expect(await payLinkTip(TAP, s.f, now)).toEqual({ kind: "paid", tip: { state: "paid", amountCents: 400 } });
    expect(Object.keys(s.asked[0]!).sort()).toEqual(["action", "amountCents", "attemptId", "confirmationToken", "token"]);
  });
  it("asks again with the same tap when the line drops", async () => {
    const s = server("line", "line", [200, { ok: true, tip: { state: "paid", amountCents: 400 } }]);
    expect((await payLinkTip(TAP, s.f, now))?.kind).toBe("paid");
    expect(new Set(s.asked.map((a) => JSON.stringify(a))).size).toBe(1);
  });
  it("only looks, once it knows which tip it is", async () => {
    const s = server([503, { ok: false, code: "unknown", tipId: TIP }], [200, { ok: true, tip: { state: "paid", amountCents: 400 } }]);
    expect((await payLinkTip(TAP, s.f, now))?.kind).toBe("paid");
    expect(s.asked[1]).toEqual({ action: "tip_check", token: TAP.token, tipId: TIP });
  });
  it("doesn't call it failed when nobody could say", async () => {
    expect(await payLinkTip(TAP, server("line").f, now)).toBeNull();
    expect(await checkLinkTip(TAP.token, TIP, server([502, { message: "bad gateway" }]).f, now)).toBeNull();
  });
  it("tells a card to change from a page that's done", async () => {
    expect(await payLinkTip(TAP, server([402, { ok: false, code: "declined", message: "No" }]).f, now)).toEqual({ kind: "no", message: "No", done: false });
    for (const code of ["already", "closed", "limit", "expired", "disabled"]) expect(await payLinkTip(TAP, server([409, { ok: false, code, message: "No" }]).f, now)).toMatchObject({ kind: "no", done: true });
    expect(await payLinkTip(TAP, server([402, { ok: false, code: "authentication_required", clientSecret: "s", tipId: TIP }]).f, now)).toEqual({ kind: "bank", clientSecret: "s", tipId: TIP });
  });
  it("needs a publishable key, and never takes a secret one", () => {
    expect(stripeKey()).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "sk_test_abc"); expect(stripeKey()).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "pk_test_abc"); expect(stripeKey()).toBe("pk_test_abc");
  });
});
