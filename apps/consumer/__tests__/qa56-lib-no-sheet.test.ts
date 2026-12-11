// A native build whose PaymentSheet module is missing must not create a cart PaymentIntent.
import { presentCartPayment } from "../src/lib/payments";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";

const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() } },
}));
jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { executionEnvironment: "standalone" },
  ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));

const item = [{ productId: "wm1", retailerId: "walmart", name: "Whole Milk, 1 gal", qty: 1, unitPriceCents: 348 }];

describe("cart checkout without PaymentSheet", () => {
  beforeEach(() => {
    resetCheckoutAttemptForTests();
    mockInvoke.mockReset();
  });

  it("refuses before stripe-charge-cart", async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, clientSecret: "pi_secret", retailOrderId: "ro_1" }, error: null });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/Nothing was charged/);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
