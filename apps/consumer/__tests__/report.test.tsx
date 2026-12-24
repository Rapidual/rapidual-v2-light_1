import { Linking } from "react-native";
import { fireEvent, render } from "@testing-library/react-native";
import { REPORT_ISSUE_LABEL } from "@rapidual/shared";
import Report from "../app/report/[id]";

const ORDER = "b4600001-0000-4000-8000-00000000ab12";
const mockSubmit = jest.fn();
const mockUpload = jest.fn();
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn() }),
  useLocalSearchParams: () => ({ id: "b4600001-0000-4000-8000-00000000ab12" }),
}));
jest.mock("@/data/repo", () => ({ submitClaim: (...args: unknown[]) => mockSubmit(...args) }));
jest.mock("@/lib/photos", () => ({ pickCustodyPhoto: async () => "file:///photo.jpg", uploadReportPhoto: (...args: unknown[]) => mockUpload(...args) }));

beforeEach(() => { mockSubmit.mockReset(); mockUpload.mockReset(); });

describe("report a problem", () => {
  it("sends the issue, the details, and the uploaded photo for this order", async () => {
    mockSubmit.mockResolvedValue(true);
    mockUpload.mockResolvedValue("me/order/report-1.jpg");
    const view = await render(<Report />);
    expect(view.getByText("Order #AB12")).toBeOnTheScreen();
    for (const label of Object.values(REPORT_ISSUE_LABEL)) expect(view.getByText(label)).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("report-issue-damage"));
    await fireEvent.changeText(view.getByTestId("report-details"), "Torn shirt");
    await fireEvent.press(view.getByText("Add a photo"));
    await view.findByText("Photo added");
    await fireEvent.press(view.getByTestId("report-submit"));
    expect(await view.findByText("Report sent")).toBeOnTheScreen();
    expect(mockSubmit).toHaveBeenCalledWith(ORDER, "damage", "Torn shirt", "me/order/report-1.jpg");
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
