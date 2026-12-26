import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { ThemeProvider } from "@rapidual/ui";
import { Linking } from "react-native";

const mockPush = jest.fn(); const mockBack = jest.fn(); let mockParams: { name?: string } = {};
jest.mock("expo-router", () => {
  const { useEffect } = require("react");
  return { useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn(), canGoBack: () => true }), useLocalSearchParams: () => mockParams, useFocusEffect: (effect: () => void) => useEffect(effect, [effect]) };
});
const mockApi = { suggest: jest.fn(async (..._a: string[]): Promise<string | null> => null), list: jest.fn(async (_d: boolean): Promise<unknown> => []), set: jest.fn(async (..._a: string[]): Promise<string | null> => null) };
jest.mock("@/lib/storeRequests", () => ({
  ...jest.requireActual("@/lib/storeRequests"),
  suggestStore: (...a: string[]) => mockApi.suggest(...a), fetchStoreRequests: (d: boolean) => mockApi.list(d), setStoreRequest: (...a: string[]) => mockApi.set(...a),
}));

jest.mock("@/lib/addresses", () => ({ ...jest.requireActual("@/lib/addresses"), fetchAddresses: async () => [{ lat: 33.62, lng: -117.87 }] }));
jest.mock("@/data/shop", () => ({ ...jest.requireActual("@/data/shop"), fetchStores: async () => [] }));

import Stores from "../app/(admin)/(tabs)/stores";
import Marketplace from "../app/(tabs)/marketplace";
import SuggestStore from "../app/suggest-store";
import { rememberBigStores } from "@/data/bigStores";
import { readStoreRequest } from "@/lib/storeRequests";

const show = (screen: React.ReactElement) => render(<ThemeProvider scheme="light">{screen}</ThemeProvider>);
beforeEach(() => { jest.clearAllMocks(); mockParams = {}; rememberBigStores([]); });

describe("Shop", () => {
  it("says local stores aren't here yet, and never names one that isn't", async () => {
    const view = await show(<Marketplace />);
    expect(await view.findByText("New local stores are coming to your area")).toBeOnTheScreen();
    // No partnership, no link: not on the page.
    for (const name of ["Costco", "Best Buy", "Bed Bath & Beyond", "Coming soon", "Target", "Walmart", "Big stores"]) expect(view.queryByText(name)).toBeNull();
    await fireEvent.press(view.getByTestId("shop-suggest"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/suggest-store", params: {} });
  });

  it("turns a search with no result into a request", async () => {
    const view = await show(<Marketplace />);
    await fireEvent.changeText(view.getByTestId("store-search"), "Corner Books");
    expect(view.getByText("We don't have Corner Books yet")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("stores-suggest"));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/suggest-store", params: { name: "Corner Books" } });
  });

  it("opens an approved big store's own site, and says so when it can't", async () => {
    rememberBigStores(["target"]);
    const open = jest.spyOn(Linking, "openURL").mockResolvedValueOnce(true).mockRejectedValueOnce(new Error("no"));
    const view = await show(<Marketplace />);
    await fireEvent.press(view.getByTestId("store-target"));
    expect(open).toHaveBeenCalledWith("https://www.target.com");
    expect(view.queryByTestId("store-blocked")).toBeNull();
    await fireEvent.press(view.getByTestId("store-target"));
    expect(await view.findByText("Target's site didn't open. Try again.")).toBeOnTheScreen();
  });
});

describe("suggesting a store", () => {
  it("needs a name, keeps what was typed when it fails, and only says it was added when it was", async () => {
    const view = await show(<SuggestStore />);
    await fireEvent.press(view.getByTestId("suggest-send"));
    expect(view.getByText("Enter the store's name")).toBeOnTheScreen();
    expect(mockApi.suggest).not.toHaveBeenCalled();
    await fireEvent.changeText(view.getByTestId("suggest-name"), " Corner Books ");
    mockApi.suggest.mockResolvedValueOnce("You're offline. That didn't send.");
    await fireEvent.press(view.getByTestId("suggest-send"));
    expect(await view.findByText("You're offline. That didn't send.")).toBeOnTheScreen();
    expect(view.queryByTestId("suggest-sent")).toBeNull();
    await fireEvent.press(view.getByTestId("suggest-send"));
    expect(await view.findByText("We've added Corner Books")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("suggest-again"));
    expect(view.getByTestId("suggest-name").props.value).toBe("");
  });

  it("starts with what they searched for", async () => {
    mockParams = { name: "Corner Books" };
    expect((await show(<SuggestStore />)).getByTestId("suggest-name").props.value).toBe("Corner Books");
  });
});

describe("the admin's list", () => {
  const row = { key: "corner books", name: "Corner Books", status: "new", people: 3, areas: ["Balboa Island"], notes: ["Kids' books"], last_asked: "2026-12-23T17:00:00Z" };
  it("shows who's wanted, moves one along, and never calls an error empty", async () => {
    mockApi.list.mockResolvedValue([readStoreRequest(row)]);
    const view = await show(<Stores />);
    expect(await view.findByText("3 people asked")).toBeOnTheScreen();
    mockApi.set.mockResolvedValueOnce("That didn't save. Try again.");
    await fireEvent.press(view.getByTestId("store-contacted"));
    expect(await view.findByText("That didn't save. Try again.")).toBeOnTheScreen();
    await fireEvent.press(view.getByTestId("store-contacted"));
    await waitFor(() => expect(mockApi.set).toHaveBeenLastCalledWith("corner books", "contacted"));
    mockApi.list.mockResolvedValue(null);
    await fireEvent.press(view.getByTestId("stores-done"));
    expect(await view.findByText("Store requests didn't load")).toBeOnTheScreen();
    expect(view.queryByTestId("stores-none")).toBeNull();
  });
  it("skips a row it can't read", () => {
    expect(readStoreRequest({ ...row, status: "odd" })).toBeNull();
    expect(readStoreRequest(null)).toBeNull();
  });
});
