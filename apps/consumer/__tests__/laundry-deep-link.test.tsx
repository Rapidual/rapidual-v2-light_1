import { fireEvent, render, waitFor } from "@testing-library/react-native";
import OrderLink from "../app/orders/[orderId]";
import { ChargeAttention, type UnpaidCharge } from "../src/components/PaymentNeeded";
import { laundryPushLanding } from "@/lib/orders";

const ORDER = "11111111-1111-4111-8111-111111111111";
const mockReplace = jest.fn();
const mockRouter = { replace: mockReplace, back: jest.fn(), push: jest.fn() };
let mockDestination: { kind: "laundry" } | { kind: "missing" } | { kind: "error"; message: string } = { kind: "laundry" };

jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => ({ orderId: "11111111-1111-4111-8111-111111111111" }),
}));

jest.mock("@/lib/orders", () => {
  const actual = jest.requireActual("@/lib/orders") as typeof import("@/lib/orders");
  return {
    ...actual,
    resolveOrderDestination: jest.fn(async () => mockDestination),
  };
});

const verifyCharge: UnpaidCharge = {
  kind: "authentication_required",
  orderId: ORDER,
  amountCents: 1800,
  bagCount: 3,
  scheduledFor: "2026-12-15T16:00:00Z",
  brand: "Visa",
  last4: "4242",
  blockBooking: false,
  clientSecret: "pi_test_secret_verify",
};

describe("laundry 3DS deep link", () => {
  beforeEach(() => {
    mockReplace.mockClear();
    mockDestination = { kind: "laundry" };
  });

  it("sends a Verify your card push to Track with the banner", () => {
    expect(laundryPushLanding(ORDER, "authentication_required")).toEqual({
      screen: "track",
      path: `/track?id=${ORDER}`,
      banner: "verify_card",
    });
  });

  it("opens Track from /orders/:id", async () => {
    const view = await render(<OrderLink />);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith(`/track?id=${ORDER}`));
    expect(view.queryByTestId("order-empty")).toBeNull();
  });

  it("shows the verify banner on the track landing", async () => {
    const onVerify = jest.fn();
    const view = await render(
      <ChargeAttention
        load="ready"
        charge={verifyCharge}
        onVerify={onVerify}
        onUpdateCard={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(view.getByTestId("verify-card-banner")).toBeOnTheScreen();
    expect(view.getByLabelText(/Verify your card\. Your bank needs to verify Visa ending 4242 for 18 dollars/)).toBeOnTheScreen();
    expect(view.getByTestId("verify-card-action")).toBeOnTheScreen();
    fireEvent.press(view.getByTestId("verify-card-action"));
    expect(onVerify).toHaveBeenCalledTimes(1);
  });

  it("shows a loading state and an error with a retry", async () => {
    const loading = await render(
      <ChargeAttention load="loading" charge={null} onVerify={jest.fn()} onUpdateCard={jest.fn()} onRetry={jest.fn()} />,
    );
    expect(loading.getByTestId("charge-attention-loading")).toBeOnTheScreen();
    expect(loading.getByLabelText("Checking your payment")).toBeOnTheScreen();

    const onRetry = jest.fn();
    const error = await render(
      <ChargeAttention load="error" charge={null} onVerify={jest.fn()} onUpdateCard={jest.fn()} onRetry={onRetry} />,
    );
    expect(error.getByTestId("charge-attention-error")).toBeOnTheScreen();
    expect(error.getByLabelText("Couldn't check your payment. Nothing was charged.")).toBeOnTheScreen();
    fireEvent.press(error.getByTestId("charge-attention-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when there is no charge", async () => {
    const empty = await render(
      <ChargeAttention load="ready" charge={null} onVerify={jest.fn()} onUpdateCard={jest.fn()} onRetry={jest.fn()} />,
    );
    expect(empty.toJSON()).toBeNull();
    expect(empty.queryByTestId("verify-card-banner")).toBeNull();
    expect(empty.queryByTestId("payment-needed-banner")).toBeNull();
  });

  it("shows a success toast and hides the banner", async () => {
    const success = await render(
      <ChargeAttention
        load="ready"
        charge={null}
        toast="Card verified. We'll finish this charge."
        onVerify={jest.fn()}
        onUpdateCard={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(success.getByTestId("verify-card-toast")).toBeOnTheScreen();
    expect(success.getByLabelText("Card verified. We'll finish this charge.")).toBeOnTheScreen();
    expect(success.queryByTestId("verify-card-banner")).toBeNull();
  });

  it("keeps the banner and the failure message", async () => {
    const stayed = await render(
      <ChargeAttention
        load="ready"
        charge={verifyCharge}
        message="Verification was canceled. Your card still needs a check."
        onVerify={jest.fn()}
        onUpdateCard={jest.fn()}
        onRetry={jest.fn()}
      />,
    );
    expect(stayed.getByTestId("verify-card-banner")).toBeOnTheScreen();
    expect(stayed.getByText("Verification was canceled. Your card still needs a check.")).toBeOnTheScreen();
  });

  it("shows an empty order when the push id is not on the account", async () => {
    mockDestination = { kind: "missing" };
    const missing = await render(<OrderLink />);
    await waitFor(() => expect(missing.getByTestId("order-empty")).toBeOnTheScreen());
    expect(missing.getByLabelText("This order isn't on your account.")).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("shows an error when the order cannot be opened", async () => {
    mockDestination = { kind: "error", message: "Couldn't open this order." };
    const failed = await render(<OrderLink />);
    await waitFor(() => expect(failed.getByTestId("order-error")).toBeOnTheScreen());
    expect(failed.getByLabelText("Couldn't open this order.")).toBeOnTheScreen();
    expect(failed.getByLabelText("Try again")).toBeOnTheScreen();
  });
});
