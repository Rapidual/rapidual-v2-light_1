import { Linking } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import { REPORT_ISSUE_LABEL } from "@rapidual/shared";
import { receiptFromRow } from "@/data/receipt";
import Report from "../app/report/[id]";

const ORDER = "b4600001-0000-4000-8000-00000000ab12";
const mockSubmit = jest.fn();
const mockUpload = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]),
  useLocalSearchParams: () => ({ id: "b4600001-0000-4000-8000-00000000ab12" }),
}));
const mockReceipt = jest.fn();
const mockReport = jest.fn();
jest.mock("@/data/receipt", () => ({ ...jest.requireActual("@/data/receipt"), fetchReceipt: () => mockReceipt() }));
jest.mock("@/data/bagCountReport", () => ({ fetchBagCountReport: () => mockReport() }));
jest.mock("@/data/repo", () => ({ submitClaim: (...args: unknown[]) => mockSubmit(...args) }));
jest.mock("@/lib/photos", () => ({ pickCustodyPhoto: async () => "file:///photo.jpg", uploadReportPhoto: (...args: unknown[]) => mockUpload(...args) }));

const counted = (over: Record<string, unknown> = {}) => ({ status: "ready", receipt: receiptFromRow({ id: ORDER, bag_count: 3, amount_cents: 1800, tip_cents: 0, paid: true, payment_status: "charged", counted_at: "2026-12-10T18:00:00Z", promo_code: null, ...over }) });
beforeEach(() => {
  mockSubmit.mockReset(); mockUpload.mockReset();
  mockReceipt.mockResolvedValue({ status: "missing" });
  mockReport.mockResolvedValue(null);
});

describe("report a problem", () => {
  it("sends the issue, the details, and the uploaded photo for this order", async () => {
    mockSubmit.mockResolvedValue(true);
    mockUpload.mockResolvedValue("me/order/report-1.jpg");
    const view = await render(<Report />);
    expect(view.getByText("Order #AB12")).toBeOnTheScreen();
    const { bag_count: counted, wrong_item: _store, ...always } = REPORT_ISSUE_LABEL;
    for (const label of Object.values(always)) expect(view.getByText(label)).toBeOnTheScreen();
    expect(view.queryByText(counted)).toBeNull();
    await fireEvent.press(view.getByTestId("report-issue-damage"));
    await fireEvent.changeText(view.getByTestId("report-details"), "Torn shirt");
    await fireEvent.press(view.getByText("Add a photo"));
    await view.findByText("Photo added");
    await fireEvent.press(view.getByTestId("report-submit"));
    expect(await view.findByText("Report sent")).toBeOnTheScreen();
    expect(mockSubmit).toHaveBeenCalledWith(ORDER, "damage", "Torn shirt", "me/order/report-1.jpg", undefined);
  });

  it("never says sent when it wasn't, and offers a call instead", async () => {
    mockSubmit.mockResolvedValue(false);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const view = await render(<Report />);
    await fireEvent.press(view.getByTestId("report-issue-late"));
    await fireEvent.press(view.getByTestId("report-submit"));
    expect(await view.findByTestId("report-error")).toBeOnTheScreen();
    expect(view.queryByText("Report sent")).toBeNull();
    await fireEvent.press(view.getByTestId("support-call"));
    expect(open).toHaveBeenCalledWith("tel:+17143211421");
  });
});

describe("the bag count is wrong", () => {
  it("asks how many they sent, says what comes back, and sends the number", async () => {
    mockReceipt.mockResolvedValue(counted());
    mockSubmit.mockResolvedValue(true);
    const view = await render(<Report />);
    await fireEvent.press(await view.findByTestId("report-issue-bag_count"));
    expect(view.getByText("WashHQ counted 3. How many did you send?")).toBeOnTheScreen();
    expect(view.getByTestId("report-refund")).toHaveTextContent("If that's right, $5.00 goes back to your card.");
    await fireEvent.press(view.getByTestId("report-bags-more"));
    expect(view.getByTestId("report-bags-value")).toHaveTextContent("2");
    await fireEvent.press(view.getByTestId("report-bags-less"));
    expect(view.getByTestId("report-refund")).toHaveTextContent("If that's right, $11.00 goes back to your card.");
    await fireEvent.press(view.getByTestId("report-submit"));
    expect(await view.findByText("We'll check the photos and scans, then tell you what we found.")).toBeOnTheScreen();
    expect(mockSubmit).toHaveBeenCalledWith(ORDER, "bag_count", "", null, 1);
  });

  it("doesn't guess the amount when a promo was used", async () => {
    mockReceipt.mockResolvedValue(counted({ amount_cents: 1530, promo_code: "WELCOME15" }));
    const view = await render(<Report />);
    await fireEvent.press(await view.findByTestId("report-issue-bag_count"));
    expect(view.getByTestId("report-refund")).toHaveTextContent("If that's right, the difference goes back to your card.");
  });

  it("promises no refund on a card that wasn't charged", async () => {
    mockReceipt.mockResolvedValue(counted({ paid: false, payment_status: "payment_needed" }));
    const view = await render(<Report />);
    await fireEvent.press(await view.findByTestId("report-issue-bag_count"));
    expect(view.getByTestId("report-refund")).toHaveTextContent("If that's right, you'll be charged for the lower number.");
  });

  it.each([
    ["before the count", counted({ counted_at: null, paid: false, payment_status: "method_saved", amount_cents: null }), null],
    ["for one bag", counted({ bag_count: 1, amount_cents: 700 }), null],
    ["a second time", counted(), { claimedBags: 2, answered: false, refundCents: 0, toBags: null }],
    ["when we can't tell", counted(), undefined],
  ])("isn't offered %s", async (_when, receipt, report) => {
    mockReceipt.mockResolvedValue(receipt);
    mockReport.mockResolvedValue(report);
    const view = await render(<Report />);
    await view.findByTestId("report-issue-missing");
    expect(view.queryByTestId("report-issue-bag_count")).toBeNull();
  });
});
