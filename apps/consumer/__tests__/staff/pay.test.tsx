import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { addDays, dayLabel, pacificDate } from "@rapidual/shared";
import { readPay, type Pay } from "@/staff/data/pay";

const mockPay = jest.fn();
const mockLink = jest.fn();
const mockRefresh = jest.fn(async () => undefined);
const mockBrowser = jest.fn(async () => undefined);
jest.mock("@/staff/data/pay", () => ({ ...jest.requireActual("@/staff/data/pay"), fetchPay: (from: string) => mockPay(from), payoutLink: (name: string) => mockLink(name), refreshPayoutAccount: () => mockRefresh() }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: (url: string) => (mockBrowser as jest.Mock)(url) }));
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return { useFocusEffect: (effect: () => void) => useEffect(effect, [effect]), useRouter: () => ({ back: jest.fn(), replace: jest.fn(), push: jest.fn(), canGoBack: () => true }) };
});

import { whenPaid } from "@/components/pay/PayPage";
import PayScreen from "../../app/(drive)/earnings/pay";
import StorePay from "../../app/(partner)/store-pay";

// The next Monday from today. A day in a past year shows its year, so a fixed one broke on January 1.
const today = pacificDate(), payday = addDays(today, (8 - new Date(`${today}T12:00:00Z`).getUTCDay()) % 7 || 7), said = dayLabel(payday);
const raw = {
  mode: "test", owed_cents: 1650, due_cents: 0, sending_cents: 0, next_payday: payday, account: { ready: true, needs_info: false },
  payouts: [{ id: "p1", cents: 1100, status: "sent", at: "2026-12-21T17:00:00Z", items: 2 }],
  entries: [{ id: 2, kind: "trip", cents: 1150, at: "2026-12-23T20:00:00Z", paid: false }, { id: 1, kind: "tip", cents: 500, at: "2026-12-15T20:00:00Z", paid: true }],
};
const pay = (over: Record<string, unknown> = {}): Pay => readPay({ ...raw, ...over })!;
beforeEach(() => { jest.clearAllMocks(); mockPay.mockResolvedValue(pay()); });

describe("when they get paid", () => {
  it.each([
    [{}, `It goes out ${said}.`],
    [{ due_cents: 1650 }, "It goes out within a day."],
    [{ due_cents: 500 }, `$5.00 goes out within a day. The rest goes out ${said}.`],
    [{ owed_cents: 0 }, `Payday is every Monday. The next one is ${said}.`],
    [{ account: null }, "Set up your bank below so we can send your pay."],
    [{ account: { ready: false, needs_info: true } }, "Set up your bank below so we can send your pay."],
    [{ owed_cents: -500 }, "It comes out of your next sales."],
    [{ mode: "off" }, "Payouts aren't open yet. We're keeping track of what you've earned."],
  ])("%j", (over, words) => { expect(whenPaid(pay(over))).toBe(words); });
});

it("shows what's owed, what was paid, and where each dollar came from", async () => {
  const view = await render(<PayScreen />);
  expect(await view.findByTestId("pay-owed-amount")).toHaveTextContent("$16.50");
  expect(view.getByText("$11.00")).toBeOnTheScreen();
  expect(view.getByText("Pick up now trip")).toBeOnTheScreen();
  expect(view.getByText(/Dec 15.* · Paid$/)).toBeOnTheScreen();
});

it("sends them to Stripe, then asks how the account is", async () => {
  mockPay.mockResolvedValue(pay({ account: null }));
  mockLink.mockResolvedValue({ url: "https://stripe.test/setup" });
  const view = await render(<PayScreen />);
  expect(await view.findByTestId("bank-setup")).toBeOnTheScreen();
  mockPay.mockResolvedValue(pay());
  await fireEvent.press(view.getByTestId("bank-open"));
  await waitFor(() => expect(view.getByTestId("bank-ready")).toBeOnTheScreen());
  expect(mockBrowser).toHaveBeenCalledWith("https://stripe.test/setup");
  expect(mockRefresh).toHaveBeenCalledTimes(1);
});

it("says why when Stripe doesn't open", async () => {
  mockLink.mockResolvedValue({ message: "Payouts aren't set up yet" });
  const view = await render(<PayScreen />);
  await fireEvent.press(await view.findByTestId("bank-open"));
  expect(await view.findByTestId("bank-error")).toHaveTextContent("Payouts aren't set up yet");
  expect(mockBrowser).not.toHaveBeenCalled();
});

it("offers no bank setup while payouts are off", async () => {
  mockPay.mockResolvedValue(pay({ mode: "off", account: null }));
  const view = await render(<PayScreen />);
  await view.findByTestId("pay-owed");
  expect(view.queryByTestId("bank-setup")).toBeNull();
});

it("never shows $0.00 for pay that didn't load", async () => {
  mockPay.mockResolvedValue(null);
  const view = await render(<PayScreen />);
  expect(await view.findByTestId("pay-error")).toBeOnTheScreen();
  expect(view.queryByText(/\$/)).toBeNull();
  expect(readPay({ ...raw, owed_cents: "1650" })).toBeNull();
  expect(readPay(null)).toBeNull();
});

it("shows a store its sales and refunds, and sends it to its own Stripe page", async () => {
  mockPay.mockResolvedValue(pay({ owed_cents: -1999, account: null, payouts: [], entries: [{ id: 2, kind: "refund", cents: -1999, at: "2026-12-23T20:00:00Z", paid: false }, { id: 1, kind: "sale", cents: 1999, at: "2026-12-15T20:00:00Z", paid: true }] }));
  mockLink.mockResolvedValue({ message: "no" });
  const view = await render(<StorePay />);
  expect(await view.findByText("You owe")).toBeOnTheScreen();
  expect(mockPay).toHaveBeenCalledWith("my_sales");
  expect(view.getByTestId("pay-owed-amount")).toHaveTextContent("$19.99");
  expect(view.getByText("-$19.99")).toBeOnTheScreen();
  expect(view.getByText(/business's tax ID/)).toBeOnTheScreen();
  await fireEvent.press(view.getByTestId("bank-open"));
  expect(mockLink).toHaveBeenCalledWith("partner-payouts");
});
