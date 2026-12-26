import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import type { MyPartner, MyProduct, MyStore, StoreOrder } from "@/partner/data";

const mockPush = jest.fn(), mockReplace = jest.fn(), mockBack = jest.fn(); let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  const Stack = Object.assign(function Stack() { return null; }, { Screen: () => null });
  return { useRouter: () => ({ push: mockPush, back: mockBack, replace: mockReplace, canGoBack: () => true }), useLocalSearchParams: () => mockParams, useFocusEffect: (e: () => void) => useEffect(e, [e]), Stack };
});
jest.mock("react-native/Libraries/Utilities/useWindowDimensions", () => ({ __esModule: true, default: () => ({ width: 393, height: 852, scale: 3, fontScale: 1 }) }));
const mockApi = { ratings: jest.fn(async (_s: string): Promise<unknown> => null), best: jest.fn(async (_s: string): Promise<unknown> => []),
  partner: jest.fn(async (): Promise<unknown> => null), open: jest.fn(async (): Promise<unknown> => true), apply: jest.fn(async (..._a: unknown[]): Promise<string | null> => null),
  save: jest.fn(async (..._a: unknown[]): Promise<string | null> => null), submit: jest.fn(async (_id: string): Promise<string | null> => null), closed: jest.fn(async (..._a: unknown[]): Promise<string | null> => null),
  orders: jest.fn(async (_id: string): Promise<unknown> => []), answer: jest.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, state: "confirmed" })),
  products: jest.fn(async (..._a: unknown[]): Promise<unknown> => undefined), product: jest.fn(async (_id: string): Promise<unknown> => null), publish: jest.fn(async (_id: string): Promise<string | null> => null),
  publishAdded: jest.fn(async (..._a: unknown[]): Promise<string | null> => null),
  saveProducts: jest.fn(async (..._a: unknown[]): Promise<unknown> => ({ added: 0, updated: 0, problem: null })), status: jest.fn(async (..._a: unknown[]): Promise<string | null> => null),
};
jest.mock("@/partner/data", () => ({
  ...jest.requireActual("@/partner/data"), fetchRatings: (id: string) => mockApi.ratings(id), fetchBestSellers: (id: string) => mockApi.best(id),
  fetchMyPartner: () => mockApi.partner(), fetchApplyOpen: () => mockApi.open(), applyAsPartner: (...a: unknown[]) => mockApi.apply(...a), saveStore: (...a: unknown[]) => mockApi.save(...a),
  submitStore: (id: string) => mockApi.submit(id), setClosed: (...a: unknown[]) => mockApi.closed(...a), fetchStoreOrders: (id: string) => mockApi.orders(id), answerOrder: (...a: unknown[]) => mockApi.answer(...a),
  fetchMyProducts: (...a: unknown[]) => mockApi.products(...a), fetchMyProduct: (id: string) => mockApi.product(id), publishDrafts: (id: string) => mockApi.publish(id),
  publishAdded: (...a: unknown[]) => mockApi.publishAdded(...a), saveProducts: (...a: unknown[]) => mockApi.saveProducts(...a), setProductStatus: (...a: unknown[]) => mockApi.status(...a),
}));
const mockStock = jest.fn(async (..._a: unknown[]): Promise<string | null> => null);
jest.mock("@/partner/plus", () => ({ ...jest.requireActual("@/partner/plus"), setStock: (...a: unknown[]) => mockStock(...a) }));
jest.mock("@/partner/usePlus", () => ({ ...jest.requireActual("@/partner/usePlus"), useShopPlus: () => true }));
const mockPick = jest.fn(async (): Promise<unknown> => ({ ok: false, message: null }));
jest.mock("@/partner/pickFile", () => ({ pickSpreadsheet: () => mockPick() }));
const mockAdmin = { down: jest.fn(async (): Promise<unknown> => []), block: jest.fn(async (..._a: unknown[]): Promise<string | null> => null), resolve: jest.fn(async (..._a: unknown[]): Promise<string | null> => null), orders: jest.fn(async (): Promise<unknown> => []), refund: jest.fn(async (..._a: unknown[]): Promise<unknown> => ({ cents: 2154 })), list: jest.fn(async (): Promise<unknown> => []), partner: jest.fn(async (..._a: unknown[]): Promise<string | null> => null), store: jest.fn(async (..._a: unknown[]): Promise<string | null> => null) };
jest.mock("@/partner/admin", () => ({ ...jest.requireActual("@/partner/admin"), fetchPartners: () => mockAdmin.list(), fetchTakenDown: () => mockAdmin.down(), blockProduct: (...a: unknown[]) => mockAdmin.block(...a), reviewPartner: (...a: unknown[]) => mockAdmin.partner(...a), reviewStore: (...a: unknown[]) => mockAdmin.store(...a), fetchAdminOrders: () => mockAdmin.orders(), refundItems: (...a: unknown[]) => mockAdmin.refund(...a), resolveDelivery: (...a: unknown[]) => mockAdmin.resolve(...a) }));
jest.mock("@/lib/storeRequests", () => ({ ...jest.requireActual("@/lib/storeRequests"), fetchStoreRequests: async () => [] }));

import PartnerLayout from "../app/(partner)/_layout";
import MyStorePage from "../app/(partner)/(tabs)/my-store";
import Orders from "../app/(partner)/(tabs)/store-orders";
import Products from "../app/(partner)/(tabs)/store-products";
import ProductEdit from "../app/(partner)/product-edit";
import StoreEdit from "../app/(partner)/store-edit";
import StoreUpload from "../app/(partner)/store-upload";
import AdminStores from "../app/(admin)/(tabs)/stores";
import ShopOrdersAdmin from "../app/(admin)/shop-orders";
import Sell from "../app/sell";
import { launchMode, modesFor, NO_ROLES } from "@/lib/modes";
import { readAdminOrder } from "@/partner/admin";
import { orderCode, readPartner, readStoreOrder } from "@/partner/data";
import { usePartner } from "@/partner/store";
import { useRoles } from "@/store/roles";

const mockPhoto = { pick: jest.fn(async (_f: string): Promise<unknown> => ({ uri: "file:///mug.jpg" })), upload: jest.fn(async (_s: string, _u: string): Promise<unknown> => ({ url: "https://x.test/mug.jpg" })) };
jest.mock("@/partner/photo", () => ({ pickProductPhoto: (f: string) => mockPhoto.pick(f), uploadProductPhoto: (s: string, u: string) => mockPhoto.upload(s, u) }));

const show = (el: React.ReactElement) => render(<ThemeProvider scheme="light">{el}</ThemeProvider>);
const store = (over: Partial<MyStore> = {}): MyStore => ({ id: "s1", name: "Paper & Bow", category: "gifts", about: null, phone: null, line1: "1 Test Way", city: "Newport Beach", zip: "92660", lat: 33.6, lng: -117.9, status: "live", note: null, hours: [{ weekday: 1, opens: "10:00:00", closes: "18:00:00" }], closedDays: [], ...over });
const partner = (over: Partial<MyPartner> = {}): MyPartner => ({ id: "p1", name: "Paper & Bow", status: "approved", note: null, stores: [store()], ...over });
const order = (over: Partial<StoreOrder> = {}): StoreOrder => ({ id: "ab12cd34-0000-4000-8000-000000000001", state: "waiting", orderState: "placed", confirmBy: new Date(Date.now() + 12 * 60_000).toISOString(), placedAt: new Date().toISOString(), pickedUpAt: null, items: [{ id: "i1", name: "Mug", priceCents: 1850, qty: 2, confirmed: null, wantsSwap: false, replaces: null }, { id: "i2", name: "Card", priceCents: 500, qty: 1, confirmed: null, wantsSwap: false, replaces: null }], ...over });
const product = (over: Partial<MyProduct> = {}): MyProduct => ({ id: "x1", source: "csv", externalId: "mug", name: "Mug", description: null, priceCents: 1850, stock: 3, imageUrl: null, status: "draft", blocked: null, ...over });

beforeEach(() => { jest.clearAllMocks(); mockParams = {}; usePartner.getState().reset(); mockApi.partner.mockResolvedValue(partner()); mockApi.open.mockResolvedValue(true); });
const ready = (p: MyPartner = partner()) => usePartner.setState({ status: "ready", partner: p, storeId: p.stores[0]?.id ?? null });

describe("the store mode", () => {
  it("opens only for someone with a store", async () => {
    expect(modesFor({ ...NO_ROLES, partner: true }).map((m) => m.mode)).toEqual(["customer", "partner"]);
    expect(launchMode("partner", NO_ROLES)).toBe("customer");
    useRoles.setState({ userId: "u1", roles: NO_ROLES });
    await show(<PartnerLayout />);
    expect(mockReplace).toHaveBeenCalledWith("/(tabs)");
  });
});

describe("applying", () => {
  it("checks each answer, sends it, and opens the store side", async () => {
    mockApi.partner.mockResolvedValue(null);
    const view = await show(<Sell />);
    await fireEvent.press(await view.findByTestId("sell-send"));
    expect(view.getByText("Enter all 10 digits")).toBeOnTheScreen();
    expect(mockApi.apply).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByTestId("sell-name"), "Paper & Bow ");
    await fireEvent.changeText(view.getByTestId("sell-contact"), "Tess Owner");
    await fireEvent.changeText(view.getByTestId("sell-phone"), "+1 (949) 555-0100");
    await fireEvent.press(view.getByTestId("sell-send"));
    expect(mockApi.apply).toHaveBeenCalledWith("Paper & Bow", "Tess Owner", "9495550100");
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith("/(partner)/my-store"));
  });
  it("says so when we aren't taking stores", async () => {
    mockApi.partner.mockResolvedValue(null);
    mockApi.open.mockResolvedValue(false);
    expect(await (await show(<Sell />)).findByText("We aren't taking new stores yet")).toBeOnTheScreen();
  });
});

describe("an order to pack", () => {
  it("takes one tap when they have it all", async () => {
    mockApi.orders.mockResolvedValue([order()]);
    const view = await show(<Orders />);
    expect(await view.findByText("New order AB12CD")).toBeOnTheScreen();
    expect(view.getByText(/^Answer by .*, 12 min left$/)).toBeOnTheScreen();
    mockApi.orders.mockResolvedValue([order({ state: "confirmed", items: [{ id: "i1", name: "Mug", priceCents: 1850, qty: 2, confirmed: 2, wantsSwap: false, replaces: null }, { id: "i2", name: "Card", priceCents: 500, qty: 1, confirmed: 0, wantsSwap: false, replaces: null }] })]);
    await fireEvent.press(view.getByText("We have these 3 items"));
    expect(mockApi.answer).toHaveBeenCalledWith(expect.any(String), "s1", { i1: 2, i2: 1 }, {});
    expect(await view.findByText("Card, out")).toBeOnTheScreen();
  });
  it("sends what they really have, and keeps it when it doesn't send", async () => {
    mockApi.orders.mockResolvedValue([order()]);
    mockApi.answer.mockResolvedValueOnce({ ok: false, message: "You're offline. That didn't send." });
    const view = await show(<Orders />);
    await fireEvent.press(await view.findByTestId("have-i1-less"));
    await fireEvent.press(view.getByTestId("have-i2-less"));
    await fireEvent.press(view.getByText("We have this 1 item"));
    expect(await view.findByText("You're offline. That didn't send.")).toBeOnTheScreen();
    expect(mockApi.answer).toHaveBeenCalledWith(expect.any(String), "s1", { i1: 1, i2: 0 }, {});
    expect(view.getByText("We have this 1 item")).toBeOnTheScreen();
  });
  it("asks before saying they have none", async () => {
    mockApi.orders.mockResolvedValue([order()]);
    const view = await show(<Orders />);
    await fireEvent.press(await view.findByTestId("answer-none"));
    expect(mockApi.answer).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId("none-yes"));
    expect(mockApi.answer).toHaveBeenCalledWith(expect.any(String), "s1", {}, {});
  });
  it("says when the driver took it", async () => {
    mockApi.orders.mockResolvedValue([order({ state: "confirmed", orderState: "confirmed" }), order({ id: "cd000000-0000-4000-8000-000000000002", state: "confirmed", orderState: "confirmed", pickedUpAt: "2026-12-24T01:00:00Z" })]);
    const view = await show(<Orders />);
    expect(await view.findByText("Ready for the driver")).toBeOnTheScreen();
    expect(view.getByText("Picked up")).toBeOnTheScreen();
  });
  it("offers nothing to answer on a canceled or missed one", async () => {
    mockApi.orders.mockResolvedValue([order({ orderState: "canceled" }), order({ id: "cd000000-0000-4000-8000-000000000002", state: "missed", orderState: "confirmed" })]);
    const view = await show(<Orders />);
    expect(await view.findByText("Canceled")).toBeOnTheScreen();
    expect(view.getByText("Not answered in time")).toBeOnTheScreen();
    expect(view.queryByTestId("answer-send")).toBeNull();
  });
});

describe("the store's page", () => {
  it.each([
    [{ status: "applied" as const, stores: [store({ status: "draft" })] }, "Your store isn't sent yet", true],
    [{ stores: [store({ status: "returned", note: "Add photos." })] }, "Add photos.", true],
    [{ stores: [store({ status: "submitted" })] }, "We're looking at your store", false],
    [{ status: "paused" as const, note: "Call us." }, "Your account is paused", false],
    [{}, "Shoppers can find it when the shop is open.", false],
  ])("says where it stands: %#", async (over, says, send) => {
    mockApi.partner.mockResolvedValue(partner(over));
    const view = await show(<MyStorePage />);
    expect(await view.findByText(says)).toBeOnTheScreen();
    expect(Boolean(view.queryByTestId("store-send"))).toBe(send);
  });
  it("closes for today, and says when something's missing", async () => {
    mockApi.partner.mockResolvedValue(partner({ stores: [store({ status: "draft" })] }));
    mockApi.submit.mockResolvedValue("Publish at least one product first.");
    const view = await show(<MyStorePage />);
    await fireEvent.press(await view.findByTestId("store-closed-today"));
    expect(mockApi.closed).toHaveBeenCalledWith("s1", expect.stringMatching(/^\d{4}-\d\d-\d\d$/), true);
    await fireEvent.press(view.getByTestId("store-send"));
    expect(await view.findByText("Publish at least one product first.")).toBeOnTheScreen();
  });
});

describe("changing the store", () => {
  it("sets hours half an hour at a time, and never closes before it opens", async () => {
    ready(partner({ stores: [store({ hours: [{ weekday: 1, opens: "17:00:00", closes: "18:00:00" }] })] }));
    mockParams = { id: "s1" };
    const view = await show(<StoreEdit />);
    await fireEvent.press(view.getByTestId("opens-1-later"));
    await fireEvent.press(view.getByTestId("opens-1-later"));
    await fireEvent.press(view.getByTestId("day-6"));
    await fireEvent.press(view.getByTestId("store-save"));
    expect(mockApi.save).toHaveBeenCalledWith("s1", expect.objectContaining({ hours: [{ weekday: 1, opens: "17:30", closes: "18:00:00" }, { weekday: 6, opens: "17:30", closes: "18:00:00" }] }));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
  });
  it("warns that a new name is checked again", async () => {
    ready(); mockParams = { id: "s1" };
    const view = await show(<StoreEdit />);
    expect(view.queryByTestId("store-recheck")).toBeNull();
    await fireEvent.changeText(view.getByTestId("store-name"), "Bow & Paper");
    expect(view.getByTestId("store-recheck")).toBeOnTheScreen();
  });
  it("needs an address", async () => {
    ready(partner({ stores: [] }));
    const view = await show(<StoreEdit />);
    await fireEvent.press(view.getByTestId("store-save"));
    expect(view.getByText("Add your address")).toBeOnTheScreen();
    expect(mockApi.save).not.toHaveBeenCalled();
  });
});

describe("products", () => {
  it("opens on what needs checking, and puts it all on sale", async () => {
    mockApi.products.mockImplementation(async (_s, status) => ({ list: status === "draft" ? [product()] : [], counts: { draft: 2, live: 0, hidden: 0 } }));
    const view = await show(<Products />);
    expect(await view.findByText("$18.50 · In stock")).toBeOnTheScreen();
    await fireEvent.press(view.getByText("Put all 2 on sale"));
    expect(mockApi.publish).toHaveBeenCalledWith("s1");
  });
  it("shows every mistake in a file, and saves nothing", async () => {
    ready();
    mockPick.mockResolvedValue({ ok: true, name: "stock.csv", text: "name,price\nMug,abc\nCard,5\n" });
    const view = await show(<StoreUpload />);
    await fireEvent.press(view.getByTestId("upload-pick"));
    expect(await view.findByText("One thing to fix")).toBeOnTheScreen();
    expect(view.getByText("Line 2")).toBeOnTheScreen();
    expect(view.queryByTestId("upload-save")).toBeNull();
  });
  it("shows what it read, saves it, and says what's left when it stops halfway", async () => {
    ready();
    mockPick.mockResolvedValue({ ok: true, name: "stock.csv", text: "name,price,stock\nMug,18.50,3\nCard,5,0\n" });
    mockApi.saveProducts.mockResolvedValueOnce({ added: 1, updated: 0, problem: "You're offline. Send the file again to finish." }).mockResolvedValueOnce({ added: 1, updated: 1, problem: null });
    const view = await show(<StoreUpload />);
    await fireEvent.press(view.getByTestId("upload-pick"));
    expect(await view.findByText("2 products in stock.csv")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("upload-save"));
    expect(await view.findByText("1 product saved so far. You're offline. Send the file again to finish.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("upload-save"));
    expect(await view.findByText("1 product added")).toBeOnTheScreen();
  });
  it("adds one by hand, with a real price", async () => {
    ready();
    const view = await show(<ProductEdit />);
    await fireEvent.changeText(view.getByTestId("mine-name"), "Mug");
    await fireEvent.changeText(view.getByTestId("mine-price"), "free");
    await fireEvent.press(view.getByTestId("mine-save"));
    expect(view.getByText("Enter a price, like 12.50")).toBeOnTheScreen();
    await fireEvent.changeText(view.getByTestId("mine-price"), "$18.5");
    await fireEvent.press(view.getByTestId("mine-save"));
    expect(mockApi.saveProducts).toHaveBeenCalledWith("s1", "manual", [expect.objectContaining({ name: "Mug", price_cents: 1850, stock: null })]);
  });
  it("adds a photo, and doesn't send it twice when saving fails", async () => {
    ready();
    const view = await show(<ProductEdit />);
    await fireEvent.changeText(view.getByTestId("mine-name"), "Mug");
    await fireEvent.changeText(view.getByTestId("mine-price"), "18.50");
    await fireEvent.press(view.getByTestId("mine-photo-take"));
    expect(mockPhoto.pick).toHaveBeenCalledWith("camera");
    expect(await view.findByTestId("mine-photo-remove")).toBeOnTheScreen();
    mockPhoto.upload.mockResolvedValueOnce({ problem: "The photo didn't upload. Try again." });
    await fireEvent.press(view.getByTestId("mine-save"));
    expect(await view.findByText("The photo didn't upload. Try again.")).toBeOnTheScreen();
    expect(mockApi.saveProducts).not.toHaveBeenCalled();
    mockApi.saveProducts.mockResolvedValueOnce({ added: 0, updated: 0, problem: "x" }).mockResolvedValueOnce({ added: 1, updated: 0, problem: null });
    await fireEvent.press(view.getByTestId("mine-save"));
    expect(await view.findByText("That didn't save. Try again.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("mine-save"));
    expect(mockPhoto.upload).toHaveBeenCalledTimes(2);
    expect(mockApi.saveProducts).toHaveBeenLastCalledWith("s1", "manual", [expect.objectContaining({ image_url: "https://x.test/mug.jpg" })]);
  });
  it("takes a photo off, and leaves a file's photo alone otherwise", async () => {
    ready(); mockParams = { id: "x1" };
    mockApi.saveProducts.mockResolvedValue({ added: 0, updated: 1, problem: null });
    mockApi.product.mockResolvedValue(product({ imageUrl: "https://x.test/old.jpg" }));
    const view = await show(<ProductEdit />);
    await fireEvent.press(await view.findByTestId("mine-save"));
    expect(mockPhoto.upload).not.toHaveBeenCalled();
    expect(mockApi.saveProducts).toHaveBeenLastCalledWith("s1", "csv", [expect.objectContaining({ image_url: "https://x.test/old.jpg" })]);
    await fireEvent.press(view.getByTestId("mine-photo-remove"));
    await fireEvent.press(view.getByTestId("mine-save"));
    expect(mockApi.saveProducts).toHaveBeenLastCalledWith("s1", "csv", [expect.objectContaining({ image_url: "" })]);
  });
  it("says so when the camera is off, and keeps what was there", async () => {
    ready();
    mockPhoto.pick.mockResolvedValueOnce({ problem: "Rapidual can't use the camera." });
    const view = await show(<ProductEdit />);
    await fireEvent.press(view.getByTestId("mine-photo-take"));
    expect(await view.findByText("Rapidual can't use the camera.")).toBeOnTheScreen();
    expect(view.queryByTestId("mine-photo-remove")).toBeNull();
  });
  it("won't change what a shop system owns", async () => {
    ready(); mockParams = { id: "x1" };
    mockApi.product.mockResolvedValue(product({ source: "shopify", status: "live" }));
    const view = await show(<ProductEdit />);
    expect(await view.findByTestId("mine-synced")).toBeOnTheScreen();
    expect(view.queryByTestId("mine-save")).toBeNull();
    await fireEvent.press(view.getByTestId("mine-hide"));
    expect(mockApi.status).toHaveBeenCalledWith("s1", ["x1"], "hidden");
  });
});

describe("the admin", () => {
  const row = (over: object = {}) => ({ ...partner({ status: "applied", stores: [store({ status: "submitted" })] }), contact: "Tess", phone: "9495550100", commissionBps: 1500, since: "2026-12-24T01:00:00Z", ...over });
  it("lists what was taken down, so it can go back", async () => {
    mockAdmin.list.mockResolvedValue([row()]);
    mockAdmin.down.mockResolvedValue([{ id: "x1", name: "Mug", storeName: "Paper & Bow", reason: "Wrong photo" }]);
    const view = await show(<AdminStores />);
    expect(await view.findByText("Paper & Bow: Wrong photo")).toBeOnTheScreen();
    mockAdmin.down.mockResolvedValue([]);
    await fireEvent.press(view.getByText("Put it back"));
    expect(mockAdmin.block).toHaveBeenCalledWith("x1", null);
    expect(view.queryByText("Taken down")).toBeNull();
    mockAdmin.down.mockResolvedValue(undefined);
    const broken = await show(<AdminStores />);
    expect(await broken.findByTestId("down-error")).toBeOnTheScreen();
  });
  it("opens on a store that's waiting, and needs a reason to say no", async () => {
    mockAdmin.list.mockResolvedValue([row()]);
    const view = await show(<AdminStores />);
    expect(await view.findByText("Wants to sell")).toBeOnTheScreen();
    // The account comes before the store.
    expect(view.queryByTestId("review-yes")).toBeNull();
    await fireEvent.press(view.getByTestId("partner-no"));
    await fireEvent.press(view.getByTestId("partner-no-send"));
    expect(view.getByText("Tell them why")).toBeOnTheScreen();
    expect(mockAdmin.partner).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId("partner-no-back"));
    mockAdmin.list.mockResolvedValue([row({ status: "approved" })]);
    await fireEvent.press(view.getByTestId("partner-yes"));
    await fireEvent.press(await view.findByTestId("review-yes"));
    expect(mockAdmin.store).toHaveBeenCalledWith("s1", "live", null);
  });
});

describe("a refund", () => {
  const paid = () => readAdminOrder({ order_id: "ab12cd34-0000-4000-8000-000000000001", state: "confirmed", placed_at: "2026-12-24T01:00:00Z", customer: "Casey", phone: "+19495550100", line1: "1 Test Way", city: "Newport Beach", paid_cents: 4100, refunded_cents: 0,
    stores: [{ id: "s1", name: "Paper & Bow", state: "confirmed", phone: null, items: [{ id: "i1", name: "Mug", price_cents: 1999, qty: 2, confirmed_qty: 1, refunded_qty: 0 }, { id: "i2", name: "Card", price_cents: 500, qty: 1, confirmed_qty: 0, refunded_qty: 0 }] }] });
  it("needs what, who pays, and why", async () => {
    mockAdmin.orders.mockResolvedValue([paid()]);
    const view = await show(<ShopOrdersAdmin />);
    await fireEvent.press(await view.findByTestId("refund-start"));
    // Something that never came can't be refunded.
    expect(view.queryByTestId("refund-i2")).toBeNull();
    await fireEvent.press(view.getByTestId("refund-send"));
    for (const says of ["Pick at least one item", "Pick one", "Say what happened"]) expect(view.getByText(says)).toBeOnTheScreen();
    expect(mockAdmin.refund).not.toHaveBeenCalled();
    await fireEvent.press(view.getByTestId("refund-i1-more"));
    await fireEvent.press(view.getByTestId("refund-us"));
    await fireEvent.changeText(view.getByTestId("refund-note"), "Broke on the way");
    await fireEvent.press(view.getByTestId("refund-send"));
    expect(mockAdmin.refund).toHaveBeenCalledWith("ab12cd34-0000-4000-8000-000000000001", [{ id: "i1", qty: 1 }], "Broke on the way", false);
    expect(await view.findByText("$21.54 is going back to their card.")).toBeOnTheScreen();
  });
  it("a delivery that went wrong waits for a person, and can go out again", async () => {
    mockAdmin.orders.mockResolvedValue([{ ...paid()!, delivery: "problem", driver: "Dee" }]);
    const view = await show(<ShopOrdersAdmin />);
    expect(await view.findByText("Problem")).toBeOnTheScreen();
    mockAdmin.resolve.mockResolvedValueOnce("That didn't save. Try again.");
    await fireEvent.press(view.getByTestId("settle-again"));
    expect(await view.findByText("That didn't save. Try again.")).toBeOnTheScreen();
    mockAdmin.orders.mockResolvedValue([{ ...paid()!, delivery: "on_the_way", driver: null }]);
    await fireEvent.press(view.getByTestId("settle-again"));
    expect(mockAdmin.resolve).toHaveBeenLastCalledWith("ab12cd34-0000-4000-8000-000000000001", true);
    expect(await view.findByText("Needs a driver")).toBeOnTheScreen();
    expect(view.queryByTestId("settle")).toBeNull();
  });
  it("isn't offered before the card is charged", async () => {
    mockAdmin.orders.mockResolvedValue([{ ...paid()!, paidCents: 0 }]);
    const view = await show(<ShopOrdersAdmin />);
    expect(await view.findByText("AB12CD")).toBeOnTheScreen();
    expect(view.queryByTestId("refund-start")).toBeNull();
  });
});

describe("reading what the server sends", () => {
  it("skips what it can't read", () => {
    expect(readPartner(null)).toBeNull();
    expect(readPartner({ id: "p", name: "N", status: "new word", stores: [{ id: "s" }] })).toEqual({ id: "p", name: "N", status: "applied", note: null, stores: [] });
    expect(readStoreOrder({ order_id: "o" })).toBeNull();
  });
  it("makes a short code for the bag", () => { expect(orderCode("ab12cd34-0000-4000-8000-000000000001")).toBe("AB12CD"); });
});
it("keeps the store on screen when a refresh fails", async () => {
  ready();
  mockApi.partner.mockResolvedValue(undefined);
  await act(async () => { await usePartner.getState().load(); });
  expect(usePartner.getState().partner?.name).toBe("Paper & Bow");
});

describe("best sellers", () => {
  it("shows what sold, nothing when nothing has, and a retry when it didn't load", async () => {
    ready();
    const none = await show(<MyStorePage />);
    expect(none.queryByText("Best sellers")).toBeNull();
    mockApi.best.mockResolvedValue([{ name: "Big mug", sold: 1200, cents: 780000 }]);
    const view = await show(<MyStorePage />);
    expect(await view.findByText("Big mug")).toBeOnTheScreen();
    expect(view.getByText("1,200 sold")).toBeOnTheScreen();
    expect(view.getByText("$7,800.00")).toBeOnTheScreen();
    mockApi.best.mockResolvedValue(undefined);
    expect(await (await show(<MyStorePage />)).findByTestId("best-error")).toBeOnTheScreen();
  });
});

describe("ratings", () => {
  it("shows the store its average and what people wrote", async () => {
    ready();
    mockApi.ratings.mockResolvedValue({ average: 4.5, count: 2, notes: [{ stars: 5, note: "Lovely wrapping", at: "2026-12-20T23:30:00Z" }] });
    const view = await show(<MyStorePage />);
    expect(await view.findByText("4.5 out of 5")).toBeOnTheScreen();
    expect(view.getByText(/Lovely wrapping/)).toBeOnTheScreen();
    mockApi.ratings.mockResolvedValue(null);
    expect((await show(<MyStorePage />)).queryByTestId("ratings-card")).toBeNull();
    mockApi.ratings.mockResolvedValue(undefined);
    expect(await (await show(<MyStorePage />)).findByTestId("ratings-error")).toBeOnTheScreen();
  });
});

describe("the store's shelf", () => {
  const mug = { id: "p1", source: "manual", externalId: "m", name: "Mug", description: null, priceCents: 1850, stock: 3, imageUrl: null, status: "live" as const, blocked: null };

  it("saves a count once, after the last tap", async () => {
    jest.useFakeTimers();
    ready();
    mockApi.products.mockResolvedValue({ list: [mug], counts: { live: 1, draft: 0, hidden: 0 } });
    const view = await show(<Products />);
    await fireEvent.press(await view.findByTestId("stock-p1-more"));
    await fireEvent.press(view.getByTestId("stock-p1-more"));
    expect(mockStock).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(800); });
    expect(mockStock).toHaveBeenCalledTimes(1);
    expect(mockStock).toHaveBeenCalledWith("p1", 5);
    // It didn't save, so the shelf goes back to what the server has, and says why.
    mockStock.mockResolvedValueOnce("You're offline. That wasn't saved.");
    await fireEvent.press(view.getByTestId("stock-p1-less"));
    await act(async () => { jest.advanceTimersByTime(800); });
    expect(view.getByTestId("stock-p1-value")).toHaveTextContent("5");
    expect(view.getByText("Mug: You're offline. That wasn't saved.")).toBeOnTheScreen();
    jest.useRealTimers();
  });

  it("leaves the count alone when a shop system keeps it", async () => {
    ready();
    mockApi.products.mockResolvedValue({ list: [{ ...mug, source: "shopify" }], counts: { live: 1, draft: 0, hidden: 0 } });
    const view = await show(<Products />);
    expect(await view.findByText("$18.50 · 3 in stock")).toBeOnTheScreen();
    expect(view.queryByTestId("stock-p1-more")).toBeNull();
  });

  it("puts a new product on sale in one tap, and says so when only half of that worked", async () => {
    ready();
    mockApi.publishAdded.mockResolvedValueOnce("It's saved, but not on sale yet. Try again.");
    const view = await show(<ProductEdit />);
    await fireEvent.changeText(view.getByTestId("mine-name"), "Mug");
    await fireEvent.changeText(view.getByTestId("mine-price"), "18.50");
    await fireEvent.press(view.getByTestId("mine-sell"));
    expect(await view.findByText("It's saved, but not on sale yet. Try again.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("mine-sell"));
    // The same product both times.
    const ids = mockApi.saveProducts.mock.calls.slice(-2).map((c: unknown[]) => (c[2] as { external_id: string }[])[0]!.external_id);
    expect(ids[0]).toBe(ids[1]);
    expect(mockApi.publishAdded).toHaveBeenLastCalledWith("s1", ids[0]);
  });
});
