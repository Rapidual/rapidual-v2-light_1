import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";

const mockParams: { bags?: string; promo?: string } = {};
const mockCreateLaundryOrder = jest.fn(async (_input?: unknown) => ({ id: "ord_1" }));

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (effect: () => void | (() => void)) => {
    const React = require("react");
    React.useEffect(() => effect(), []);
  },
}));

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
  presentSavePaymentMethod: jest.fn(async () => ({ ok: true })),
  saveKnownCard: jest.fn(async () => ({ ok: true })),
  presentAddCard: jest.fn(),
  fixUnpaidCharge: jest.fn(),
}));

jest.mock("@/data/repo", () => ({
  createLaundryOrder: (input: unknown) => mockCreateLaundryOrder(input),
  cancelOrder: jest.fn(async () => true),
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
  // Relative, so the slot never falls into the past and starts failing CI.
  const dateISO = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const useBooking = create((set: (partial: Record<string, unknown>) => void, get: () => { bagCount: number | null }) => ({
    load: "idle",
    addresses: [address],
    addressId: address.id,
    dateISO,
    windowId: "am-8",
    bagCount: null as number | null,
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
    setAddress: () => undefined,
    setWhen: () => undefined,
    setBags: (count: number) => set({ bagCount: count, bagsMatchLast: false }),
    setPendingOrderId: () => undefined,
    bookingId: (key: string) => `id-for-${key}`,
    settle: () => undefined,
    dropUnsure: () => undefined,
    refresh: async () => {
      set({ load: "loading" });
      await Promise.resolve();
      const kept = get().bagCount;
      set({ load: "ready", bagCount: kept ?? 2 });
    },
  }));
  return { useBooking };
});

import Schedule from "../app/schedule";
import { useBooking } from "@/store/booking";
import { usePromo } from "@/store/promo";
import { servePromos } from "../test-support/promoServer";

function renderSchedule() {
  return render(
    <ThemeProvider scheme="light">
      <Schedule />
    </ThemeProvider>,
  );
}

describe("schedule reads the Home route", () => {
  beforeEach(() => {
    mockCreateLaundryOrder.mockClear();
    mockParams.bags = undefined;
    mockParams.promo = undefined;
    useBooking.setState({ bagCount: null, load: "idle", step: "review", pendingOrderId: null });
    usePromo.getState().reset();
    servePromos();
  });

  it("uses the bag param instead of the default count", async () => {
    mockParams.bags = "4";
    const view = await renderSchedule();
    expect(await view.findByText("4 bags")).toBeOnTheScreen();
    expect(view.queryByText("2 bags")).toBeNull();
  });

  it("applies a Home promo on the order and ignores a code that cannot apply", async () => {
    mockParams.bags = "4";
    mockParams.promo = "WELCOME15";
    const applied = await renderSchedule();
    expect(await applied.findByText(/WELCOME15 applied: 15% off your bags/)).toBeOnTheScreen();
    await fireEvent.press(await applied.findByLabelText(/Confirm pickup, estimated/));
    await waitFor(() => expect(mockCreateLaundryOrder).toHaveBeenCalled());
    expect(mockCreateLaundryOrder).toHaveBeenCalledWith(expect.objectContaining({
      bagCount: 4,
      promoCode: "WELCOME15",
    }));

    mockCreateLaundryOrder.mockClear();
    mockParams.promo = "NOTREAL";
    useBooking.setState({ bagCount: null, load: "idle", step: "review" });
    const hidden = await renderSchedule();
    expect(await hidden.findByTestId("book-promo-error")).toBeOnTheScreen();
    expect(hidden.queryByText(/applied:/)).toBeNull();
    await fireEvent.press(await hidden.findByLabelText(/Confirm pickup, estimated/));
    await waitFor(() => expect(mockCreateLaundryOrder).toHaveBeenCalled());
    expect(mockCreateLaundryOrder).toHaveBeenCalledWith(expect.objectContaining({
      bagCount: 4,
      promoCode: null,
    }));
  });
});
