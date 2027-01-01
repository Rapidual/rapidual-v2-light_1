import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import { BookingFlow } from "../src/components/booking/BookingFlow";
import { usePromo } from "../src/store/promo";

jest.mock("expo-haptics", () => ({
  notificationAsync: jest.fn(),
  NotificationFeedbackType: { Success: "success" },
}));

jest.mock("expo-calendar", () => ({
  requestCalendarPermissions: jest.fn(),
  getDefaultCalendarSync: jest.fn(),
  getCalendars: jest.fn(),
  EntityTypes: { EVENT: "event" },
}));

jest.mock("@/lib/payments", () => ({
  presentSavePaymentMethod: jest.fn(),
  saveKnownCard: jest.fn(),
  presentAddCard: jest.fn(),
  fixUnpaidCharge: jest.fn(),
}));

const mockSettle = jest.fn();
jest.mock("@/data/repo", () => ({
  createLaundryOrder: jest.fn(),
  cancelOrder: jest.fn().mockResolvedValue(true),
  fetchUnpaidCharge: jest.fn(async () => null),
}));

jest.mock("@/lib/serviceAreaCheck", () => ({
  checkServiceArea: jest.fn(async () => ({ ok: true, inServiceArea: true, zip: "92618", city: "Irvine", reason: "in_area" })),
}));

jest.mock("@/store/impact", () => ({
  useImpact: { getState: () => ({ hydrate: jest.fn() }) },
}));

jest.mock("@/store/booking", () => {
  const { create } = require("zustand");
  const address = {
    id: "a1111111-1111-4111-8111-111111111111",
    label: "Home",
    line1: "100 Fixture Ave",
    city: "Irvine",
    state: "CA",
    zip: "92618",
    lat: 33.68,
    lng: -117.8,
    verifiedSource: "mapbox_search",
  };
  // A week out, so the slot never falls into the past and starts failing CI.
  const dateISO = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const useBooking = create((set: (partial: Record<string, unknown>) => void) => ({
    load: "ready",
    addresses: [address],
    addressId: "a1111111-1111-4111-8111-111111111111",
    dateISO,
    windowId: "am-8",
    bagCount: 2,
    bagsMatchLast: false,
    days: [{ isoDate: dateISO, full: false }],
    slots: [{
      serviceDate: dateISO,
      windowLabel: "8–11 AM",
      startsAt: `${dateISO}T16:00:00.000Z`,
      endsAt: `${dateISO}T19:00:00.000Z`,
      routeId: "oc-irvine-north",
      routeName: "OC · Irvine North",
      scheduleSource: "route" as const,
    }],
    card: null,
    step: "review",
    pendingOrderId: null,
    setStep: (step: string) => set({ step }),
    setAddress: (addressId: string) => set({ addressId }),
    setWhen: (dateISO: string, windowId: string) => set({ dateISO, windowId }),
    setBags: (bagCount: number) => set({ bagCount }),
    setPendingOrderId: (pendingOrderId: string | null) => set({ pendingOrderId }),
    bookingId: (key: string) => `id-for-${key}`,
    settle: (unsure: boolean) => mockSettle(unsure),
    dropUnsure: () => undefined,
    refresh: async () => {},
  }));
  return { useBooking };
});

const payments = jest.requireMock("@/lib/payments") as {
  presentSavePaymentMethod: jest.Mock;
  saveKnownCard: jest.Mock;
};
const repo = jest.requireMock("@/data/repo") as {
  createLaundryOrder: jest.Mock;
  cancelOrder: jest.Mock;
};
const booking = jest.requireMock("@/store/booking") as {
  useBooking: { setState: (partial: Record<string, unknown>) => void; getState: () => { addresses: Array<Record<string, unknown>> } };
};
const area = jest.requireMock("@/lib/serviceAreaCheck") as { checkServiceArea: jest.Mock };

function renderSheet() {
  return render(
    <ThemeProvider scheme="light">
      <BookingFlow onClose={jest.fn()} />
    </ThemeProvider>,
  );
}

describe("card save before the booked screen", () => {
  beforeEach(() => {
    payments.presentSavePaymentMethod.mockReset();
    payments.saveKnownCard.mockReset();
    repo.createLaundryOrder.mockReset();
    repo.createLaundryOrder.mockResolvedValue({ id: "order-1" });
    repo.cancelOrder.mockReset();
    repo.cancelOrder.mockResolvedValue(true);
    booking.useBooking.setState({ pendingOrderId: null, step: "review", load: "ready" });
  });

  it.each([
    ["canceled", { ok: false, message: "Card save was canceled." }, "Card wasn't saved"],
    ["failed", { ok: false, message: "Your card was declined." }, "Couldn't save your card"],
  ])("a %s card save never shows You're booked and removes the pending order", async (_name, result, title) => {
    payments.presentSavePaymentMethod.mockResolvedValue(result);
    const view = await renderSheet();
    fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => {
      expect(view.getByText(title)).toBeTruthy();
    });
    expect(view.queryByText("You're booked")).toBeNull();
    expect(view.getByTestId("book-retry")).toBeTruthy();
    expect(view.getByText("Try again")).toBeTruthy();
    expect(repo.cancelOrder).toHaveBeenCalledWith("order-1");
  });

  it("keeps the pickup out of the booked screen when the pending order cannot be removed", async () => {
    payments.presentSavePaymentMethod.mockResolvedValue({ ok: false, message: "Card save was canceled." });
    repo.cancelOrder.mockResolvedValue(false);
    const view = await renderSheet();
    fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => {
      expect(view.getByText("This pickup is still in Upcoming")).toBeTruthy();
    });
    expect(view.queryByText("You're booked")).toBeNull();
    expect(view.getByTestId("book-retry")).toBeTruthy();
  });

  it("does not show You're booked when the order is not created", async () => {
    repo.createLaundryOrder.mockResolvedValue({ id: null });
    const view = await renderSheet();
    fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => {
      expect(view.getByText("We couldn't book that pickup")).toBeTruthy();
    });
    expect(view.queryByText("You're booked")).toBeNull();
    expect(view.getByText("Nothing was booked. Try again.")).toBeTruthy();
    expect(payments.presentSavePaymentMethod).not.toHaveBeenCalled();
    expect(repo.cancelOrder).not.toHaveBeenCalled();
  });

  it("two quick taps are one booking", async () => {
    payments.presentSavePaymentMethod.mockResolvedValue({ ok: true, message: "Card saved." });
    const view = await renderSheet();
    const button = view.getByTestId("wizard-confirm");
    // Both land before React can dim the button.
    await act(async () => {
      button.props.onClick({ nativeEvent: {}, stopPropagation: () => undefined });
      button.props.onClick({ nativeEvent: {}, stopPropagation: () => undefined });
    });
    await waitFor(() => expect(repo.createLaundryOrder).toHaveBeenCalled());
    await waitFor(() => expect(payments.presentSavePaymentMethod).toHaveBeenCalled());
    expect(repo.createLaundryOrder).toHaveBeenCalledTimes(1);
  });

  it("a lost answer says it's safe to try again, and the next try sends the same id", async () => {
    const lost = "We lost the connection. Try again. You won't be booked twice.";
    repo.createLaundryOrder.mockResolvedValueOnce({ id: null, unsure: true, message: lost });
    payments.presentSavePaymentMethod.mockResolvedValue({ ok: true, message: "Card saved." });
    const view = await renderSheet();
    await fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => expect(view.getByText(lost)).toBeTruthy());
    expect(mockSettle).toHaveBeenLastCalledWith(true);
    await fireEvent.press(view.getByTestId("book-retry"));
    await waitFor(() => expect(repo.createLaundryOrder).toHaveBeenCalledTimes(2));
    const [first, second] = repo.createLaundryOrder.mock.calls.map(([input]) => input.id);
    expect(first).toBe(second);
  });

  it("a crash mid-booking gives the button back", async () => {
    repo.createLaundryOrder.mockRejectedValueOnce(new Error("boom"));
    const view = await renderSheet();
    await fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => expect(view.getByText("Something went wrong. Try again. You won't be booked twice.")).toBeTruthy());
    expect(view.getByTestId("book-retry")).toBeEnabled();
  });

  it("takes a used code off, so the price on screen is the one they'd pay", async () => {
    usePromo.setState({ promo: { code: "WELCOME15", label: "15% off your bags", rows: { 2: { discountCents: 195, amountCents: 1105 } } } });
    repo.createLaundryOrder.mockResolvedValueOnce({ id: null, message: "You already used that code." });
    const view = await renderSheet();
    fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => {
      expect(view.getByText("You already used that code. We took it off. Check the new price and try again.")).toBeTruthy();
    });
    expect(repo.createLaundryOrder).toHaveBeenLastCalledWith(expect.objectContaining({ promoCode: "WELCOME15" }));
    expect(usePromo.getState().promo).toBeNull();
    expect(payments.presentSavePaymentMethod).not.toHaveBeenCalled();
  });

  it("does not book when the server says the pin is outside the service area", async () => {
    area.checkServiceArea.mockResolvedValueOnce({
      ok: true,
      inServiceArea: false,
      zip: "92618",
      city: "Irvine",
      reason: "outside_bounds",
    });
    const view = await renderSheet();
    fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => {
      expect(view.getByText("This address isn't in our service area yet.")).toBeTruthy();
    });
    expect(repo.createLaundryOrder).not.toHaveBeenCalled();
  });

  it("lets go of a pickup once it's booked, and opens on the next one", async () => {
    payments.presentSavePaymentMethod.mockResolvedValue({ ok: true, message: "" });
    const view = await renderSheet();
    fireEvent.press(view.getByTestId("wizard-confirm"));
    await waitFor(() => expect(view.getByTestId("schedule-success")).toBeTruthy());
    // Held on to, changing the next booking's bags or day would remove this one.
    expect((booking.useBooking.getState() as { pendingOrderId?: string | null }).pendingOrderId).toBeNull();
    await view.unmount();
    const again = await renderSheet();
    expect(again.queryByTestId("schedule-success")).toBeNull();
    expect(again.getByTestId("wizard-confirm")).toBeTruthy();
  });

  it("does not offer an unverified address", async () => {
    const current = booking.useBooking.getState().addresses[0];
    booking.useBooking.setState({
      addresses: [{ ...current, verifiedSource: undefined }],
      step: "address",
      draftAddress: current?.id,
    });
    const view = await renderSheet();
    expect(view.getByText("Verify this address")).toBeTruthy();
    // No button that does nothing: the way forward is an address that works.
    expect(view.queryByTestId("wizard-continue")).toBeNull();
    expect(view.getByTestId("wizard-add-address")).toBeEnabled();
  });
});
