import { Share, Linking } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import { orderStatusMessage } from "@/lib/safety";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush, back: jest.fn() }) }));

import { OrderHelp } from "@/components/order/OrderHelp";

const order = { id: "ord_1", stage: "washing" as const, bags: 2 };

describe("help and safety on an order", () => {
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
    const view = await render(<OrderHelp order={order} />);
    await fireEvent.press(view.getByTestId("order-share"));
    expect(share).toHaveBeenCalledWith({ message: "My Rapidual laundry order (2 bags) is washing." });
  });

  it("opens the dialer for 911 and for support at the real number, and still shows the number if it can't", async () => {
    const open = jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("no dialer"));
    const view = await render(<OrderHelp order={order} />);
    await fireEvent.press(view.getByTestId("order-911"));
    expect(open).toHaveBeenCalledWith("tel:911");
    await fireEvent.press(view.getByTestId("order-support"));
    expect(open).toHaveBeenLastCalledWith("tel:+17143211421");
    expect(view.getByText("(714) 321-1421")).toBeOnTheScreen();
  });

  it("reports a problem on this order", async () => {
    const view = await render(<OrderHelp order={order} />);
    await fireEvent.press(view.getByTestId("order-report"));
    expect(mockPush).toHaveBeenCalledWith("/report/ord_1");
  });
});
