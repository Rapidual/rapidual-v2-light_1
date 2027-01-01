import { render, waitFor, within } from "@testing-library/react-native";
import { quoteLaundryCharge } from "../../../packages/utils/src/billing";
import { receiptFromRow } from "@/data/receipt";

const ID = "a1111111-1111-4111-8111-111111111111";
const mockFetchReceipt = jest.fn();
jest.mock("@/data/receipt", () => ({ ...jest.requireActual("@/data/receipt"), fetchReceipt: () => mockFetchReceipt() }));
const mockReport = jest.fn();
let mockRefunded = 0;
jest.mock("@/data/bagCountReport", () => ({ fetchBagCountReport: () => mockReport(), fetchRefundedCents: () => Promise.resolve(mockRefunded) }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  // Old links carried amounts. They must change nothing.
  useLocalSearchParams: () => ({ id: "a1111111-1111-4111-8111-111111111111", bags: "9", tipCents: "9900" }),
}));

const mockRiding = jest.fn(async (): Promise<string[]> => []), mockOrder = jest.fn();
jest.mock("@/lib/live", () => ({ ...jest.requireActual("@/lib/live"), currentUserId: async () => "me" }));
jest.mock("@/sameday/data", () => ({ ...jest.requireActual("@/sameday/data"), fetchRidingWith: () => mockRiding(), fetchOrder: (id: string) => mockOrder(id) }));

import Receipt from "../app/receipt/[id]";

const row = (over: Record<string, unknown> = {}) => ({
  id: ID, bag_count: 3, amount_cents: 1800, tip_cents: 0, paid: true, payment_status: "charged",
  counted_at: "2026-12-10T18:00:00Z", promo_code: null, ...over,
});
const show = async (over: Record<string, unknown> = {}) => {
  mockFetchReceipt.mockResolvedValue({ status: "ready", receipt: receiptFromRow(row(over)) });
  return render(<Receipt />);
};

beforeEach(() => { mockRefunded = 0; mockReport.mockResolvedValue(null); });

describe("receipt from the order", () => {
  it.each([null, "WELCOME15", "RAPID15", "FREEDEL"])("explains the exact charge with promo %s at every bag count", (code) => {
    for (let bags = 1; bags <= 40; bags += 1) {
      const charged = quoteLaundryCharge(bags, code);
      const receipt = receiptFromRow(row({ bag_count: bags, amount_cents: charged.amountCents, promo_code: code }))!;
      expect(receipt.amountCents).toBe(charged.amountCents);
      expect(receipt.lines).toEqual({ tierCents: charged.tierCents, subtotalCents: charged.subtotalCents, discountCents: charged.discountCents, promoCode: code });
    }
  });

  it("shows the bags, the promo, the tip, and the total charged", async () => {
    const view = await show({ amount_cents: 1530, promo_code: "WELCOME15", tip_cents: 500 });
    await waitFor(() => expect(view.getByTestId("receipt-total")).toBeOnTheScreen());
    expect(within(view.getByTestId("receipt-bags")).getByText("3 bags × $6.00")).toBeOnTheScreen();
    expect(within(view.getByTestId("receipt-promo")).getByText("−$2.70")).toBeOnTheScreen();
    expect(within(view.getByTestId("receipt-tip")).getByText("$5.00")).toBeOnTheScreen();
    expect(within(view.getByTestId("receipt-total")).getByText("Total charged")).toBeOnTheScreen();
    expect(within(view.getByTestId("receipt-total")).getByText("$20.30")).toBeOnTheScreen();
    expect(view.queryByText(/99/)).toBeNull();
  });

  it("shows no price before the count", async () => {
    const view = await show({ paid: false, payment_status: "method_saved", counted_at: null, amount_cents: null });
    await waitFor(() => expect(view.getByTestId("receipt-not-counted")).toBeOnTheScreen());
    expect(view.queryByText(/\$/)).toBeNull();
  });

  it("says a failed charge is due, not paid", async () => {
    const view = await show({ paid: false, payment_status: "payment_needed", tip_cents: 500 });
    await waitFor(() => expect(within(view.getByTestId("receipt-total")).getByText("Payment due")).toBeOnTheScreen());
    expect(within(view.getByTestId("receipt-total")).getByText("$18.00")).toBeOnTheScreen();
  });

  it("keeps the total when the lines cannot explain it", () => {
    expect(receiptFromRow(row({ amount_cents: 1500 }))).toMatchObject({ amountCents: 1500, lines: null });
    expect(receiptFromRow(row({ amount_cents: 9900 }))).toMatchObject({ amountCents: 9900, lines: null });
  });

  it("offers a retry when the read fails", async () => {
    mockFetchReceipt.mockResolvedValue({ status: "error" });
    const view = await render(<Receipt />);
    await waitFor(() => expect(view.getByTestId("receipt-retry")).toBeOnTheScreen());
  });
});

describe("with a store order on the same trip", () => {
  const store = (receipt: unknown[], over = {}) => ({ receipt, order: { id: "b2222222-2222-4222-8222-222222222222", state: "confirmed", withLaundry: ID, createdAt: "2026-12-10T18:00:00Z", itemsCents: 2000, taxCents: 155, deliveryCents: 399, deliveryOffCents: 0, code: null, bufferCents: 500, finalItemsCents: 1998, finalTaxCents: 155, offers: [], stores: [{ id: "s", name: "Test Store", state: "confirmed", ready: true }],
    lines: [{ id: "l1", storeId: "s", itemId: null, name: "Mug", detail: null, image: null, priceCents: 1000, qty: 2, bought: 2, refunded: 0, lineCents: 1998, replaces: null }, { id: "l2", storeId: "s", itemId: null, name: "Bowl", detail: null, image: null, priceCents: 900, qty: 1, bought: 0, refunded: 0, lineCents: 0, replaces: null }], ...over } });
  beforeEach(() => { mockRiding.mockResolvedValue(["b2222222-2222-4222-8222-222222222222"]); });
  afterEach(() => { mockRiding.mockResolvedValue([]); });
  it("shows both, line by line, and one total for what was really charged, less what came back", async () => {
    mockOrder.mockResolvedValue(store([{ kind: "payment", status: "captured", cents: 2552 }, { kind: "refund", status: "succeeded", cents: 999 }]));
    const view = await show({ tip_cents: 500 });
    await waitFor(() => expect(view.getByTestId("receipt-all")).toBeOnTheScreen());
    expect(view.getByLabelText("2 × Mug, $19.98")).toBeOnTheScreen();
    expect(view.queryByText(/Bowl/)).toBeNull();
    expect(view.getByLabelText("Delivery, with laundry, $3.99")).toBeOnTheScreen();
    // 18.00 + 5.00 + 25.52 - 9.99
    expect(within(view.getByTestId("receipt-all")).getByText("$38.53")).toBeOnTheScreen();
  });
  it("adds nothing up until both are charged", async () => {
    mockOrder.mockResolvedValue(store([{ kind: "payment", status: "held", cents: 3054 }]));
    const view = await show();
    await waitFor(() => expect(view.getByLabelText("Charge in progress, $25.52")).toBeOnTheScreen());
    expect(view.queryByTestId("receipt-all")).toBeNull();
  });
});

describe("a wrong bag count", () => {
  it("offers to report it once there's a count to question", async () => {
    const view = await show();
    expect(await view.findByTestId("receipt-count-wrong")).toBeOnTheScreen();
    const one = await show({ bag_count: 1, amount_cents: 700 });
    await one.findByTestId("receipt-total");
    expect(one.queryByTestId("receipt-count-wrong")).toBeNull();
  });
  it("says we're checking, and doesn't ask again", async () => {
    mockReport.mockResolvedValue({ claimedBags: 2, answered: false, refundCents: 0, toBags: null });
    const view = await show();
    expect(await view.findByText("You told us you sent 2. We're checking, and we'll let you know.")).toBeOnTheScreen();
    expect(view.queryByTestId("receipt-count-wrong")).toBeNull();
  });
  it("shows a refund for another reason on its own line, and never counts one twice", async () => {
    mockRefunded = 1200;
    mockReport.mockResolvedValue({ claimedBags: 1, answered: true, refundCents: 500, toBags: 2 });
    const view = await show();
    expect(within(await view.findByTestId("receipt-refunded")).getByText("−$7.00")).toBeOnTheScreen();
    expect(within(view.getByTestId("receipt-refund")).getByText("−$5.00")).toBeOnTheScreen();
  });

  it("shows the refund beside the charge, and leaves the charge alone", async () => {
    mockReport.mockResolvedValue({ claimedBags: 1, answered: true, refundCents: 500, toBags: 2 });
    const view = await show();
    expect(within(await view.findByTestId("receipt-refund")).getByText("−$5.00")).toBeOnTheScreen();
    expect(within(view.getByTestId("receipt-refund")).getByText("Refunded, you sent 2")).toBeOnTheScreen();
    expect(view.queryByTestId("receipt-refunded")).toBeNull();
    expect(within(view.getByTestId("receipt-total")).getByText("$18.00")).toBeOnTheScreen();
  });
  it("says so when the count was right", async () => {
    mockReport.mockResolvedValue({ claimedBags: 2, answered: true, refundCents: 0, toBags: null });
    const view = await show();
    expect(await view.findByText(/We checked, and this count is right/)).toBeOnTheScreen();
  });
});
