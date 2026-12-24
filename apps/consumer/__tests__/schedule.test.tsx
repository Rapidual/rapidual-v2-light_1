import { render } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import { useBooking } from "@/store/booking";
import { BookingFlow } from "../src/components/booking/BookingFlow";
import { nextBagLine, priceView } from "../src/components/booking/model";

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
    expect(view.getByTestId("wizard-confirm")).toBeOnTheScreen();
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
    ["review", "book-weekend-note"],
    ["window", "book-window-weekend-note"],
    ["done", "booked-weekend-note"],
  ] as const)("says on the %s step that Friday comes back Monday", async (step, id) => {
    const view = await open(FRIDAY, step);
    expect(view.getByTestId(id)).toHaveTextContent(/Friday pickups come back Monday/);
    if (step !== "window") expect(view.getByText("Back Mon, Jan 11")).toBeOnTheScreen();
  });

  it("says nothing extra on other days, and shows the hours when picking", async () => {
    const view = await open("2027-01-07", "review");
    expect(view.queryByTestId("book-weekend-note")).toBeNull();
    expect(view.getByText("Back Fri, Jan 8")).toBeOnTheScreen();
    view.unmount();
    const picking = await open("2027-01-07", "window");
    expect(picking.getByTestId("book-hours")).toHaveTextContent("Pickups run Monday to Friday, 8 AM to 6 PM.");
  });
});
