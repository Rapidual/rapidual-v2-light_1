import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import Cart from "../app/cart";
import { useCart } from "../src/store/cart";
import { useLoyalty } from "../src/store/loyalty";

jest.mock("@/lib/payments", () => jest.requireActual("../src/lib/payments.web"));
const mockInvoke = jest.fn();
jest.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() }, from: jest.fn() },
}));

function renderCart() {
  return render(
    <ThemeProvider scheme="light">
      <Cart />
    </ThemeProvider>,
  );
}

describe("web cart screen", () => {
  beforeEach(() => {
    mockInvoke.mockReset();
    useCart.setState({ items: { wm1: 1 } });
    useLoyalty.setState({ points: 500, redeemed: [], hydrated: true });
  });

  it("never calls stripe-charge-cart and does not place the order", async () => {
    const view = await renderCart();
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(view.getByText("Finish this payment in the Rapidual app. You have not been charged.")).toBeTruthy();
    });
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(view.queryByText("Order placed!")).toBeNull();
    expect(useCart.getState().items).toEqual({ wm1: 1 });
    expect(useLoyalty.getState().points).toBe(500);
  });
});
