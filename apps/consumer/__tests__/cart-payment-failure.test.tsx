import { fireEvent, render, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ThemeProvider } from "@rapidual/ui";
import Cart from "../app/cart";
import { useActivity } from "../src/store/activity";
import { useCart } from "../src/store/cart";
import { useLoyalty } from "../src/store/loyalty";

jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
  removeItem: jest.fn(() => Promise.resolve()),
  clear: jest.fn(() => Promise.resolve()),
  getAllKeys: jest.fn(() => Promise.resolve([])),
}));

jest.mock("@/lib/payments", () => ({
  presentCartPayment: jest.fn(),
}));

const payments = jest.requireMock("@/lib/payments") as {
  presentCartPayment: jest.Mock;
};

const FAILURE = { ok: false as const, message: "We couldn't reach payments. Nothing was charged." };

function renderCart() {
  return render(
    <ThemeProvider scheme="light">
      <Cart />
    </ThemeProvider>,
  );
}

describe("cart checkout failure keeps the order unplaced", () => {
  beforeEach(async () => {
    payments.presentCartPayment.mockReset();
    payments.presentCartPayment.mockResolvedValue(FAILURE);
    await AsyncStorage.clear();
    await useCart.persist.rehydrate();
    useCart.setState({ items: { wm1: 1 } });
    useLoyalty.setState({ points: 500, redeemed: [], hydrated: true });
  });

  it("keeps the cart, awards no points, and shows the error with Retry", async () => {
    const earn = jest.spyOn(useLoyalty.getState(), "earn");
    const clear = jest.spyOn(useCart.getState(), "clear");
    const hydrate = jest.spyOn(useActivity.getState(), "hydrate");
    const view = await renderCart();

    expect(view.getByText("Whole Milk, 1 gal")).toBeTruthy();
    expect(view.queryByText("Your cart is empty")).toBeNull();
    fireEvent.press(view.getByLabelText("Pay"));

    await waitFor(() => {
      expect(view.getByText(FAILURE.message)).toBeTruthy();
    });
    expect(view.getByLabelText("Retry")).toBeTruthy();
    expect(view.getByTestId("cart-retry")).toBeTruthy();
    expect(view.queryByText("Order placed!")).toBeNull();
    expect(view.queryByText(/Checkout simulated/)).toBeNull();
    expect(useCart.getState().items).toEqual({ wm1: 1 });
    expect(useLoyalty.getState().points).toBe(500);
    expect(earn).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(hydrate).not.toHaveBeenCalled();

    fireEvent.press(view.getByLabelText("Retry"));
    await waitFor(() => {
      expect(payments.presentCartPayment).toHaveBeenCalledTimes(2);
    });
    expect(view.getByText("Whole Milk, 1 gal")).toBeTruthy();
    expect(view.queryByText("Order placed!")).toBeNull();
    expect(useCart.getState().items).toEqual({ wm1: 1 });
    expect(useLoyalty.getState().points).toBe(500);

    earn.mockRestore();
    clear.mockRestore();
    hydrate.mockRestore();
  });

  it("shows a busy payment state until the charge settles", async () => {
    let resolvePay: (value: typeof FAILURE) => void = () => undefined;
    payments.presentCartPayment.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePay = resolve;
        }),
    );
    const view = await renderCart();
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(view.getByLabelText("Processing payment")).toBeTruthy();
    });
    expect(view.getByLabelText("Processing payment")).toBeDisabled();
    expect(view.queryByText("Order placed!")).toBeNull();
    resolvePay(FAILURE);
    await waitFor(() => {
      expect(view.getByLabelText("Retry")).toBeTruthy();
    });
    expect(useCart.getState().items).toEqual({ wm1: 1 });
    expect(useLoyalty.getState().points).toBe(500);
  });
});
