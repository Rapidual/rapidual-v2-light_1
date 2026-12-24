import { render } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import { useBooking } from "@/store/booking";
import { BookingFlow } from "../src/components/booking/BookingFlow";
import { nextBagLine, priceView } from "../src/components/booking/model";
import { pinNow } from "../test/pinNow";

pinNow("2026-12-23T18:00:00Z");

jest.mock("@gorhom/bottom-sheet", () => {
  const { ScrollView } = require("react-native");
  return { BottomSheetScrollView: ScrollView };
});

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
  const useBooking = create(() => ({
    load: "ready",
    addresses: [address],
    addressId: "a1111111-1111-4111-8111-111111111111",
    dateISO: "2026-12-15",
    windowId: "am-8",
    bagCount: 2,
    bagsMatchLast: false,
    days: [{ isoDate: "2026-12-15", full: false }],
    slots: [{
      serviceDate: "2026-12-15",
      windowLabel: "8–11 AM",
      startsAt: "2026-12-15T16:00:00.000Z",
      endsAt: "2026-12-15T19:00:00.000Z",
      routeId: "oc-irvine-north",
      routeName: "OC · Irvine North",
      scheduleSource: "route" as const,
    }],
    closedDates: [],
    card: null,
    step: "review",
    pendingOrderId: null,
    setStep: () => undefined,
    setAddress: () => undefined,
    setWhen: () => undefined,
    setBags: () => undefined,
    setPendingOrderId: () => undefined,
    refresh: async () => undefined,
  }));
  return { useBooking };
});

describe("booking quote", () => {
  it("has no same-day fee on the review", async () => {
    const price = priceView(3);
    expect(price.amountCents).toBe(1800);
    expect(nextBagLine(3)).not.toMatch(/rush/i);
    const view = await render(
      <ThemeProvider scheme="light">
        <BookingFlow onClose={() => undefined} />
      </ThemeProvider>,
    );
    expect(view.queryByText(/rush/i)).toBeNull();
    expect(view.queryByText(/same-day fee/i)).toBeNull();
    // Nothing is chosen yet, so the button opens the first thing that's missing.
    expect(view.getByTestId("wizard-next")).toBeEnabled();
  });
});

describe("driving days at checkout", () => {
  const open = async (dateISO: string, step: "review" | "window" | "done") => {
    useBooking.setState({ dateISO, step, days: [{ isoDate: dateISO, full: false }] });
    return render(
      <ThemeProvider scheme="light">
        <BookingFlow onClose={() => undefined} />
      </ThemeProvider>,
    );
  };
  const FRIDAY = "2027-01-08";

  it.each([
    ["review", "book-return-note"],
    ["window", "book-window-return-note"],
    ["done", "booked-return-note"],
  ] as const)("says on the %s step that Friday comes back Monday", async (step, id) => {
    const view = await open(FRIDAY, step);
    expect(view.getByTestId(id)).toHaveTextContent(/Friday pickups come back Monday/);
    if (step !== "window") expect(view.getByText("Back Mon, Jan 11")).toBeOnTheScreen();
  });

  it("says nothing extra on other days, and shows the hours when picking", async () => {
    const view = await open("2027-01-07", "review");
    expect(view.queryByTestId("book-return-note")).toBeNull();
    expect(view.getByText("Back Fri, Jan 8")).toBeOnTheScreen();
    await view.unmount();
    const picking = await open("2027-01-07", "window");
    expect(picking.getByTestId("book-hours")).toHaveTextContent("Pickups run Monday to Friday, 8 AM to 6 PM.");
    await picking.unmount();
  });

  it("names a closed day at checkout and when picking", async () => {
    const slot = { serviceDate: "2099-12-24", windowLabel: "8–11 AM", startsAt: "2099-12-24T16:00:00Z", endsAt: "2099-12-24T19:00:00Z", routeId: null, routeName: null, scheduleSource: "route" as const, returnDate: "2099-12-28", returnClosed: "Christmas Day" };
    useBooking.setState({ slots: [slot], closedDates: [{ date: "2099-12-24", name: "Test Day" }] });
    const view = await open("2099-12-24", "review");
    expect(view.getByText("Back Mon, Dec 28")).toBeOnTheScreen();
    expect(view.getByTestId("book-return-note")).toHaveTextContent(/We're closed Christmas Day\. This pickup comes back Mon, Dec 28\./);
    await view.unmount();
    const picking = await open("2099-12-24", "window");
    expect(picking.getByTestId("book-hours")).toHaveTextContent(/Closed Test Day \(Thu, Dec 24\)\./);
  });
});
