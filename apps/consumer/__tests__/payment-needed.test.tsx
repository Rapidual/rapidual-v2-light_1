import { render } from "@testing-library/react-native";
import { BlockedBooking, PaymentNeededBanner, type UnpaidCharge } from "../src/components/PaymentNeeded";

const charge: UnpaidCharge = {
  kind: "payment_needed",
  orderId: "ord_1",
  amountCents: 1800,
  bagCount: 3,
  scheduledFor: "2026-12-15T16:00:00Z",
  brand: "Visa",
  last4: "4242",
  blockBooking: true,
  clientSecret: null,
};

describe("T-PAY-FAIL", () => {
  it("T-PAY-FAIL: shows a Payment needed banner when the order needs a new charge", async () => {
    const view = await render(<PaymentNeededBanner charge={charge} onUpdateCard={() => undefined} />);
    expect(view.getByTestId("payment-needed-banner")).toBeOnTheScreen();
    expect(view.getByLabelText(/Payment needed\. We couldn't charge Visa ending 4242 for 18 dollars/)).toBeOnTheScreen();
    expect(view.getByText(/We couldn't charge Visa •• 4242 for \$18\.00/, { includeHiddenElements: true })).toBeTruthy();
    expect(view.getByTestId("payment-update-card")).toBeOnTheScreen();
    expect(view.getByLabelText("Update card")).toBeOnTheScreen();
  });

  it("replaces booking with Fix payment while the charge is unpaid", async () => {
    const view = await render(<BlockedBooking charge={charge} onFix={() => undefined} />);
    expect(view.getByText(/unpaid \$18\.00 charge on Visa •• 4242/)).toBeOnTheScreen();
    expect(view.getByText(/Unpaid order ·/)).toBeOnTheScreen();
    expect(view.getByTestId("payment-fix")).toBeOnTheScreen();
    expect(view.queryByText("Confirm pickup")).toBeNull();
    expect(view.queryByText("Schedule pickup")).toBeNull();
  });
});
