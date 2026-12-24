/** P32-5 on the client: 409 checkout_restart must retire the in-memory AND the persisted (AsyncStorage) id; 500 checkout_restart must keep both. Drop into apps/consumer/__tests__/. */
import AsyncStorage from "@react-native-async-storage/async-storage";
const mockInvoke = jest.fn();
jest.mock("../src/lib/supabase", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));
import { chargeCart, setCheckoutBackoffForTests } from "../src/lib/cartCharge";
import { forgetCheckoutAttemptMemory, resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
const KEY = "rapidual.checkoutAttempt";
const items = [{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }];
const http = (status: number, body: unknown) => ({ data: null, error: { name: "FunctionsHttpError", message: "non-2xx", context: { status, json: async () => body } } });
const ids = () => mockInvoke.mock.calls.map((c) => (c[1] as { body: { checkoutAttemptId: string } }).body.checkoutAttemptId);
const drain = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
beforeEach(async () => { mockInvoke.mockReset(); resetCheckoutAttemptForTests(); setCheckoutBackoffForTests(1); await AsyncStorage.clear(); await drain(); });

it("S1 409 checkout_restart: storage is cleared and the next tap (even after a kill) is a NEW id", async () => {
  mockInvoke.mockResolvedValue(http(409, { ok: false, code: "checkout_restart", message: "This checkout was canceled. Start a new checkout." }));
  await chargeCart(items); await drain();
  expect(await AsyncStorage.getItem(KEY)).toBeNull();
  forgetCheckoutAttemptMemory(); await chargeCart(items); await chargeCart(items);
  expect(ids()[1]).not.toBe(ids()[0]);
});
it("S2 500 checkout_restart paymentCancelled keeps memory and storage; after a kill the same id is restored", async () => {
  mockInvoke.mockResolvedValue(http(500, { ok: false, code: "checkout_restart", paymentCancelled: true }));
  await chargeCart(items); await drain();
  const first = JSON.parse((await AsyncStorage.getItem(KEY)) as string).id;
  forgetCheckoutAttemptMemory(); await chargeCart(items);
  expect(ids()[0]).toBe(first); expect(ids()[1]).toBe(first);
});
it("S3 plain 500 and 503 keep the persisted id", async () => {
  mockInvoke.mockResolvedValueOnce(http(500, { ok: false, code: "checkout_failed" })).mockResolvedValueOnce(http(503, { ok: false, code: "checkout_unavailable" })).mockResolvedValueOnce(http(503, { ok: false, code: "checkout_unavailable" }));
  await chargeCart(items); await chargeCart(items); await drain();
  expect(new Set(ids()).size).toBe(1); expect(await AsyncStorage.getItem(KEY)).not.toBeNull();
});
