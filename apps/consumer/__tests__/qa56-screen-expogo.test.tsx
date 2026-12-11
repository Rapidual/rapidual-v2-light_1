import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import Cart from "../app/cart";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
import { useCart } from "../src/store/cart";
import { useLoyalty } from "../src/store/loyalty";

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { executionEnvironment: "storeClient" },
  ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));
const mockInvoke = jest.fn();
jest.mock("@/lib/supabase", () => ({
  supabase: { functions: { invoke: (...a: unknown[]) => mockInvoke(...a) }, auth: { getSession: jest.fn() }, from: jest.fn() },
}));
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: jest.fn(),
  presentPaymentSheet: jest.fn(),
}));

function renderCart() {
  return render(
    <ThemeProvider scheme="light">
      <Cart />
    </ThemeProvider>,
  );
}

describe("Expo Go cart screen", () => {
  beforeEach(() => {
    resetCheckoutAttemptForTests();
    mockInvoke.mockReset();
    useCart.setState({ items: { wm1: 1 } });
    useLoyalty.setState({ points: 500, redeemed: [], hydrated: true });
  });

  it("refuses without calling stripe-charge-cart and does not place the order", async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, clientSecret: "pi_secret", retailOrderId: "ro_1" }, error: null });
    const view = await renderCart();
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(view.getByText("Checkout needs the Rapidual app. Nothing was charged.")).toBeTruthy();
    });
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(mockInvoke).not.toHaveBeenCalled();
    });
    expect(view.queryByText("Order placed!")).toBeNull();
    expect(useCart.getState().items).toEqual({ wm1: 1 });
    expect(useLoyalty.getState().points).toBe(500);
  });
});
