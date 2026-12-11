// B-217, rewritten for the #39/#43 checkout (chargeCart + PaymentSheet).
// A failed stripe-charge-cart call must not report a placed order.
import { presentCartPayment } from "../src/lib/payments";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() } },
}));
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: jest.fn(),
  presentPaymentSheet: jest.fn(),
}));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { executionEnvironment: "standalone" },
  ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));

const item = [{ productId: "p1", retailerId: "r1", name: "x", qty: 1, unitPriceCents: 500 }];

describe("B-217 cart checkout must not fake success", () => {
  beforeEach(() => {
    resetCheckoutAttemptForTests();
    mockInvoke.mockReset();
  });

  it("airplane mode (FunctionsFetchError) -> ok false", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError", message: "Failed to send a request to the Edge Function" } });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).not.toMatch(/simulated/i);
    expect(mockInvoke).toHaveBeenCalledTimes(1);
  });
  it("function not deployed (404) -> ok false", async () => {
    mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsHttpError", message: "not found", context: { status: 404 } } });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).not.toMatch(/simulated/i);
  });
  it("mockInvoke throws (offline) -> ok false", async () => {
    mockInvoke.mockRejectedValue(new TypeError("Network request failed"));
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).not.toMatch(/simulated/i);
  });
});
