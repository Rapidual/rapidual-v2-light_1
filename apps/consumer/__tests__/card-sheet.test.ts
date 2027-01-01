const mockBack = jest.fn(async () => true);
jest.mock("@stripe/stripe-react-native", () => ({ handleURLCallback: (...a: unknown[]) => mockBack(...(a as [])) }));
import { Platform } from "react-native";
import { paySheet, saveSheet, STRIPE_RETURN } from "@/lib/cardSheet";
const mockRpc = jest.fn();
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));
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

describe("Apple Pay", () => {
  type Sheet = typeof import("@/lib/applePay");
  const load = (build: string | undefined): Sheet => {
    const was = process.env.EXPO_PUBLIC_APPLE_PAY;
    if (build === undefined) delete process.env.EXPO_PUBLIC_APPLE_PAY; else process.env.EXPO_PUBLIC_APPLE_PAY = build;
    let mod!: Sheet;
    jest.isolateModules(() => { mod = require("@/lib/applePay") as Sheet; });
    if (was === undefined) delete process.env.EXPO_PUBLIC_APPLE_PAY; else process.env.EXPO_PUBLIC_APPLE_PAY = was;
    return mod;
  };
  const stripe = () => ({ initPaymentSheet: jest.fn(async (_: object): Promise<{ error?: { message: string } }> => ({})) });
  const had = (s: ReturnType<typeof stripe>) => s.initPaymentSheet.mock.calls.map(([p]) => "applePay" in p);
  beforeEach(() => { Platform.OS = "ios"; mockRpc.mockResolvedValue({ data: true, error: null }); });

  it("isn't asked about in a build without it", async () => {
    const s = stripe();
    await load(undefined).openSheet(s, { a: 1 });
    expect(had(s)).toEqual([false]);
    expect(mockRpc).not.toHaveBeenCalled();
  });
  it("shows when the build has it and the server says yes", async () => {
    const s = stripe();
    await load("1").openSheet(s, { a: 1 });
    expect(s.initPaymentSheet).toHaveBeenCalledWith({ a: 1, applePay: { merchantCountryCode: "US" } });
  });
  it.each([["says no", { data: false, error: null }], ["fails", { data: null, error: { message: "x" } }]])("is cards alone when the server %s", async (_, said) => {
    mockRpc.mockResolvedValue(said);
    const s = stripe();
    await load("1").openSheet(s, {});
    expect(had(s)).toEqual([false]);
  });
  it("falls back to cards when Stripe won't open with it, or throws", async () => {
    const no = stripe(), throws = stripe();
    no.initPaymentSheet.mockResolvedValueOnce({ error: { message: "merchant" } });
    throws.initPaymentSheet.mockRejectedValueOnce(new Error("no merchant"));
    expect(await load("1").openSheet(no, {})).toEqual({});
    expect(await load("1").openSheet(throws, {})).toEqual({});
    expect([had(no), had(throws)]).toEqual([[true, false], [true, false]]);
  });
  it("doesn't keep someone waiting to pay", async () => {
    jest.useFakeTimers();
    mockRpc.mockReturnValue(new Promise(() => undefined));
    const s = stripe(), done = load("1").openSheet(s, {});
    await jest.advanceTimersByTimeAsync(2_000);
    await done;
    expect(had(s)).toEqual([false]);
    jest.useRealTimers();
  });
});
