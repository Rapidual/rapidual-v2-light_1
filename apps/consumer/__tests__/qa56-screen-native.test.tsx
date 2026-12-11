import { FunctionsHttpError } from "@supabase/supabase-js";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ThemeProvider } from "@rapidual/ui";
import Cart from "../app/cart";
import { resetCheckoutAttemptForTests } from "../src/lib/checkoutAttempt";
import { useCart } from "../src/store/cart";
import { useLoyalty } from "../src/store/loyalty";

jest.mock("expo-constants", () => ({
  __esModule: true,
  default: { executionEnvironment: "bare" },
  ExecutionEnvironment: { StoreClient: "storeClient", Bare: "bare", Standalone: "standalone" },
}));
const mockInvoke = jest.fn();
jest.mock("@/lib/supabase", () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
    auth: { getSession: jest.fn() },
    from: jest.fn(),
  },
}));
const mockInit = jest.fn();
const mockPresent = jest.fn();
jest.mock("@stripe/stripe-react-native", () => ({
  initPaymentSheet: (...a: unknown[]) => mockInit(...a),
  presentPaymentSheet: (...a: unknown[]) => mockPresent(...a),
}));

const FAILED = "The payment didn't go through. Nothing was charged. Try again.";
const GOOD = { data: { ok: true, clientSecret: "pi_x_secret_y", retailOrderId: "ro_1", amountCents: 348 }, error: null };

function httpError(status: number, body: Record<string, unknown>): FunctionsHttpError {
  return new FunctionsHttpError(new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  }));
}

function renderCart() {
  return render(
    <ThemeProvider scheme="light">
      <Cart />
    </ThemeProvider>,
  );
}

describe("cart screen keeps an unpaid cart", () => {
  beforeEach(async () => {
    resetCheckoutAttemptForTests();
    mockInvoke.mockReset();
    mockInit.mockReset();
    mockPresent.mockReset();
    await AsyncStorage.clear();
    useCart.setState({ items: { wm1: 1 } });
    useLoyalty.setState({ points: 500, redeemed: [], hydrated: true });
  });

  it("a real 500 leaves the cart, awards no points, and shows plain copy", async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: httpError(500, { message: "No such payment_intent: pi_123_secret_abc" }),
    });
    const view = await renderCart();
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(view.getByText(FAILED)).toBeTruthy();
    });
    expect(view.getByLabelText(FAILED)).toBeTruthy();
    expect(view.getByLabelText("Pay")).toBeTruthy();
    expect(view.queryByText("Order placed!")).toBeNull();
    expect(view.queryByText(/Edge Function|non-2xx|No such |secret/i)).toBeNull();
    expect(view.getByText("Whole Milk, 1 gal")).toBeTruthy();
    expect(useCart.getState().items).toEqual({ wm1: 1 });
    expect(useLoyalty.getState().points).toBe(500);
  });

  it("Pay again after a failure places the order once", async () => {
    mockInvoke.mockResolvedValueOnce({ data: null, error: { name: "FunctionsFetchError", message: "x" } });
    const view = await renderCart();
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(view.getByText(/Nothing was charged/)).toBeTruthy();
    });
    mockInvoke.mockResolvedValue(GOOD);
    mockInit.mockResolvedValue({});
    mockPresent.mockResolvedValue({});
    fireEvent.press(view.getByLabelText("Pay"));
    await waitFor(() => {
      expect(view.getByText("Order placed!")).toBeTruthy();
    });
    expect(mockPresent).toHaveBeenCalledTimes(1);
    expect(useCart.getState().items).toEqual({});
    expect(useLoyalty.getState().points).toBe(535);
    expect(view.queryByText(/Edge Function|non-2xx/)).toBeNull();
  });
});
