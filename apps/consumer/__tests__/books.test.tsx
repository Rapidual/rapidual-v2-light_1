import { fireEvent, render } from "@testing-library/react-native";
import Books from "../app/(admin)/books";
import { bookFile, journalRows, percentTyped, readBoard, readTaxYear } from "@/admin/books/data";
import { toCsv } from "@/admin/sameday/export";

const mockRpc = jest.fn(), mockHand = jest.fn(async (..._a: unknown[]) => undefined);
jest.mock("@/lib/supabase", () => ({ supabase: { rpc: (...a: unknown[]) => mockRpc(...a) } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => false }), useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
jest.mock("@/admin/sameday/export", () => ({ ...jest.requireActual("@/admin/sameday/export"), hand: (...a: unknown[]) => mockHand(...a) }));
jest.mock("@/staff/lib/ocDate", () => ({ ...jest.requireActual("@/staff/lib/ocDate"), ocToday: () => "2027-01-20" }));

const wash = { order_id: "o1", kind: "laundry", code: "AB12", day: "2027-01-08", bags: 2, riding: false, laundry_cents: 1300, trip_cents: 0, delivery_cents: 0, commission_cents: 0, discount_cents: 195, service_cents: 1105, store_items_cents: 0, store_tax_cents: 0, receipts_cents: null, charged_cents: 1105, refund_cents: 0, stripe_cents: 62, stripe_exact: true, driver_cents: 900, prop22_cents: 50, wash_cents: 420, given_cents: 0, margin_cents: -327, missing: [] };
const store = { ...wash, order_id: "o2", kind: "store", code: "CD34", bags: null, riding: true, laundry_cents: 0, delivery_cents: 399, discount_cents: 0, service_cents: 399, store_items_cents: 4000, store_tax_cents: 310, charged_cents: 4709, stripe_exact: false, stripe_cents: 167, wash_cents: 0, margin_cents: null, missing: ["receipt"] };
const sum = { orders: 2, known: 1, laundry_cents: 1300, trip_cents: 0, delivery_cents: 399, commission_cents: 0, discount_cents: 195, service_cents: 1504, store_cents: 4310, refund_cents: 0, tip_cents: 500, stripe_cents: 229, driver_cents: 1400, prop22_cents: 50, wash_cents: 420, given_cents: 0, margin_cents: -327, margin_service_cents: 1105, fee_exact: false };
const route = { day: "2027-01-08", driver_id: "d1", name: "Dana", stops: 3, laundry_stops: 1, store_stops: 2, dual: true, service_cents: 900, driver_cents: 700, margin_cents: 120, unknown: 0 };
const board = (over = {}) => ({ on: true, month: "2027-01-01", to: "2027-01-20", test: true, starts: null, costs: { from: "2027-01-01", wash_cents: 210, stripe_bps: 290, stripe_fixed_cents: 30 }, sum, missing: { receipt: 1 }, orders: [wash, store], routes: [route], look: 1, fees_missing: 1, old_carts: 0, ...over });
const tax = { year: 2027, limit_cents: 200000, limit_known: false, drivers: [{ driver_id: "d1", name: "Dana", paid_cents: 210000, pay_cents: 170000, tips_cents: 30000, top_up_cents: 10000, health_cents: 0, payouts: 4, owed_cents: 5000, test_cents: 700, stripe_ready: false, needs_form: true }] };
const answers: Record<string, unknown> = {};
beforeEach(() => { jest.clearAllMocks(); answers.money_board = board(); answers.driver_tax_year = tax; mockRpc.mockImplementation(async (n: string) => (n in answers ? { data: answers[n], error: null, status: 200 } : { data: null, error: null, status: 204 })); });

describe("Books", () => {
  it("keeps what we spent at stores out of our revenue, and says what's missing", async () => {
    const view = await render(<Books />);
    expect(await view.findByTestId("books-service")).toHaveTextContent(/\$15\.04/);
    expect(view.getByTestId("books-store")).toHaveTextContent(/\$43\.10.*Not our revenue/);
    expect(view.getByTestId("books-margin")).toHaveTextContent(/−\$3\.27.*From the 1 we know all of/);
    expect(view.getByTestId("books-gaps")).toHaveTextContent(/No store receipt: 1 order/);
    expect(view.getByTestId("books-look")).toHaveTextContent(/1 entry doesn't add up/);
    expect(view.getByTestId("books-test")).toBeOnTheScreen();
  });
  it("shows a dash for a profit it doesn't know, never a zero", async () => {
    const view = await render(<Books />);
    await fireEvent.press(await view.findByTestId("books-tab-orders"));
    expect(view.getByTestId("profit-margin-o1")).toHaveTextContent(/−\$3\.27/);
    expect(view.getByTestId("profit-margin-o2")).toHaveTextContent(/–/);
    expect(view.getByTestId("profit-o2")).toHaveTextContent(/No store receipt/);
    await fireEvent.press(view.getByTestId("books-tab-routes"));
    expect(view.getByTestId("route-2027-01-08-d1")).toHaveTextContent(/Laundry and stores.*\$0\.40/);
  });
  it("gives a journal QuickBooks can read, marked as a test", async () => {
    answers.money_export = { test: true, from: "2027-01-01", to: "2027-01-20", rows: [{ day: "2027-01-08", account: "Stripe clearing", debit_cents: 1105, credit_cents: 0 }, { day: "2027-01-08", account: "Laundry revenue", debit_cents: 0, credit_cents: 1105 }] };
    const view = await render(<Books />);
    await fireEvent.press(await view.findByTestId("books-journal"));
    expect(mockRpc).toHaveBeenCalledWith("money_export", { p_month: "2027-01-01", p_kind: "journal" });
    expect(mockHand).toHaveBeenCalledWith("rapidual-journal-2027-01-TEST.csv", "Journal No,Journal Date,Account,Debits,Credits,Description\r\nRAP-2027-01-08,01/08/2027,Stripe clearing,11.05,,TEST MONEY. Don't post\r\nRAP-2027-01-08,01/08/2027,Laundry revenue,,11.05,TEST MONEY. Don't post\r\n");
    expect(bookFile("orders", "2027-01-01", false)).toBe("rapidual-orders-2027-01.csv");
    expect(toCsv(journalRows([{ day: "2027-01-08", account: "=1", debit_cents: 1, credit_cents: 0 }], false))).toContain("'=1,0.01");
  });
  it("says who needs a 1099, and that next year's limit isn't known yet", async () => {
    const view = await render(<Books />);
    await fireEvent.press(await view.findByTestId("books-tab-drivers"));
    expect(await view.findByTestId("tax-d1")).toHaveTextContent(/Needs a 1099.*\$2,100\.00.*Stripe doesn't have their tax details/);
    expect(view.getByText(/\$2,000\.00 or more in 2027.*That's the 2026 number/)).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("tax-export"));
    expect(mockHand.mock.calls[0]![0]).toBe("rapidual-1099-nec-2027.csv");
    expect(mockHand.mock.calls[0]![1]).toMatch(/Dana,d1,2100\.00,1700\.00,300\.00,100\.00,0\.00,4,yes,no,50\.00/);
  });
  it("saves costs only when both of Stripe's numbers and a source are there", async () => {
    const view = await render(<Books />);
    await fireEvent.press(await view.findByTestId("books-tab-costs"));
    await fireEvent.changeText(view.getByTestId("cost-fixed"), "");
    expect(view.getByText("Fill in both of Stripe's")).toBeOnTheScreen();
    await fireEvent.changeText(view.getByTestId("cost-fixed"), "0.30");
    await fireEvent.press(view.getByTestId("cost-save"));
    expect(mockRpc).not.toHaveBeenCalledWith("save_costs", expect.anything());
    await fireEvent.changeText(view.getByTestId("cost-note"), "January invoice");
    await fireEvent.press(view.getByTestId("cost-save"));
    expect(mockRpc).toHaveBeenCalledWith("save_costs", { p_from: "2027-01-01", p_wash_cents: 210, p_stripe_bps: 290, p_stripe_fixed_cents: 30, p_note: "January invoice" });
    expect(["2.9", "2.95%", "29", "x", "2.999"].map(percentTyped)).toEqual([290, 295, 2900, null, null]);
  });
  it("shows nothing until it's on, and nothing it can't read", async () => {
    answers.money_board = board({ on: false });
    expect(await (await render(<Books />)).findByTestId("books-off")).toBeOnTheScreen();
    expect(readBoard(board({ sum: { ...sum, stripe_cents: null } }))).toBeNull();
    expect(readBoard(board({ orders: [{ ...wash, driver_cents: null }] }))).toBeNull();
    expect(readTaxYear({ ...tax, drivers: [{ ...tax.drivers[0], paid_cents: "9" }] })).toBeNull();
  });
});
