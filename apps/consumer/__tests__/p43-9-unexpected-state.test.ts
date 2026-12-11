/** P43-9: no sheet error retires the attempt id, including canceled text. Only 409 checkout_restart does. */
import AsyncStorage from "@react-native-async-storage/async-storage";
jest.mock("../src/lib/supabase", () => ({ supabase: { functions: { invoke: jest.fn() } } }));
import { applyPaymentSheetError } from "../src/lib/cartCharge";
import { checkoutAttemptIdForCart, resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
const items = [{ productId: "wm1", retailerId: "walmart", name: "Milk", qty: 2, unitPriceCents: 348 }];
const cases: [string, any, boolean][] = [
  ["generic message", { code: "Failed", message: "An unexpected error occurred.", stripeErrorCode: "payment_intent_unexpected_state" }, false],
  ["missing message", { code: "Failed", stripeErrorCode: "payment_intent_unexpected_state" }, false],
  ["succeeded text", { code: "Failed", message: "PaymentIntent has a status of succeeded.", stripeErrorCode: "payment_intent_unexpected_state" }, false],
  ["canceled text", { code: "Failed", message: "PaymentIntent has a status of canceled.", stripeErrorCode: "payment_intent_unexpected_state" }, false],
];
describe.each(cases)("unexpected_state: %s", (_n, err, retires) => {
  it(retires ? "retires" : "keeps the id", async () => {
    resetCheckoutAttemptForTests(); await AsyncStorage.clear();
    const a = checkoutAttemptIdForCart(items);
    const out = applyPaymentSheetError(err);
    const b = checkoutAttemptIdForCart(items);
    expect(out.finished).toBe(retires); expect(b === a).toBe(!retires);
  });
});
