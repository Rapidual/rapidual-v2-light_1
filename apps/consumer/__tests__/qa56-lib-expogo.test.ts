// Expo Go must fail closed before stripe-charge-cart, so no pending_payment row is created.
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
  default: { executionEnvironment: "storeClient" },
  ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));

const item = [{ productId: "wm1", retailerId: "walmart", name: "Whole Milk, 1 gal", qty: 1, unitPriceCents: 348 }];

describe("Expo Go cart checkout", () => {
  beforeEach(() => {
    resetCheckoutAttemptForTests();
    mockInvoke.mockReset();
    mockInit.mockReset();
    mockPresent.mockReset();
  });

  it("a live backend is still ok:false and the sheet never opens", async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, clientSecret: "pi_secret", retailOrderId: "ro_1" }, error: null });
    const res = await presentCartPayment(item);
    expect(res.ok).toBe(false);
    expect(res.message).toMatch(/Nothing was charged/);
    expect(res.message).not.toMatch(/simulated/i);
    expect(mockInit).not.toHaveBeenCalled();
    expect(mockPresent).not.toHaveBeenCalled();
  });

  it("does not call stripe-charge-cart", async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, clientSecret: "pi_secret", retailOrderId: "ro_1" }, error: null });
    await presentCartPayment(item);
    expect(mockInvoke).not.toHaveBeenCalled();
  });
});
