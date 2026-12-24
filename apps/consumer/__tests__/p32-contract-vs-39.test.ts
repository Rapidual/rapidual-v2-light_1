/** PR #32 d58f923 server contract vs the #39 client (deb8740): scripted server answers shaped exactly like the real function bodies/statuses. */
const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({ supabase: { functions: { invoke: (...a: any[]) => mockInvoke(...a) } } }));
import { chargeCart, setCheckoutBackoffForTests } from "../src/lib/cartCharge";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
const items = [{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }];
const http = (status: number, body: unknown) => ({ data: null, error: { name: "FunctionsHttpError", message: "non-2xx", context: { status, json: async () => body } } });
const ids = () => mockInvoke.mock.calls.map((c) => c[1].body.checkoutAttemptId as string);
beforeEach(() => { mockInvoke.mockReset(); resetCheckoutAttemptForTests(); setCheckoutBackoffForTests(1); });

it("C1 409 already_paid {code, retailOrderId}: success, no sheet, next checkout is a NEW id", async () => {
  mockInvoke.mockResolvedValueOnce(http(409, { code: "already_paid", retailOrderId: "o1" }));
  const r: any = await chargeCart(items);
  expect(r).toMatchObject({ ok: true, kind: "already_paid", retailOrderId: "o1" });
  mockInvoke.mockResolvedValueOnce({ data: { ok: true, retailOrderId: "o2", clientSecret: "pi_x_secret_y", amountCents: 696 }, error: null });
  await chargeCart(items); expect(new Set(ids()).size).toBe(2);
});
it("C2 409 checkout_conflict {code}: failure message, id retired for the next tap", async () => {
  mockInvoke.mockResolvedValueOnce(http(409, { code: "checkout_conflict" }));
  const r: any = await chargeCart(items); expect(r.ok).toBe(false); expect(r.message).toMatch(/different cart/);
  mockInvoke.mockResolvedValueOnce(http(500, { ok: false, code: "checkout_failed" })); await chargeCart(items); expect(new Set(ids()).size).toBe(2);
});
it("C3 500 checkout_restart paymentCancelled:true keeps the id (server rolled the PI key, same id is right)", async () => {
  mockInvoke.mockResolvedValue(http(500, { ok: false, code: "checkout_restart", paymentCancelled: true, message: "x" }));
  const r: any = await chargeCart(items); expect(r.ok).toBe(false); await chargeCart(items); expect(new Set(ids()).size).toBe(1);
});
it("C4 500 cancel_not_recorded / payment_retrieve_failed / checkout_flag_invalid: generic failure, same id", async () => {
  for (const code of ["cancel_not_recorded", "payment_retrieve_failed", "checkout_flag_invalid", "cancel_failed"]) {
    mockInvoke.mockResolvedValueOnce(http(500, { ok: false, code, message: "m" })); const r: any = await chargeCart(items); expect(r.ok).toBe(false);
  }
  expect(new Set(ids()).size).toBe(1);
});
it("C5 400 idempotency_key_mismatch (cannot happen: client sends equal body+header): generic failure, no crash", async () => {
  mockInvoke.mockResolvedValueOnce(http(400, { ok: false, code: "idempotency_key_mismatch", message: "m" }));
  const r: any = await chargeCart(items); expect(r.ok).toBe(false);
  const c = mockInvoke.mock.calls[0][1]; expect(c.headers["Idempotency-Key"]).toBe(c.body.checkoutAttemptId);
});
it("C6 409 checkout_restart (server: this order was canceled, e.g. by the #36 sweep) must retire the id so the next tap is a NEW checkout", async () => {
  mockInvoke.mockResolvedValue(http(409, { ok: false, code: "checkout_restart", message: "This checkout was canceled. Start a new checkout." }));
  await chargeCart(items); await chargeCart(items); await chargeCart(items);
  expect(new Set(ids()).size).toBeGreaterThan(1);   // FAILS on deb8740: every tap re-sends the same dead id and gets 409 again
});
it("C7 503 checkout_unavailable: one retry with the same id", async () => {
  mockInvoke.mockResolvedValueOnce(http(503, { ok: false, code: "checkout_unavailable" })).mockResolvedValueOnce({ data: { ok: true, retailOrderId: "o", clientSecret: "pi_a_secret_b", amountCents: 696 }, error: null });
  const r: any = await chargeCart(items); expect(r.kind).toBe("needs_sheet"); expect(new Set(ids()).size).toBe(1); expect(ids().length).toBe(2);
});
