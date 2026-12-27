import { act, renderHook, waitFor } from "@testing-library/react-native";

jest.mock("expo-router", () => ({ useFocusEffect: (run: () => void) => jest.requireActual("react").useEffect(run, [run]) }));
const mockApi = { store: jest.fn(), products: jest.fn(), byId: jest.fn() };
jest.mock("@/data/shop", () => ({ ...jest.requireActual("@/data/shop"), fetchStore: (id: string) => mockApi.store(id), fetchProducts: (id: string) => mockApi.products(id), fetchProductsById: (ids: string[]) => mockApi.byId(ids) }));
const mockTrack = jest.fn();
jest.mock("@/data/track", () => ({ ...jest.requireActual("@/data/track"), fetchTrack: (id: string) => mockTrack(id) }));
jest.mock("@/lib/orderChannel", () => ({ watchOrder: () => () => undefined }));

import { readyStore, useProduct, useStorePage } from "@/hooks/useShop";
import { readyTrack, useTrackedOrder } from "@/hooks/useTrackedOrder";
import { forgetSeen, see, seen } from "@/lib/seen";
import { rememberHome, useLastHome } from "@/lib/lastHome";

const store = { id: "s1", name: "Paper & Bow", hours: [], closedDays: [] };
const mug = { id: "p1", storeId: "s1", name: "Mug", priceCents: 1000, stock: 3 };
beforeEach(() => { jest.resetAllMocks(); forgetSeen(); });

it("remembers for ten minutes, and nothing after sign-out", () => {
  jest.useFakeTimers();
  see("a", 1);
  expect(seen("a")).toBe(1);
  jest.advanceTimersByTime(11 * 60_000);
  expect(seen("a")).toBeUndefined();
  see("b", 2); forgetSeen();
  expect(seen("b")).toBeUndefined();
  jest.useRealTimers();
});

it("opens a product at once from the store's page, then shows the server's price", async () => {
  mockApi.store.mockResolvedValue(store); mockApi.products.mockResolvedValue([mug]);
  const page = await renderHook(() => useStorePage("s1"));
  await waitFor(() => expect(page.result.current.state.status).toBe("ready"));
  mockApi.byId.mockResolvedValue([{ ...mug, priceCents: 1200 }]);
  const seenFirst: unknown[] = [];
  const product = await renderHook(() => { const p = useProduct("p1"); seenFirst.push(p.state.status === "ready" ? p.state.product.priceCents : p.state.status); return p; });
  expect(seenFirst[0]).toBe(1000);
  await waitFor(() => expect(product.result.current.state).toMatchObject({ status: "ready", product: { priceCents: 1200 } }));
});

it("a product that's gone says so, even if they just saw it", async () => {
  mockApi.store.mockResolvedValue(store); mockApi.products.mockResolvedValue([mug]);
  readyStore("s1");
  await waitFor(() => expect(seen("store:s1")).toBeDefined());
  mockApi.byId.mockResolvedValue([]);
  const product = await renderHook(() => useProduct("p1"));
  await waitFor(() => expect(product.result.current.state.status).toBe("missing"));
});

it("keeps what's on screen when the new answer doesn't come", async () => {
  mockApi.store.mockResolvedValue(store); mockApi.products.mockResolvedValue([mug]);
  readyStore("s1");
  await waitFor(() => expect(seen("store:s1")).toBeDefined());
  mockApi.store.mockResolvedValue(undefined); mockApi.products.mockResolvedValue(undefined);
  const page = await renderHook(() => useStorePage("s1"));
  await act(async () => undefined);
  expect(page.result.current.state.status).toBe("ready");
});

it("Track opens on the order it already has, and asks for the newest", async () => {
  mockTrack.mockResolvedValue({ status: "ready", order: { id: "o1", stage: "scheduled", routeId: "", pickup: null, back: null } });
  await readyTrack("o1");
  mockTrack.mockResolvedValue({ status: "ready", order: { id: "o1", stage: "picked_up", routeId: "", pickup: null, back: null } });
  const first: string[] = [];
  const track = await renderHook(() => { const t = useTrackedOrder("o1"); first.push(t.order?.stage ?? t.status); return t; });
  expect(first[0]).toBe("scheduled");
  await waitFor(() => expect(track.result.current.order?.stage).toBe("picked_up"));
});

it("keeps one person's address, and lets go of it when there isn't one", () => {
  const home = { status: "ready" as const, id: "a", label: "Home", line1: "1 Test Way", lat: 1, lng: 2 };
  rememberHome("u1", home);
  expect(useLastHome.getState()).toMatchObject({ userId: "u1", home });
  rememberHome("u1", { status: "error" });
  expect(useLastHome.getState().home).toEqual(home);
  rememberHome("u1", { status: "empty" });
  expect(useLastHome.getState().home).toBeNull();
});
