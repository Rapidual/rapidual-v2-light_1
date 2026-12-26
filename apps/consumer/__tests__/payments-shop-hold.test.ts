/** The app threw away the order's id in the server's reply, so ordering from a store could never finish. */
const mockInvoke = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));
const mockSheet = { initPaymentSheet: jest.fn(async () => ({})), presentPaymentSheet: jest.fn(async (): Promise<{ error?: { code: string } }> => ({})) };
jest.mock("@stripe/stripe-react-native", () => mockSheet);

import { holdForSameDay } from "@/lib/payments";

const order = { requestId: "r", addressId: "a", items: [{ itemId: "p", qty: 1 }], seenCents: 3832, bundle: false, door: { handoff: "door", gateCode: "", note: "" } };
const reply = { ok: true, orderId: "o1", state: "placing", amountCents: 3832, clientSecret: "pi_1_secret_2", customer: "cus_1", ephemeralKey: "ek_1" };
beforeEach(() => { jest.clearAllMocks(); mockInvoke.mockResolvedValue({ data: reply, error: null }); });

it("holds the card and gives back the order", async () => {
  expect(await holdForSameDay(order)).toEqual({ ok: true, orderId: "o1" });
  expect(mockSheet.initPaymentSheet).toHaveBeenCalledWith(expect.objectContaining({ paymentIntentClientSecret: "pi_1_secret_2", customerId: "cus_1" }));
  expect(mockInvoke).toHaveBeenLastCalledWith("shop-checkout", { body: { action: "confirm", orderId: "o1" } });
});

it("keeps the order's id when they close the card sheet, so it can be let go", async () => {
  mockSheet.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Canceled" } });
  expect(await holdForSameDay(order)).toEqual({ ok: false, orderId: "o1", code: "canceled", message: "Nothing was ordered. Your cart is still here." });
});

it("asks the server before calling it a failure, since the bank may have said yes", async () => {
  mockSheet.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Failed" } });
  expect(await holdForSameDay(order)).toEqual({ ok: true, orderId: "o1" });
  mockSheet.presentPaymentSheet.mockResolvedValueOnce({ error: { code: "Failed" } });
  mockInvoke.mockResolvedValueOnce({ data: reply, error: null }).mockResolvedValueOnce({ data: { ok: false, code: "no_hold" }, error: null });
  expect(await holdForSameDay(order)).toMatchObject({ ok: false, orderId: "o1", code: null });
});
