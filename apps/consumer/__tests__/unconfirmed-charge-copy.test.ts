const mockInvoke = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) } } }));

import { chargeCart, paymentSheetFailure, resetCheckoutBackoffForTests, setCheckoutBackoffForTests, setCheckoutTimeoutForTests, resetCheckoutTimeoutForTests, UNCONFIRMED } from "../src/lib/cartCharge";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
import { presentCartPayment as webCartPayment } from "../src/lib/payments.web";

const MILK = { productId: "wm1", retailerId: "walmart", name: "Milk", qty: 1, unitPriceCents: 348 };
const NO_CHARGE = /not (been )?charged|nothing (else )?was charged|n't been charged|no charge/i;
const http = (status: number, code?: string) => ({ data: code ? { ok: false, code } : null, error: { name: "FunctionsHttpError", context: { status } } });

beforeEach(() => { mockInvoke.mockReset(); resetCheckoutAttemptForTests(); setCheckoutBackoffForTests(0); });
afterAll(() => { resetCheckoutBackoffForTests(); resetCheckoutTimeoutForTests(); });

const messageFor = async (response: unknown) => {
  mockInvoke.mockImplementation(async () => { if (response instanceof Error) throw response; return response; });
  const result = await chargeCart([MILK]);
  expect(result.ok).toBe(false);
  return result.message;
};

it.each([
  ["no connection", { data: null, error: { name: "FunctionsFetchError", message: "x" } }],
  ["the request throws", new Error("socket hang up")],
  ["a server error", http(500)],
  ["a gateway error", http(502)],
  ["still busy after a retry", http(503)],
  ["no such function", http(404)],
  ["a payment the server reset", http(500, "checkout_restart")],
  ["a checkout that timed out", http(409, "checkout_restart")],
  ["a used checkout id", http(409, "checkout_conflict")],
  ["an ok reply with no payment in it", { data: { ok: true }, error: null }],
])("%s: does not say whether the card was charged", async (_name, response) => {
  expect(await messageFor(response)).not.toMatch(NO_CHARGE);
});

it("a request that never answers does not say either", async () => {
  setCheckoutTimeoutForTests(5);
  mockInvoke.mockImplementation(() => new Promise(() => undefined));
  expect((await chargeCart([MILK])).message).not.toMatch(NO_CHARGE);
});

it.each([
  ["declined", http(402, "declined")],
  ["the route is no longer valid", http(400, "route_invalid")],
  ["payments are off", { data: { ok: false, code: "not_configured" }, error: null }],
])("our server refused it (%s): says so", async (_name, response) => {
  expect(await messageFor(response)).toMatch(/You have not been charged/);
});

it.each([
  ["timed out", { code: "Timeout", message: "The payment has timed out." }],
  ["failed", { code: "Failed", message: "There was an unexpected error" }],
  ["already succeeded", { code: "Failed", message: "status of succeeded", stripeErrorCode: "payment_intent_unexpected_state" }],
  ["no error at all", undefined],
])("the payment sheet %s: sends the customer to Orders first", (_name, error) => {
  expect(paymentSheetFailure(error)).toBe(UNCONFIRMED);
});

it.each([
  ["closed by the customer", { code: "Canceled", message: "canceled" }],
  ["declined in the sheet", { code: "Failed", message: "Your card was declined." }],
])("the payment sheet %s: makes no claim", (_name, error) => {
  expect(paymentSheetFailure(error)).not.toMatch(NO_CHARGE);
});

it("the web page makes no claim", async () => {
  expect((await webCartPayment([MILK])).message).not.toMatch(NO_CHARGE);
});
