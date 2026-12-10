import { render } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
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

jest.mock("@/store/impact", () => ({
  useImpact: { getState: () => ({ hydrate: jest.fn() }) },
}));

jest.mock("@/store/booking", () => {
  const { create } = require("zustand");
  const address = {
    id: "addr_home",
    label: "Home",
    line1: "100 Fixture Ave",
    city: "Irvine",
    state: "CA",
    zip: "92618",
    lat: 33.68,
    lng: -117.8,
  };
  const useBooking = create(() => ({
    load: "ready",
    addresses: [address],
    addressId: "addr_home",
    dateISO: "2026-12-15",
    windowId: "am-8",
    bagCount: 2,
    bagsMatchLast: false,
    days: [],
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
