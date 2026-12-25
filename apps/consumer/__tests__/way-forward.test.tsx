import { fireEvent, render } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import type { Address } from "@rapidual/shared";

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
let mockCanGoBack = true;
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, back: mockBack, canGoBack: () => mockCanGoBack }),
  useLocalSearchParams: () => ({ id: "0a000001-0000-4000-8000-000000000001" }),
}));
const mockSlots = jest.fn();
const mockClosed = jest.fn(async (): Promise<unknown[]> => []);
jest.mock("@/lib/pickupDays", () => ({ fetchPickupSlots: () => mockSlots(), fetchClosedDates: () => mockClosed() }));
const mockAddresses = jest.fn();
jest.mock("@/lib/addresses", () => ({ fetchAddresses: () => mockAddresses() }));
const mockCards = jest.fn();
jest.mock("@/lib/payments", () => ({ listSavedCards: () => mockCards(), presentAddCard: jest.fn(), presentSavePaymentMethod: jest.fn(), saveKnownCard: jest.fn(), fixUnpaidCharge: jest.fn() }));
jest.mock("@/data/repo", () => ({
  cancelOrder: jest.fn(), committedBagsFor: async () => null, fetchLastBagCount: async () => null, fetchUnpaidCharge: async () => null, createLaundryOrder: jest.fn(),
}));

jest.mock("@gorhom/bottom-sheet", () => ({ BottomSheetScrollView: ({ children }: { children: unknown }) => children }));
jest.mock("expo-calendar", () => ({}));
jest.mock("expo-haptics", () => ({ notificationAsync: jest.fn(), NotificationFeedbackType: { Success: "success" } }));

import { BookingFlow } from "@/components/booking/BookingFlow";
import { useBooking } from "@/store/booking";
import { useGoBack } from "@/hooks/useGoBack";
import { Pressable } from "react-native";

const HOME: Address = {
  id: "c0000000-0000-4000-8000-00000000000a", label: "Home", line1: "1 Synthetic St", city: "Newport Beach", state: "CA", zip: "92660", lat: 33.62, lng: -117.9, verifiedSource: "mapbox_search",
} as Address;
const slot = (serviceDate: string, windowLabel = "2–6 PM") => ({ serviceDate, windowLabel, startsAt: `${serviceDate}T22:00:00Z`, endsAt: `${serviceDate}T23:00:00Z`, routeId: "r", routeName: "R", scheduleSource: "route" as const, returnDate: null, returnClosed: null });
const initial = useBooking.getState();
const open = async (step: "review" | "window" | "address" = "window") => {
  useBooking.setState({ ...initial, step }, true);
  const view = await render(<ThemeProvider scheme="light"><BookingFlow onClose={jest.fn()} /></ThemeProvider>);
  await view.findByTestId("book-close");
  return view;
};
beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack = true;
  mockAddresses.mockResolvedValue([HOME]);
  mockCards.mockResolvedValue({ ok: true, cards: [] });
  mockSlots.mockResolvedValue([slot("2099-01-05"), slot("2099-01-12")]);
  mockClosed.mockResolvedValue([]);
});

describe("choosing a pickup window", () => {
  it("days that didn't load say so, offer another try, and leave no dead button", async () => {
    mockSlots.mockResolvedValueOnce(null);
    const view = await open();
    expect(await view.findByText("Pickup days didn't load")).toBeOnTheScreen();
    expect(view.queryByTestId("wizard-continue")).toBeNull();
    await fireEvent.press(view.getByTestId("book-days-retry"));
    expect(await view.findByTestId("schedule-date-open")).toBeOnTheScreen();
    expect(view.getByTestId("wizard-continue")).toBeEnabled();
  });

  it("no days at this address is a different message, with another address one tap away", async () => {
    mockSlots.mockResolvedValue([]);
    const view = await open();
    expect(await view.findByText("No pickup days here yet")).toBeOnTheScreen();
    expect(view.getByTestId("book-days-call")).toBeOnTheScreen();
    await fireEvent.press(view.getByText("Use another address"));
    expect(useBooking.getState().step).toBe("address");
  });

  it("without an address it asks for one", async () => {
    mockAddresses.mockResolvedValue([]);
    const view = await open();
    await fireEvent.press(await view.findByTestId("book-days-address"));
    expect(mockPush).toHaveBeenCalledWith("/address/search");
  });

  it("never offers a closed day, even from a server that still lists it", async () => {
    mockSlots.mockResolvedValue([slot("2099-12-25"), slot("2099-12-31"), slot("2100-01-01")]);
    mockClosed.mockResolvedValue([{ date: "2099-12-25", name: "Christmas Day" }, { date: "2100-01-01", name: "New Year's Day" }]);
    const view = await open();
    await view.findByTestId("schedule-date-open");
    expect(useBooking.getState().days.map((d) => d.isoDate)).toEqual(["2099-12-31"]);
    expect(view.getByText("Dec 31")).toBeOnTheScreen();
    expect(view.queryByText("Dec 25")).toBeNull();
    expect(view.getByTestId("book-hours")).toHaveTextContent(/Closed Christmas Day/);
  });

  it("moves to a window the new day really has", async () => {
    mockSlots.mockResolvedValue([slot("2099-01-05", "8–11 AM"), slot("2099-01-12", "2–6 PM")]);
    const view = await open();
    await fireEvent.press(await view.findByTestId("book-day-2099-01-12"));
    expect(view.getByTestId("wizard-continue")).toHaveTextContent("Use Mon, Jan 12 · 2–6 PM");
  });
});

describe("the review", () => {
  it("its button opens what's missing, one thing at a time", async () => {
    mockAddresses.mockResolvedValue([]);
    const view = await open("review");
    await fireEvent.press(await view.findByText("Add your address"));
    expect(mockPush).toHaveBeenCalledWith("/address/search");
    mockAddresses.mockResolvedValue([HOME]);
    const next = await open("review");
    expect(await next.findByText("Choose how many bags")).toBeOnTheScreen();
  });

  it("a card that didn't load is one tap to reload, and keeps the rest of the pickup", async () => {
    mockCards.mockResolvedValueOnce({ ok: false, message: "x" });
    const view = await open("review");
    expect(await view.findByText("Your card didn't load")).toBeOnTheScreen();
    mockCards.mockResolvedValue({ ok: true, cards: [{ id: "pm", brand: "Visa", last4: "4242", isDefault: true }] });
    const before = useBooking.getState().dateISO;
    await fireEvent.press(view.getByTestId("book-payment"));
    expect(await view.findByText("Visa ·· 4242")).toBeOnTheScreen();
    expect(useBooking.getState().dateISO).toBe(before);
    expect(mockSlots).toHaveBeenCalledTimes(1);
  });
});

it("Back always leads somewhere, even when a notification opened the screen", async () => {
  const Screen = () => <Pressable testID="b" onPress={useGoBack("/(tabs)/activity")} />;
  const view = await render(<Screen />);
  await fireEvent.press(view.getByTestId("b"));
  expect(mockBack).toHaveBeenCalledTimes(1);
  mockCanGoBack = false;
  await fireEvent.press(view.getByTestId("b"));
  expect(mockBack).toHaveBeenCalledTimes(1);
  expect(mockReplace).toHaveBeenCalledWith("/(tabs)/activity");
});
