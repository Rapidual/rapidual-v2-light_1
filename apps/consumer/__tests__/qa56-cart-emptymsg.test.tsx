import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import Cart from "../app/cart";
import { useCart } from "../src/store/cart";

jest.mock("@/lib/payments", () => ({ presentCartPayment: jest.fn() }));
const pay = (jest.requireMock("@/lib/payments") as { presentCartPayment: jest.Mock }).presentCartPayment;

const FALLBACK = "The payment didn't go through. Nothing was charged. Try again.";

it("an empty failure message still shows a visible error the customer can tap", async () => {
  for (const message of ["", "   "]) {
    pay.mockResolvedValue({ ok: false, message });
    useCart.setState({ items: { wm1: 1 } });
    const view = await render(
      <ThemeProvider scheme="light">
        <Cart />
      </ThemeProvider>,
    );
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(view.getByText(FALLBACK)).toBeTruthy();
    });
    expect(view.getByLabelText(FALLBACK)).toBeTruthy();
    expect(view.queryByText("Order placed!")).toBeNull();
    expect(useCart.getState().items).toEqual({ wm1: 1 });
    view.unmount();
  }
});
