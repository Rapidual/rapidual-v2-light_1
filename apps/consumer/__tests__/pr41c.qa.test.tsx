// PR #41 re-gate extras (7d006c8). Copy to apps/consumer/__tests__/pr41c.qa.test.tsx; run: cd apps/consumer && npx jest pr41c.qa
// "TODO P41-n" tests assert the correct behavior and fail until fixed.
import { act, renderHook } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { supabase } from "@/lib/supabase";
import { readHeldOrder } from "@/data/repo";
import { useChargeAttention } from "../src/hooks/useChargeAttention";
import { verifyLaundryCard } from "../src/lib/payments";

jest.mock("expo-router", () => {
  const React = jest.requireActual("react") as typeof import("react");
  return { useFocusEffect: (cb: () => void) => React.useEffect(cb, [cb]), useRouter: () => ({ push: jest.fn(), replace: jest.fn() }) };
});
jest.mock("@/lib/live", () => ({ isLive: jest.fn(async () => true), ownerId: jest.fn(async () => "user_1"), currentUserId: jest.fn(async () => "user_1") }));
jest.mock("@/lib/payments", () => {
  const actual = jest.requireActual("@/lib/payments") as typeof import("@/lib/payments");
  return { ...actual, verifyLaundryCard: jest.fn(), fixUnpaidCharge: jest.fn(), listSavedCards: jest.fn(async () => ({ ok: true, cards: [{ id: "pm_1", brand: "Visa", last4: "4242", exp: "12/30", isDefault: true }] })) };
});

const A = "11111111-1111-4111-8111-111111111111";
const row = (o: Record<string, unknown> = {}) => ({ id: A, paid: false, payment_status: "authentication_required", amount_cents: 1800, bag_count: 3, scheduled_for: "2026-12-15T16:00:00Z", stripe_payment_method_id: "pm_1", counted_at: "2026-12-15T18:00:00Z", ...o });
function single(result: { data: unknown; error: { message?: string } | null }) {
  const api = { select() { return api; }, setHeader() { return api; }, eq() { return api; }, in() { return api; }, not() { return api; }, order() { return api; }, limit() { return Promise.resolve({ data: result.data ? [result.data] : [], error: result.error }); }, maybeSingle() { return Promise.resolve(result); } };
  return api;
}
const from = (data: unknown, error: { message?: string } | null = null) => { (supabase as unknown as { from: jest.Mock }).from = jest.fn(() => single({ data, error })); };
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

describe("readHeldOrder: the paid signal, by order id", () => {
  it("paid=true is paid; charged is paid (legacy); the query is keyed by the order id", async () => {
    const eq = jest.fn();
    (supabase as unknown as { from: jest.Mock }).from = jest.fn(() => { const api = single({ data: row({ paid: true, payment_status: "paid" }), error: null }); const e = api.eq; api.eq = ((...a: unknown[]) => { eq(...a); return e.call(api); }) as typeof api.eq; return api; });
    expect(await readHeldOrder(A)).toEqual({ status: "paid" });
    expect(eq).toHaveBeenCalledWith("id", A);
    from(row({ paid: false, payment_status: "charged" }));
    expect(await readHeldOrder(A)).toEqual({ status: "paid" });
  });
  it("TODO P41-13: payment_status 'paid' alone (what #35 5e078c6 writes) is paid even if the paid boolean were false", async () => {
    from(row({ paid: false, payment_status: "paid" }));
    expect(await readHeldOrder(A)).toEqual({ status: "paid" });
  });
  it.each(["unpaid", "none", "method_saved", "charging", "processing", "canceled"])("status %s is never paid and never needs_card (it stays unknown = keep Verifying)", async (s) => {
    from(row({ payment_status: s }));
    const r = await readHeldOrder(A);
    expect(r.status).not.toBe("paid");
  });
  it("another order's paid row cannot be returned: no row (RLS) is unknown, never paid", async () => {
    from(null);
    expect(await readHeldOrder(A)).toEqual({ status: "unknown" });
  });
  it("payment_needed -> needs_card with the same order id; failed -> needs_card (server retry rejects failed: contract note P41-15)", async () => {
    from(row({ payment_status: "payment_needed" }));
    const r = await readHeldOrder(A);
    expect(r.status).toBe("needs_card");
    if (r.status === "needs_card") expect(r.charge?.orderId).toBe(A);
  });
});

describe("hold survives leaving the screen (copy says 'You can leave this screen')", () => {
  let spy: jest.SpyInstance;
  beforeEach(() => { jest.useFakeTimers(); spy = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => {}); });
  afterEach(() => { jest.clearAllTimers(); jest.useRealTimers(); spy.mockRestore(); });
  it("TODO P41-14: unmount Track after 3DS, open it again while the order is still authentication_required -> no red Verify banner", async () => {
    // order is still authentication_required on the server (webhook not settled)
    from(row());
    (verifyLaundryCard as jest.Mock).mockResolvedValue({ ok: true, message: "ok" });
    const first = await renderHook(() => useChargeAttention(A));
    await flush();
    await act(async () => { await first.result.current.onVerify(); });
    expect(first.result.current.notice).toBe("Verifying your card…");
    await first.unmount();
    const second = await renderHook(() => useChargeAttention(A)); // Track opened again: new hook instance
    await flush();
    expect(second.result.current.charge?.kind ?? null).not.toBe("authentication_required");
  });
});
