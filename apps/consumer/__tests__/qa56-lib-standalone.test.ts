// QA gate for cart failure, rewritten onto #43's presentCartPayment.
// Non-2xx uses the real FunctionsHttpError, whose context is a Response.
import { FunctionsHttpError } from "@supabase/supabase-js";
import { presentCartPayment } from "../src/lib/payments";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() } },
}));
const mockInit = jest.fn();
const mockPresent = jest.fn();
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: (...a: unknown[]) => mockInit(...a),
  presentPaymentSheet: (...a: unknown[]) => mockPresent(...a),
}));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { executionEnvironment: "standalone" },
  ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));

const item = [{ productId: "wm1", retailerId: "walmart", name: "Whole Milk, 1 gal", qty: 1, unitPriceCents: 348 }];
const GOOD = { data: { ok: true, clientSecret: "pi_x_secret_y", retailOrderId: "ro_1", amountCents: 348 }, error: null };
const FAILED = "The payment didn't go through. Nothing was charged. Try again.";

function httpError(status: number, body: Record<string, unknown>): FunctionsHttpError {
  return new FunctionsHttpError(new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  }));
}

const failures: [string, () => void][] = [
  ["F1 network error (FunctionsFetchError)", () => mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" } })],
  ["F2 relay error (FunctionsRelayError)", () => mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsRelayError", message: "relay" } })],
  ["F3 invoke throws (offline)", () => mockInvoke.mockRejectedValue(new TypeError("Network request failed"))],
  ["F4 404 function not deployed", () => mockInvoke.mockResolvedValue({ data: null, error: httpError(404, { message: "not found" }) })],
  ["F5 500 real FunctionsHttpError", () => mockInvoke.mockResolvedValue({ data: null, error: httpError(500, { message: "No such payment_intent: pi_123_secret_abc" }) })],
  ["F6 401 real FunctionsHttpError", () => mockInvoke.mockResolvedValue({ data: null, error: httpError(401, { message: "No such customer: cus_123" }) })],
  ["F7 400 real FunctionsHttpError", () => mockInvoke.mockResolvedValue({ data: null, error: httpError(400, { message: "idempotency_error: keys do not match" }) })],
  ["F8 200 ok:false not_configured", () => mockInvoke.mockResolvedValue({ data: { ok: false, code: "not_configured", message: "Stripe is not configured" }, error: null })],
  ["F9 200 ok:false with message", () => mockInvoke.mockResolvedValue({ data: { ok: false, message: "Could not load prices" }, error: null })],
  ["F10 200 ok:true but no clientSecret", () => mockInvoke.mockResolvedValue({ data: { ok: true, retailOrderId: "ro_1" }, error: null })],
  ["F11 200 null data", () => mockInvoke.mockResolvedValue({ data: null, error: null })],
  ["F11b 200 ok:false even with a clientSecret present", () => mockInvoke.mockResolvedValue({ data: { ok: false, message: "Order create failed", clientSecret: "pi_x_secret_y" }, error: null })],
  ["F12 initPaymentSheet error", () => { mockInvoke.mockResolvedValue(GOOD); mockInit.mockResolvedValue({ error: { code: "Failed", message: "No such payment_intent: pi_123_secret_abc" } }); }],
  ["F13 PaymentSheet decline", () => { mockInvoke.mockResolvedValue(GOOD); mockInit.mockResolvedValue({}); mockPresent.mockResolvedValue({ error: { code: "Failed", message: "Your card was declined." } }); }],
  ["F14 PaymentSheet cancel", () => { mockInvoke.mockResolvedValue(GOOD); mockInit.mockResolvedValue({}); mockPresent.mockResolvedValue({ error: { code: "Canceled", message: "The payment flow has been canceled" } }); }],
  ["F15 presentPaymentSheet throws", () => { mockInvoke.mockResolvedValue(GOOD); mockInit.mockResolvedValue({}); mockPresent.mockRejectedValue(new Error("No such payment_intent: pi_9_secret_z")); }],
  ["F16 presentPaymentSheet throws empty message", () => { mockInvoke.mockResolvedValue(GOOD); mockInit.mockResolvedValue({}); mockPresent.mockRejectedValue(new Error("")); }],
];

describe("cart checkout failures stay unpaid", () => {
  beforeEach(() => {
    resetCheckoutAttemptForTests();
    mockInvoke.mockReset();
    mockInit.mockReset();
    mockPresent.mockReset();
  });

  it.each(failures)("%s", async (_name, arrange) => {
    arrange();
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message.trim().length).toBeGreaterThan(0);
    expect(res.message).not.toMatch(/simulated/i);
    expect(res.message).not.toMatch(/order placed/i);
  });

  it.each(failures.filter(([name]) => /^F(1|2|3|4|5|6|7|8|9|10|11|11b)\s/.test(name)))(
    "sheet never opened for a pre-sheet failure: %s",
    async (_name, arrange) => {
      arrange();
      await presentCartPayment(item);
      expect(mockInit).not.toHaveBeenCalled();
      expect(mockPresent).not.toHaveBeenCalled();
    },
  );

  it.each(failures)("copy is customer-safe: %s", async (_name, arrange) => {
    arrange();
    const res = await presentCartPayment(item);
    expect(res.message).not.toMatch(/non-2xx|Edge Function|FunctionsHttpError|No such |idempotency|_secret_|\[object/i);
  });

  it("a real 500 PaymentIntent failure uses the plain sentence", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: httpError(500, { message: "No such payment_intent: pi_123_secret_abc" }) });
    const res = await presentCartPayment(item);
    expect(res).toMatchObject({ ok: false, message: FAILED });
    expect(mockInvoke).toHaveBeenCalledWith("stripe-charge-cart", expect.anything());
  });

  it("reports success only after PaymentSheet completes", async () => {
    mockInvoke.mockResolvedValue(GOOD);
    mockInit.mockResolvedValue({});
    mockPresent.mockResolvedValue({});
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(true);
    expect(res.message).toBe("Payment complete.");
    expect(res.retailOrderId).toBe("ro_1");
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockPresent).toHaveBeenCalledTimes(1);
  });

  it("never ok:true before the sheet resolves", async () => {
    mockInvoke.mockResolvedValue(GOOD);
    mockInit.mockResolvedValue({});
    let release: (value: unknown) => void = () => undefined;
    mockPresent.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    let settled = false;
    const pending = presentCartPayment(item).then((result) => {
      settled = true;
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    release({ error: { code: "Canceled", message: "canceled" } });
    expect((await pending).ok).toBe(false);
  });

  it("__DEV__ true or false makes no difference", async () => {
    const g = globalThis as unknown as { __DEV__: boolean };
    const prev = g.__DEV__;
    for (const dev of [true, false]) {
      g.__DEV__ = dev;
      mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError", message: "x" } });
      expect((await presentCartPayment(item)).ok).toBe(false);
    }
    g.__DEV__ = prev;
  });
});
