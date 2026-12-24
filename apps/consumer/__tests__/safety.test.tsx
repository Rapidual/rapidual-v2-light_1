import { Share, Linking } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import { orderStatusMessage } from "@/lib/safety";
import { SAFETY_TIPS } from "@/lib/safety";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SafetySection } = require("@/components/activity/SafetySection");

const order = { id: "ord_1", stage: "washing" as const, bags: 2 };

describe("Safety & Security", () => {
  beforeEach(() => {
    mockPush.mockClear();
    jest.restoreAllMocks();
  });

  it("builds the share text from the order", () => {
    expect(orderStatusMessage(order)).toBe("My Rapidual laundry order (2 bags) is washing.");
    expect(orderStatusMessage({ stage: "driver_enroute_delivery", bags: 1, driverName: "Marisol R." }))
      .toBe("My Rapidual laundry order (1 bag) is out for delivery. Driver: Marisol R.");
  });

  it("shares through the phone's share sheet only", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" } as never);
    const view = await render(<SafetySection order={order} />);
    await fireEvent.press(view.getByText("Share"));
    expect(share).toHaveBeenCalledWith({ message: "My Rapidual laundry order (2 bags) is washing." });
  });

  it("turns off Share and Track with no order in progress", async () => {
    const share = jest.spyOn(Share, "share");
    const view = await render(<SafetySection order={null} />);
    await fireEvent.press(view.getByText("Share"));
    await fireEvent.press(view.getByText("Track"));
    expect(share).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it("opens the dialer for 911 and calls support at the real number", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const view = await render(<SafetySection order={order} />);
    await fireEvent.press(view.getByText("Call 911"));
    expect(open).toHaveBeenCalledWith("tel:911");
    expect(view.getByText("(714) 321-1421")).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText("Call Rapidual support, (714) 321-1421"));
    expect(open).toHaveBeenLastCalledWith("tel:+17143211421");
  });

  it("keeps the number on screen when the device can't place a call", async () => {
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no dialer"));
    const view = await render(<SafetySection order={order} />);
    await fireEvent.press(view.getByLabelText("Call Rapidual support, (714) 321-1421"));
    expect(view.getByText("(714) 321-1421")).toBeOnTheScreen();
  });

  it("shows the safety tips", async () => {
    const view = await render(<SafetySection order={order} />);
    for (const t of SAFETY_TIPS) expect(view.getByText(t)).toBeOnTheScreen();
  });
});
