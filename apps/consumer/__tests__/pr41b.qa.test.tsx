// PR #41 re-gate tests (36a2b74, updated for 7d006c8: held order settles only on a positive paid read). Copy to apps/consumer/__tests__/pr41b.qa.test.tsx and run: cd apps/consumer && npx jest pr41b.qa
// Tests named "TODO P41-n" assert the CORRECT behavior and fail until fixed.
import { act, renderHook } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { useChargeAttention } from "../src/hooks/useChargeAttention";
import { loadUnpaidCharge, readHeldOrder } from "../src/data/repo";
import { fixUnpaidCharge, verifyLaundryCard } from "../src/lib/payments";
import { secretFromRetryPayload } from "../src/lib/verifyCardMachine";
import type { UnpaidCharge } from "../src/data/unpaidCharge";

jest.mock("expo-router", () => {
  const React = jest.requireActual("react") as typeof import("react");
  return { useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) };
});
jest.mock("../src/data/repo", () => ({ loadUnpaidCharge: jest.fn(), readHeldOrder: jest.fn() }));
jest.mock("../src/lib/payments", () => {
  const actual = jest.requireActual("../src/lib/payments") as typeof import("../src/lib/payments");
  return { ...actual, verifyLaundryCard: jest.fn(), fixUnpaidCharge: jest.fn() };
});

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const charge = (orderId: string, kind: UnpaidCharge["kind"] = "authentication_required"): UnpaidCharge => ({
  kind, orderId, amountCents: 1800, bagCount: 3, scheduledFor: "2026-12-15T16:00:00Z", brand: "Visa", last4: "4242", blockBooking: false,
});
const auth = (id = A) => ({ status: "charge", charge: charge(id) });
const load = loadUnpaidCharge as jest.Mock;
const read = readHeldOrder as jest.Mock;
const verify = verifyLaundryCard as jest.Mock;
const fix = fixUnpaidCharge as jest.Mock;
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };
const advance = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); await flush(); };
const livePolls = () => { const s = (setInterval as unknown as jest.Mock).mock.results.filter((r, i) => (setInterval as unknown as jest.Mock).mock.calls[i][1] === 3000).map(r => r.value); const c = new Set((clearInterval as unknown as jest.Mock).mock.calls.map(x => x[0])); return s.filter(x => !c.has(x)).length; };

let announce: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(global, "setInterval"); jest.spyOn(global, "clearInterval");
  load.mockReset(); read.mockReset(); verify.mockReset(); fix.mockReset();
  read.mockResolvedValue({ status: "unknown" }); // no positive per-order read unless a test sets one
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {});
});
afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); announce.mockRestore(); });

async function mountHeld(id = A, hookOrderId: string | undefined = id) {
  load.mockResolvedValue(auth(id));
  const h = await renderHook(({ oid }: { oid?: string }) => useChargeAttention(oid), { initialProps: { oid: hookOrderId } });
  await flush();
  verify.mockResolvedValue({ ok: true, message: "Card verified. We'll finish this charge." });
  await act(async () => { await h.result.current.onVerify(); });
  return h;
}
const texts = (h: { result: { current: ReturnType<typeof useChargeAttention> } }) =>
  [h.result.current.toast, h.result.current.notice, h.result.current.message].filter(Boolean).join(" | ");

describe("P41-2 hold: banner stays down, calm notice shown", () => {
  it("after 3DS success: no red banner, notice is 'Verifying your card…', across focus refreshes", async () => {
    const h = await mountHeld();
    expect(h.result.current.charge).toBeNull();
    expect(h.result.current.notice).toBe("Verifying your card…");
    await act(async () => { await h.result.current.refresh(); });
    await act(async () => { await h.result.current.refresh(); });
    expect(h.result.current.charge).toBeNull();
    expect(h.result.current.notice).toBe("Verifying your card…");
  });
  it("pending:true from retry holds the same way and never says verified", async () => {
    load.mockResolvedValue(auth());
    const h = await renderHook(() => useChargeAttention(A));
    await flush();
    verify.mockResolvedValue({ ok: true, message: "Verifying your card…", pending: true });
    await act(async () => { await h.result.current.onVerify(); });
    expect(h.result.current.notice).toBe("Verifying your card…");
    expect(h.result.current.toast).toBeNull();
    expect(announce.mock.calls.flat().join(" ")).not.toMatch(/verified/i);
  });
  it("the visible toast is not 'Card verified' while the notice says verifying (toast field still holds success copy, hidden by the notice)", async () => {
    const h = await mountHeld();
    // Documents state: phase.toast = success while notice = pending. UI prefers notice.
    expect(h.result.current.notice).toBe("Verifying your card…");
  });
});

describe("poll lifecycle", () => {
  it("unmount stops the poll and leaks no timers", async () => {
    const h = await mountHeld();
    expect(livePolls()).toBe(1);
    await h.unmount();
    expect(livePolls()).toBe(0);
    load.mockClear();
    await advance(30_000);
    expect(load).not.toHaveBeenCalled();
  });
  it("poll stops once the held order reads paid (paid=true or payment_status charged/paid) and shows 'Card verified'", async () => {
    const h = await mountHeld();
    read.mockResolvedValue({ status: "paid" });
    load.mockResolvedValue({ status: "empty" });
    await advance(3_000);
    expect(read).toHaveBeenCalledWith(A);
    expect(h.result.current.notice).toBeNull();
    expect(h.result.current.toast).toMatch(/Card verified/);
    expect(livePolls()).toBe(0);
  });
  it("60 s fallback: notice becomes 'Still verifying…', no red banner, polling stops", async () => {
    const h = await mountHeld();
    await advance(60_000);
    expect(h.result.current.notice).toBe("Still verifying your card. You can leave this screen.");
    expect(h.result.current.charge).toBeNull();
    expect(livePolls()).toBe(0);
    load.mockClear();
    await advance(30_000);
    expect(load).not.toHaveBeenCalled();
  });
  it("after the 60 s fallback, a later focus that reads the held order as paid releases the hold", async () => {
    const h = await mountHeld();
    await advance(60_000);
    read.mockResolvedValue({ status: "paid" });
    load.mockResolvedValue({ status: "empty" });
    await act(async () => { await h.result.current.refresh(); });
    expect(h.result.current.notice).toBeNull();
    expect(h.result.current.toast).toMatch(/Card verified/);
  });
  it("NEGATIVE twin: unpaid query empty and no paid read (unknown) keeps 'Verifying your card…' and never says verified", async () => {
    const h = await mountHeld();
    read.mockResolvedValue({ status: "unknown" });
    load.mockResolvedValue({ status: "empty" });
    await advance(9_000);
    expect(h.result.current.notice).toBe("Verifying your card…");
    expect(h.result.current.toast).toBeNull();
    expect(announce.mock.calls.flat().join(" ")).not.toMatch(/verified/i);
    expect(livePolls()).toBe(1);
  });
  it("NEGATIVE twin after the 60 s fallback: a focus with an empty query and no paid read keeps 'Still verifying…' and restarts polling", async () => {
    const h = await mountHeld();
    await advance(60_000);
    read.mockResolvedValue({ status: "unknown" });
    load.mockResolvedValue({ status: "empty" });
    await act(async () => { await h.result.current.refresh(); });
    expect(h.result.current.notice).toBe("Still verifying your card. You can leave this screen.");
    expect(h.result.current.toast).toBeNull();
    expect(announce.mock.calls.flat().join(" ")).not.toMatch(/Card verified/i);
    expect(livePolls()).toBe(1);
  });
  it("a polling error never claims success and keeps the calm notice", async () => {
    const h = await mountHeld();
    load.mockResolvedValue({ status: "error" });
    await advance(9_000);
    expect(h.result.current.notice).toBe("Verifying your card…");
    expect(announce.mock.calls.flat().join(" ")).not.toMatch(/verified/i);
  });
  it("TODO P41-8: the first reload right after 3DS (hideIfStillVerifying) errors -> must not announce 'Card verified'", async () => {
    load.mockResolvedValue(auth());
    const h = await renderHook(() => useChargeAttention(A));
    await flush();
    verify.mockResolvedValue({ ok: true, message: "ok" });
    load.mockResolvedValue({ status: "error" });
    await act(async () => { await h.result.current.onVerify(); });
    expect(texts(h)).not.toMatch(/verified/i);
    expect(announce.mock.calls.flat().join(" ")).not.toMatch(/verified/i);
  });
  it("TODO P41-9: order moved to payment_needed (3DS/charge failed) -> must not say 'Card verified'", async () => {
    const h = await mountHeld();
    load.mockResolvedValue({ status: "charge", charge: charge(A, "payment_needed") });
    await advance(3_000);
    expect(texts(h)).not.toMatch(/verified/i);
    expect(announce.mock.calls.flat().join(" ")).not.toMatch(/verified/i);
  });
  it("TODO P41-9b: order row still authentication_required but the card can't be resolved (load returns empty) -> must not say 'Card verified'", async () => {
    const h = await mountHeld();
    // loadUnpaidCharge returns empty when method id or card brand/last4 is missing, even if payment_status is authentication_required
    load.mockResolvedValue({ status: "empty" });
    await advance(3_000);
    expect(texts(h)).not.toMatch(/verified/i);
  });
});

describe("two orders", () => {
  it("two hook instances keep separate holds", async () => {
    const ha = await mountHeld(A);
    load.mockResolvedValue(auth(B));
    const hb = await renderHook(() => useChargeAttention(B));
    await flush();
    expect(ha.result.current.notice).toBe("Verifying your card…");
    expect(hb.result.current.notice).toBeNull();
    expect(hb.result.current.charge?.orderId).toBe(B);
  });
  it("TODO P41-10: Home (no order id) held on A; query returns newer order B still in authentication_required -> A must not be announced verified", async () => {
    const h = await mountHeld(A, undefined);
    load.mockResolvedValue(auth(B));
    await advance(3_000);
    expect(texts(h)).not.toMatch(/verified/i);
  });
  it("TODO P41-10b: the same hook switches orderId prop from A to B -> A's hold must not carry over", async () => {
    const h = await mountHeld(A);
    load.mockResolvedValue(auth(B));
    await h.rerender({ oid: B });
    await flush();
    expect(h.result.current.charge?.orderId).toBe(B);
  });
});

describe("Update card path", () => {
  it("TODO P41-11: card updated (ok, not pending) while the order is still authentication_required -> hold/poll like Verify, banner stays down on next focus", async () => {
    load.mockResolvedValue(auth());
    const h = await renderHook(() => useChargeAttention(A));
    await flush();
    verify.mockResolvedValue({ ok: false, reason: "needs_card", message: "no secret" });
    fix.mockResolvedValue({ ok: true, message: "Card updated. We'll retry this charge." });
    await act(async () => { await h.result.current.onVerify(); });
    expect(h.result.current.charge).toBeNull();
    await act(async () => { await h.result.current.refresh(); });
    expect(h.result.current.charge).toBeNull();
  });
});

describe("retry payload classification (P41-5, P41-7)", () => {
  it("pending:true is pending, code authentication_required wins over pending, settled only for ok:true", () => {
    expect(secretFromRetryPayload({ ok: true, pending: true })).toEqual({ kind: "pending" });
    expect(secretFromRetryPayload({ ok: true })).toEqual({ kind: "settled" });
    expect(secretFromRetryPayload({ ok: true, code: "authentication_required", clientSecret: "s" })).toEqual({ kind: "secret", clientSecret: "s" });
    expect(secretFromRetryPayload({ ok: false, clientSecret: "s" })).toEqual({ kind: "none" }); // no code -> secret ignored
    expect(secretFromRetryPayload({ ok: false, code: "payment_needed" })).toEqual({ kind: "none" });
  });
});
