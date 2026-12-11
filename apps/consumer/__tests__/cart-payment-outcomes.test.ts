import { presentCartPayment } from "../src/lib/payments";

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
    auth: { getSession: jest.fn() },
  },
}));

const mockInit = jest.fn();
const mockPresent = jest.fn();
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: (...args: unknown[]) => mockInit(...args),
  presentPaymentSheet: (...args: unknown[]) => mockPresent(...args),
}));

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { executionEnvironment: "standalone" },
  ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));

const item = [{ productId: "p1", retailerId: "r1", name: "x", qty: 1, unitPriceCents: 500 }];

const secret = {
  data: { ok: true, clientSecret: "pi_secret_test", retailOrderId: "ord_1" },
  error: null,
};

describe("cart checkout failure outcomes", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    mockInit.mockReset();
    mockPresent.mockReset();
  });

  it("not_configured is a failure even when __DEV__ is on", async () => {
    expect(__DEV__).toBe(true);
    mockInvoke.mockResolvedValue({
      data: { ok: false, code: "not_configured", message: "Stripe is not configured" },
      error: null,
    });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Payments aren't available right now. Nothing was charged.");
  });

  it("a non-2xx response is a failure", async () => {
    mockInvoke.mockResolvedValue({
      data: { ok: false, message: "Could not load prices" },
      error: { name: "FunctionsHttpError", message: "Internal Server Error", context: { status: 500 } },
    });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Could not load prices");
  });

  it("a missing client secret is a failure", async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, retailOrderId: "ord_1" }, error: null });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Checkout failed. Nothing was charged.");
  });

  it("a PaymentSheet cancel is a failure", async () => {
    mockInvoke.mockResolvedValue(secret);
    mockInit.mockResolvedValue({});
    mockPresent.mockResolvedValue({ error: { code: "Canceled", message: "The payment flow has been canceled" } });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Checkout was canceled. Nothing was charged.");
  });

  it("a PaymentSheet error is a failure", async () => {
    mockInvoke.mockResolvedValue(secret);
    mockInit.mockResolvedValue({ error: { code: "Failed", message: "Your card was declined." } });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toBe("Your card was declined.");
    expect(mockPresent).not.toHaveBeenCalled();
  });

  it("reports success only after PaymentSheet completes", async () => {
    mockInvoke.mockResolvedValue(secret);
    mockInit.mockResolvedValue({});
    mockPresent.mockResolvedValue({});
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(true);
    expect(res.message).toBe("Payment complete.");
    expect(res.retailOrderId).toBe("ord_1");
  });
});
