import { render, fireEvent, within } from "@testing-library/react-native";
import type { Address } from "@rapidual/shared";
import type { UnpaidCharge } from "@/data/unpaidCharge";
import { parseBagCount, promoParam, scheduleRouteParams } from "@/lib/scheduleParams";
import { usePromo } from "@/store/promo";
import { servePromos } from "../test-support/promoServer";
import { toHomeAddress } from "@/lib/homeAddress";

const mockPush = jest.fn();
const mockFetchAddresses = jest.fn<Promise<Address[] | null>, []>();
const mockAttention: {
  load: "loading" | "ready" | "error";
  charge: UnpaidCharge | null;
  busy: boolean;
  message: string | null;
  toast: string | null;
  notice: string | null;
  refresh: jest.Mock;
  onVerify: jest.Mock;
  onUpdateCard: jest.Mock;
} = {
  load: "ready",
  charge: null,
  busy: false,
  message: null,
  toast: null,
  notice: null,
  refresh: jest.fn(),
  onVerify: jest.fn(),
  onUpdateCard: jest.fn(),
};

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn() }),
  useSegments: () => [],
  useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => void | (() => void)) => {
    const React = require("react");
    React.useEffect(() => effect(), []);
  },
  Link: ({ children }: { children: unknown }) => children,
  Stack: Object.assign(() => null, { Screen: () => null }),
  Tabs: Object.assign(() => null, { Screen: () => null }),
}));

jest.mock("@/lib/addresses", () => ({
  fetchAddresses: () => mockFetchAddresses(),
}));

jest.mock("@/hooks/useChargeAttention", () => ({
  useChargeAttention: () => mockAttention,
}));

import Home from "../app/(tabs)/index";

const OFFICE: Address = {
  id: "a1111111-1111-4111-8111-111111111111",
  label: "Office",
  line1: "100 Main St",
  city: "Irvine",
  state: "CA",
  zip: "92618",
  lat: 33.68,
  lng: -117.8,
  verifiedSource: "mapbox_search",
};

const VERIFY: UnpaidCharge = {
  kind: "authentication_required",
  orderId: "11111111-1111-4111-8111-111111111111",
  amountCents: 1800,
  bagCount: 2,
  scheduledFor: "2026-12-15T16:00:00.000Z",
  brand: "Visa",
  last4: "4242",
  blockBooking: false,
};

async function renderHome() {
  return render(<Home />);
}

describe("schedule route params", () => {
  it("reads a selected bag count and passes a code only when there is one", () => {
    expect(parseBagCount("4")).toBe(4);
    expect(parseBagCount("nope")).toBeNull();
    expect(promoParam([" welcome15 "])).toBe("welcome15");
    expect(promoParam(" ")).toBeNull();
    expect(scheduleRouteParams(4, "WELCOME15")).toEqual({ bags: "4", promo: "WELCOME15" });
    expect(scheduleRouteParams(4, null)).toEqual({ bags: "4" });
  });
});

describe("home address pill", () => {
  it("maps a saved row, an empty list, and a failed read without inventing Home", () => {
    expect(toHomeAddress([OFFICE])).toMatchObject({ status: "ready", label: "Office" });
    expect(toHomeAddress([])).toEqual({ status: "empty" });
    expect(toHomeAddress(null)).toEqual({ status: "error" });
  });
});

describe("Home wiring", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockAttention.load = "ready";
    mockAttention.charge = null;
    mockAttention.toast = null;
    mockAttention.notice = null;
    mockFetchAddresses.mockReset();
    mockFetchAddresses.mockResolvedValue([]);
    usePromo.getState().reset();
    servePromos();
  });

  it("passes the stepper count from Order Now into /schedule", async () => {
    const view = await renderHome();
    await fireEvent.press(view.getByLabelText("Add a bag"));
    await fireEvent.press(view.getByLabelText("Add a bag"));
    await fireEvent.press(view.getByLabelText(/Order now, 3 bags/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/schedule", params: { bags: "3" } });
    mockPush.mockClear();
    await fireEvent.press(view.getAllByText("Order Now")[0]!);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/schedule", params: { bags: "3" } });
  });

  it("carries an applicable promo into checkout and hides a code that cannot apply", async () => {
    const view = await renderHome();
    await fireEvent.press(view.getByText("Add Promo Code"));
    await fireEvent.changeText(view.getByLabelText("Promo code"), "NOTREAL");
    await fireEvent.press(view.getByText("Apply"));
    expect(await view.findByText("That code isn't valid.")).toBeOnTheScreen();
    expect(view.queryByText(/applied:/)).toBeNull();
    await fireEvent.press(view.getByLabelText(/Order now, 1 bag/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/schedule", params: { bags: "1" } });

    mockPush.mockClear();
    await fireEvent.changeText(view.getByLabelText("Promo code"), "welcome15");
    await fireEvent.press(view.getByText("Apply"));
    expect(await view.findByText(/WELCOME15 applied: 15% off your bags \(−\$1\.05\)/)).toBeOnTheScreen();
    await fireEvent.press(view.getByLabelText(/Order now, 1 bag/));
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/schedule",
      params: { bags: "1", promo: "WELCOME15" },
    });
  });

  it("shows the verify-card banner only when the charge needs verification", async () => {
    const hidden = await renderHome();
    expect(hidden.queryByTestId("verify-card-banner")).toBeNull();
    expect(hidden.queryByText("Verify your card")).toBeNull();

    mockAttention.charge = VERIFY;
    const view = await renderHome();
    expect(view.getByTestId("verify-card-banner")).toBeOnTheScreen();
    expect(view.getByText("Verify your card")).toBeOnTheScreen();
  });

  it("keeps a map booking entry on Home", async () => {
    const view = await renderHome();
    await fireEvent.press(view.getByTestId("home-map"));
    expect(view.getByLabelText("Map, book a pickup")).toBeOnTheScreen();
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/schedule", params: { bags: "1" } });
  });

  it("shows the saved address, or Add address, and never a placeholder Home", async () => {
    mockFetchAddresses.mockReturnValue(new Promise(() => undefined));
    const loading = await renderHome();
    expect(loading.getByLabelText("Loading pickup address")).toBeOnTheScreen();
    expect(within(loading.getByTestId("home-address")).queryByText("Home")).toBeNull();
    expect(within(loading.getByTestId("home-address")).queryByText("Add address")).toBeNull();

    mockFetchAddresses.mockResolvedValue(null);
    const failed = await renderHome();
    expect(await failed.findByLabelText("Couldn't load your address")).toBeOnTheScreen();
    expect(within(failed.getByTestId("home-address")).queryByText("Home")).toBeNull();
    expect(within(failed.getByTestId("home-address")).queryByText("Add address")).toBeNull();

    mockFetchAddresses.mockResolvedValue([]);
    const empty = await renderHome();
    expect(await empty.findByText("Add address")).toBeOnTheScreen();
    await fireEvent.press(empty.getByTestId("home-address"));
    expect(mockPush).toHaveBeenCalledWith("/address/search");

    mockPush.mockClear();
    mockFetchAddresses.mockResolvedValue([OFFICE]);
    const ready = await renderHome();
    expect(await ready.findByText("Office")).toBeOnTheScreen();
    expect(within(ready.getByTestId("home-address")).queryByText("Home")).toBeNull();
    await fireEvent.press(ready.getByTestId("home-address"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/schedule", params: { bags: "1" } });
  });
});
