import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import { AddPill, type TileItem } from "@/components/shop/ProductTile";
import { stepOf } from "@/shop/ShopProgress";
import { useLaundryToo } from "@/shop/laundry";
import { LaundryAfter, LaundryInCart } from "@/shop/LaundryToo";
import { RECENT_MOST, useRecent } from "@/shop/recent";
import { useBooking } from "@/store/booking";
import { shopCartCents, shopCartCount, useShopCart } from "@/store/shopCart";
import { pinNow } from "../test/pinNow";

pinNow("2026-12-28T18:00:00Z");
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }), useFocusEffect: () => undefined }));
const mockBook = jest.fn();
jest.mock("@/lib/bookPickup", () => ({ bookPickup: (i: unknown) => mockBook(i) }));

const show = (ui: React.ReactElement) => render(<ThemeProvider scheme="light">{ui}</ThemeProvider>);
const mug: TileItem = { id: "p1", storeId: "s1", name: "Mug", priceCents: 1850, imageUrl: null, inStock: true, stock: 2 };
const home = { id: "a1111111-1111-4111-8111-111111111111", label: "Home", line1: "1 Test Way", city: "Newport Beach", state: "CA", zip: "92660", lat: 33.6155, lng: -117.875, routeId: "r", verifiedSource: "mapbox_search" as const };
const slot = (serviceDate: string, windowLabel: string) => ({ serviceDate, windowLabel, startsAt: `${serviceDate}T16:00:00Z`, endsAt: `${serviceDate}T19:00:00Z`, routeId: "r", routeName: null, scheduleSource: "route" as const, returnDate: null, returnClosed: null });
const ready = { load: "ready" as const, addresses: [home], addressId: home.id, dateISO: "2026-12-29", windowId: "am-8" as const, days: [{ isoDate: "2026-12-29", full: false }, { isoDate: "2026-12-30", full: false }], slots: [slot("2026-12-29", "8–11 AM"), slot("2026-12-30", "8–11 AM")], daysLoad: "ready" as const, bagCount: 2, warm: () => undefined };

beforeEach(() => {
  mockBook.mockReset();
  useShopCart.setState({ lines: {} });
  useLaundryToo.setState({ bags: null, after: null, now: null });
  useBooking.setState(ready);
});

describe("the button on every product", () => {
  it("adds, counts up to what the store has, and takes it out again", async () => {
    await show(<AddPill item={mug} testID="add" />);
    await fireEvent.press(screen.getByTestId("add"));
    expect(screen.getByTestId("add-count")).toHaveTextContent("1");
    await fireEvent.press(screen.getByTestId("add"));
    expect(screen.getByTestId("add")).toBeDisabled();
    expect([shopCartCount(useShopCart.getState()), shopCartCents(useShopCart.getState())]).toEqual([2, 3700]);
    await fireEvent.press(screen.getByTestId("add-less"));
    expect(screen.getByLabelText("Take Mug out of your cart")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("add-less"));
    expect(useShopCart.getState().lines).toEqual({});
  });
});

describe("laundry with a store order", () => {
  it("offers it only where a pickup can really happen", async () => {
    useBooking.setState({ slots: [], days: [] });
    const view = await show(<LaundryInCart addressId={home.id} />);
    expect(view.queryByTestId("laundry-offer")).toBeNull();
    await act(() => useBooking.setState(ready));
    expect(view.getByTestId("laundry-offer")).toHaveTextContent(/Tue, Dec 29, 8–11 AM/);
    await fireEvent.press(view.getByTestId("laundry-add"));
    expect(useLaundryToo.getState().bags).toBe(2);
    expect(view.getByTestId("laundry-in-cart")).toHaveTextContent(/\$13\.00 est\./);
    await fireEvent(view.getByTestId("laundry-bags-less"), "longPress");
    expect(useLaundryToo.getState().bags).toBeNull();
  });

  it("books once, right after the order, and says so", async () => {
    mockBook.mockResolvedValue({ ok: true, orderId: "l1" });
    useLaundryToo.getState().setBags(3);
    useLaundryToo.getState().ordered("o1");
    const view = await show(<LaundryAfter orderId="o1" />);
    await waitFor(() => expect(view.getByTestId("laundry-booked")).toBeTruthy());
    expect(mockBook).toHaveBeenCalledTimes(1);
    expect(mockBook).toHaveBeenCalledWith(expect.objectContaining({ bagCount: 3, address: home }));
    expect(useLaundryToo.getState().after).toBeNull();
  });

  it("never books by itself on another order, or when the app is opened again later", async () => {
    useLaundryToo.setState({ after: { orderId: "o1", bags: 1 }, now: null });
    const other = await show(<LaundryAfter orderId="o2" />);
    expect(other.queryByTestId("laundry-not-booked")).toBeNull();
    await other.unmount();
    const later = await show(<LaundryAfter orderId="o1" />);
    expect(later.getByTestId("laundry-not-booked")).toHaveTextContent(/Your store order is fine/);
    expect(mockBook).not.toHaveBeenCalled();
  });

  it("a pickup that failed says why, keeps the order, and can be tried again", async () => {
    mockBook.mockResolvedValueOnce({ ok: false, title: "Card wasn't saved", body: "You canceled card setup. This pickup isn't booked." }).mockResolvedValueOnce({ ok: true, orderId: "l1" });
    useLaundryToo.getState().setBags(1);
    useLaundryToo.getState().ordered("o1");
    const view = await show(<LaundryAfter orderId="o1" />);
    await waitFor(() => expect(view.getByText("Card wasn't saved")).toBeTruthy());
    expect(useLaundryToo.getState().after).toEqual({ orderId: "o1", bags: 1 });
    await fireEvent.press(view.getByTestId("laundry-book"));
    await waitFor(() => expect(view.getByTestId("laundry-booked")).toBeTruthy());
  });
});

it("says how far along an order is, and nothing when it isn't going anywhere", () => {
  expect(stepOf({ state: "placed", delivery: null })).toBe(0);
  expect(stepOf({ state: "confirmed", delivery: "waiting" })).toBe(1);
  expect(stepOf({ state: "confirmed", delivery: "on_the_way" })).toBe(2);
  expect(stepOf({ state: "confirmed", delivery: "delivered" })).toBe(3);
  for (const o of [{ state: "placing", delivery: null }, { state: "canceled", delivery: null }, { state: "confirmed", delivery: "problem" }] as const) expect(stepOf(o)).toBeNull();
});

it("remembers the last few searches once each, newest first", () => {
  useRecent.getState().clear();
  for (const w of ["candle", "mug", "  Candle ", "ab", "a1x", "b1x", "c1x", "d1x", "e1x"]) useRecent.getState().add(w);
  expect(useRecent.getState().words).toHaveLength(RECENT_MOST);
  expect(useRecent.getState().words[0]).toBe("e1x");
  expect(useRecent.getState().words).toContain("Candle");
  expect(useRecent.getState().words).not.toContain("candle");
  expect(useRecent.getState().words).not.toContain("ab");
});
