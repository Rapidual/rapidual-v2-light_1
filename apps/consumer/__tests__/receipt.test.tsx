import { render, within } from "@testing-library/react-native";
import Receipt from "../app/receipt/[id]";

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => ({ id: "ord_1", bags: "3", tipCents: "500" }),
}));

describe("receipt", () => {
  it("shows the tip and no same-day fee line", async () => {
    const view = await render(<Receipt />);
    expect(within(view.getByTestId("receipt-tip")).getByText("Tip")).toBeOnTheScreen();
    expect(within(view.getByTestId("receipt-tip")).getByText("$5.00")).toBeOnTheScreen();
    expect(view.queryByText(/rush/i)).toBeNull();
    expect(view.getByTestId("receipt-report")).toBeOnTheScreen();
  });
});
