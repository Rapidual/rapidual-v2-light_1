import { fireEvent, render } from "@testing-library/react-native";

const ORDER = "22222222-2222-4222-8222-222222222222";
const mockRecordCount = jest.fn(async () => null);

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
  useRouter: () => ({ back: jest.fn() }),
  useLocalSearchParams: () => ({ orderId: ORDER }),
}));

jest.mock("@/store/manifest", () => ({
  useOps: (select: (state: typeof mockOps) => unknown) => select(mockOps),
}));

import WashOrder from "../app/(app)/washhq/[orderId]";

describe("bag count entry", () => {
  it("records the count typed into the field", async () => {
    const view = await render(<WashOrder />);
    fireEvent.changeText(view.getByTestId("bag-count-input"), "2");
    fireEvent.press(view.getByTestId("bag-count-submit"));
    expect(mockRecordCount).toHaveBeenCalledWith(ORDER, 2);
  });
});
