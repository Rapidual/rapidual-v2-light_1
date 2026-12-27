import { fireEvent, render, waitFor } from "@testing-library/react-native";

const ORDER = "22222222-2222-4222-8222-222222222222";
const mockRecordCount = jest.fn(async () => ({ saved: true, message: null as string | null }));

const mockOps = {
  world: {
    bags: [
      { id: "b1", orderId: ORDER, tagId: "RPL-22222222-B1", seq: 1, custody: "at_washhq" },
      { id: "b2", orderId: ORDER, tagId: "RPL-22222222-B2", seq: 2, custody: "at_washhq" },
    ],
    stops: [{ id: "stop-alana", orderId: ORDER, customerName: "Alana T." }],
  },
  intakeScan: jest.fn(async () => null),
  recordCount: mockRecordCount,
  advanceBags: jest.fn(async () => null),
};

jest.mock("expo-router", () => ({
  useFocusEffect: jest.fn(),
  useRouter: () => ({ back: jest.fn() }),
  useLocalSearchParams: () => ({ orderId: ORDER }),
}));

jest.mock("@/staff/store/manifest", () => ({
  useOps: (select: (state: typeof mockOps) => unknown) => select(mockOps),
}));

import WashOrder from "../../app/(washhq)/washhq/[orderId]";

describe("bag count entry", () => {
  it("records the count typed into the field", async () => {
    const view = await render(<WashOrder />);
    await fireEvent.changeText(view.getByTestId("bag-count-input"), "2");
    await fireEvent(view.getByTestId("bag-count-submit"), "accessibilityAction", { nativeEvent: { actionName: "activate" } });
    expect(mockRecordCount).toHaveBeenCalledWith(ORDER, 2);
    await waitFor(() => expect(view.getByText("2 bags counted. The customer is being charged.")).toBeOnTheScreen());
  });

  it("says plainly when nothing was saved, and never that it charged", async () => {
    mockRecordCount.mockResolvedValueOnce({ saved: false, message: "The count was not saved. This order has no saved payment method yet" });
    const view = await render(<WashOrder />);
    await fireEvent(view.getByTestId("bag-count-submit"), "accessibilityAction", { nativeEvent: { actionName: "activate" } });
    await waitFor(() => expect(view.getByText(/was not saved/)).toBeOnTheScreen());
    expect(view.queryByText(/being charged/)).toBeNull();
  });

  it("won't charge for a count outside 1 to 40", async () => {
    mockRecordCount.mockClear();
    const view = await render(<WashOrder />);
    await fireEvent.changeText(view.getByTestId("bag-count-input"), "41");
    await fireEvent(view.getByTestId("bag-count-submit"), "accessibilityAction", { nativeEvent: { actionName: "activate" } });
    expect(mockRecordCount).not.toHaveBeenCalled();
    expect(view.getByText("Enter 1 to 40 bags")).toBeOnTheScreen();
  });
});
