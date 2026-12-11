/** J3 (cart-failure-handling.md): Expo Go must fail closed. Own file so the Expo Go constant is the only environment. Drop into apps/consumer/__tests__/. */
const mockInvoke = jest.fn();
jest.mock("expo-constants", () => ({ __esModule: true, default: { executionEnvironment: "storeClient" }, ExecutionEnvironment: { StoreClient: "storeClient" } }));
jest.mock("../src/lib/supabase", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));
const mockSheet = jest.fn();
jest.mock("@stripe/stripe-react-native", () => ({ initPaymentSheet: (...a: unknown[]) => mockSheet(...a), presentPaymentSheet: (...a: unknown[]) => mockSheet(...a) }), { virtual: true });
import { presentCartPayment } from "../src/lib/payments";

it("J3 Expo Go: cart checkout fails closed, no sheet, nothing simulated", async () => {
  mockInvoke.mockResolvedValue({ data: { ok: true, retailOrderId: "o", clientSecret: "pi_1_secret_x", amountCents: 696 }, error: null });
  const res = await presentCartPayment([{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }]);
  expect(res.ok).toBe(false);
  expect(res.message).toMatch(/Nothing was charged/);
  expect(mockSheet).not.toHaveBeenCalled();
  expect(mockInvoke).not.toHaveBeenCalled();
});
it("J3b Expo Go and the function is missing: still ok:false, and still no charge call", async () => {
  mockInvoke.mockResolvedValue({ data: null, error: { name: "FunctionsFetchError", message: "x" } });
  const res = await presentCartPayment([{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }]);
  expect(res.ok).toBe(false);
  expect(mockInvoke).not.toHaveBeenCalled();
});
