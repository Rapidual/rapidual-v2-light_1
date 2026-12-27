const mockBack = jest.fn(async () => true);
jest.mock("@stripe/stripe-react-native", () => ({ handleURLCallback: (...a: unknown[]) => mockBack(...(a as [])) }));
import { APPLE_PAY, paySheet, saveSheet, STRIPE_RETURN } from "@/lib/cardSheet";
import { redirectSystemPath } from "../app/+native-intent";
import config from "../app.config";

beforeEach(() => jest.clearAllMocks());

it("offers only what the server can charge", () => {
  // Saving a card with a way back lets Stripe offer Cash App. The wash is charged to a card, so that would fail afterward.
  expect(saveSheet("seti_1_secret_1")).not.toHaveProperty("returnURL");
  expect(saveSheet("seti_1_secret_1")).toMatchObject({ link: { display: "never" }, setupIntentClientSecret: "seti_1_secret_1" });
  expect(paySheet("pi_1_secret_1")).toMatchObject({ link: { display: "never" }, returnURL: STRIPE_RETURN });
});

it("keeps Apple Pay out of the sheet and out of the build until it's set up at Apple", () => {
  expect(APPLE_PAY).toBe(false);
  expect(paySheet("x")).not.toHaveProperty("applePay");
  const stripe = config({ config: {} } as never).plugins?.find((p) => Array.isArray(p) && p[0] === "@stripe/stripe-react-native");
  expect(JSON.stringify(stripe)).not.toContain("merchantIdentifier");
});

it("comes back from a bank's page to the same screen, and tells Stripe", () => {
  const link = `${STRIPE_RETURN}?payment_intent=pi_1`;
  expect(redirectSystemPath({ path: link, initial: false })).toBeNull();
  expect(mockBack).toHaveBeenCalledWith(link);
  // The iPhone closed the app while they were at the bank.
  expect(redirectSystemPath({ path: link, initial: true })).toBe("/");
});

it("leaves every other link alone", () => {
  for (const path of ["rapidual://orders/1", "/shop/cart", "rapidual://", "rapidual://stripe-redirects-elsewhere"]) expect(redirectSystemPath({ path, initial: false })).toBe(path);
  expect(mockBack).not.toHaveBeenCalled();
});
