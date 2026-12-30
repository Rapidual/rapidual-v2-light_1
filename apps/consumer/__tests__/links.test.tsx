/** A link that opens the app: where it goes, and what happens to it when nobody is signed in yet. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, render } from "@testing-library/react-native";

const mockReplace = jest.fn(), mockPush = jest.fn();
let mockSegments: string[] = [];
let mockStuck = false;
jest.mock("expo-router", () => ({ useRouter: () => ({ replace: mockReplace, push: mockPush, back: jest.fn() }), useSegments: () => mockSegments, Stack: Object.assign(() => null, { Screen: () => null }) }));
jest.mock("@/feedback/FeedbackHost", () => ({ FeedbackHost: () => null }));
jest.mock("expo-splash-screen", () => ({ preventAutoHideAsync: jest.fn().mockResolvedValue(undefined), hideAsync: jest.fn().mockResolvedValue(undefined) }));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("expo-network", () => ({ getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }), addNetworkStateListener: () => ({ remove: () => undefined }) }));
jest.mock("@/lib/push", () => ({ usePushRegistration: () => undefined }));
jest.mock("@/lib/hydrate", () => ({ useLiveHydration: () => undefined, hydrateAll: jest.fn() }));
jest.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/lib/monitoring", () => ({ initMonitoring: jest.fn(), reportClientError: (e: unknown) => { throw e; } }));
jest.mock("@/components/StripeGate", () => ({ StripeGate: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/lib/supabase", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null }, error: null }), signOut: jest.fn(), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: jest.fn() } } }) }, realtime: { setAuth: jest.fn() } } }));
jest.mock("@react-native-async-storage/async-storage", () => {
  const real = jest.requireActual("@react-native-async-storage/async-storage/jest/async-storage-mock") as { getItem: (k: string) => Promise<string | null> };
  return { ...real, getItem: (k: string) => (mockStuck && k === "rapidual.roles" ? new Promise(() => undefined) : real.getItem(k)) };
});

import RootLayout from "../app/_layout";
import { redirectSystemPath } from "../app/+native-intent";
import { fromWeb, noteLink, screenOf, takeLink } from "@/lib/links";
import { useRoles } from "@/store/roles";
import { useSession } from "@/store/session";

const person = (created: string) => ({ access_token: "a", user: { id: "u1", created_at: created, user_metadata: {}, app_metadata: {} } });
const signIn = async (created = "2026-01-01T00:00:00Z") => {
  await act(async () => { mockSegments = ["(auth)", "login"]; useSession.setState({ session: person(created), user: person(created).user, initializing: false } as never); await jest.advanceTimersByTimeAsync(50); });
};
beforeEach(() => {
  jest.useFakeTimers();
  mockReplace.mockClear(); mockPush.mockClear(); mockSegments = []; mockStuck = false; takeLink();
  useSession.setState({ session: null, user: null, initializing: true } as never);
  useRoles.setState({ restored: true });
});
afterEach(() => jest.useRealTimers());

describe("Where a link goes", () => {
  it.each([
    ["https://rapidual.com/r/ABC234", "/refer?code=ABC234"],
    ["https://www.rapidual.com/r/abc234?utm=x", "/refer?code=ABC234"],
    ["https://rapidual.com/r/<script>", "/"],
    ["https://rapidual.com/store/coast-gifts", "/marketplace"],
    ["https://rapidual.com/store/coast-gifts/qr", "/"],
    ["https://rapidual.com/", "/"],
    ["https://rapidual.com", "/"],
    ["https://rapidual.com.evil.example/r/ABC234", null],
    ["https://example.com/r/ABC234", null],
    ["rapidual://track?id=1", null],
  ])("%s", (url, to) => expect(fromWeb(url)).toBe(to));

  it("opens every page iOS hands us, and iOS never hands us a shared delivery", () => {
    const { applinks } = JSON.parse(readFileSync(join(__dirname, "../../web/public/.well-known/apple-app-site-association"), "utf8")) as { applinks: { details: { components: { "/": string; exclude?: boolean }[] }[] } };
    const parts = applinks.details[0]!.components;
    for (const c of parts.filter((x) => !x.exclude)) expect(fromWeb(`https://rapidual.com${c["/"].replace("*", "ABC234")}`)).not.toBe("/");
    expect(parts.find((c) => c["/"] === "/track/*")?.exclude).toBe(true);
  });

  it("reads our own address either way it's written", () => {
    expect(screenOf("rapidual://refer?code=ABC234")).toBe("/refer?code=ABC234");
    expect(screenOf("rapidual:///orders/1")).toBe("/orders/1");
    expect(screenOf("/orders/1")).toBe("/orders/1");
  });

  it("doesn't keep the front door, a sign-in page, or a return from Google", () => {
    for (const l of ["/", "rapidual://", "rapidual:///?code=abc", "rapidual://login", "/(auth)/signup", "/(tabs)", "https://example.com/x"]) { noteLink(l); expect(takeLink()).toBeNull(); }
    noteLink("/refer?code=ABC234");
    expect(takeLink()).toBe("/refer?code=ABC234");
    expect(takeLink()).toBeNull();
  });
});

describe("Signed out when the link comes", () => {
  const start = async () => { await render(<RootLayout />); await act(async () => { await jest.advanceTimersByTimeAsync(6000); }); };

  it("goes to the welcome page, then opens the link once they sign in, one time", async () => {
    expect(redirectSystemPath({ path: "https://rapidual.com/r/ABC234", initial: true })).toBe("/refer?code=ABC234");
    mockSegments = ["refer"];
    await start();
    expect(mockReplace).toHaveBeenLastCalledWith("/(auth)/welcome");
    expect(mockPush).not.toHaveBeenCalled();
    await signIn();
    expect(mockReplace).toHaveBeenLastCalledWith("/(tabs)");
    expect(mockPush.mock.calls).toEqual([["/refer?code=ABC234"]]);
  });

  it("brings a new person's code too, with the first questions underneath", async () => {
    redirectSystemPath({ path: "https://rapidual.com/r/ABC234", initial: true });
    mockSegments = ["refer"];
    await start();
    await signIn(new Date().toISOString());
    expect(mockReplace).toHaveBeenLastCalledWith("/onboarding");
    expect(mockPush.mock.calls).toEqual([["/refer?code=ABC234"]]);
  });

  it("isn't kept for the next person when someone was signed in", async () => {
    redirectSystemPath({ path: "/receipt/1", initial: false });
    mockSegments = ["receipt"];
    useSession.setState({ session: person("2026-01-01T00:00:00Z"), user: person("2026-01-01T00:00:00Z").user, initializing: false } as never);
    await start();
    expect(takeLink()).toBeNull();
  });
});

it("doesn't wait forever for the phone's own storage", async () => {
  mockStuck = true;
  useRoles.setState({ restored: false });
  void useRoles.getState().restore();
  await act(async () => { await jest.advanceTimersByTimeAsync(2100); });
  expect(useRoles.getState().restored).toBe(true);
});
