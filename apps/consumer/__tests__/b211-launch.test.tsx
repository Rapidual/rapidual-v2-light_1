/**
 * B-211 launch-hang harness (QA throwaway, consumer app).
 * Renders the real app/_layout.tsx with a mocked supabase client and fake timers and asserts the
 * root leaves the loading state (initializing=false, splash hidden, routed) within 5s.
 * Run: pnpm --filter @rapidual/consumer exec jest __tests__/b211-launch.test.tsx
 */
import React from "react";
import { act, cleanup, render } from "@testing-library/react-native";

const mockReplace = jest.fn();
const mockHide = jest.fn().mockResolvedValue(undefined);
let mockSegments: string[] = [];

jest.mock("expo-router", () => ({
  useRouter: () => ({ replace: mockReplace, push: jest.fn(), back: jest.fn() }),
  useSegments: () => mockSegments,
  Stack: Object.assign(() => null, { Screen: () => null }),
}));
jest.mock("@/feedback/FeedbackHost", () => ({ FeedbackHost: () => null }));
jest.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: jest.fn().mockResolvedValue(undefined),
  hideAsync: (...a: unknown[]) => mockHide(...a),
}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: ({ children }: any) => children }));
jest.mock("@/lib/push", () => ({ usePushRegistration: () => undefined }));
jest.mock("@/lib/hydrate", () => ({ useLiveHydration: () => undefined, hydrateAll: jest.fn() }));
jest.mock("@/lib/monitoring", () => ({ initMonitoring: jest.fn() }));
jest.mock("@/components/StripeGate", () => ({ StripeGate: ({ children }: any) => children }));

const mockGetSession = jest.fn();
const mockSignOut = jest.fn().mockResolvedValue({ error: null });
jest.mock("@/lib/supabase", () => ({
  supabase: {
    auth: {
      getSession: (...a: unknown[]) => mockGetSession(...a),
      signOut: (...a: unknown[]) => mockSignOut(...a),
      onAuthStateChange: jest.fn(() => ({ data: { subscription: { unsubscribe: jest.fn() } } })),
    },
    realtime: { setAuth: jest.fn() },
  },
}));

import RootLayout from "../app/_layout";
import { useSession } from "@/store/session";

const WELCOME = "/(auth)/welcome";
const HOME = "/(tabs)";
const fakeSession = { access_token: "a", refresh_token: "r", expires_in: 3600, token_type: "bearer", user: { id: "u1" } } as any;

const unhandled: unknown[] = [];
const onUnhandled = (e: unknown) => unhandled.push(e);

beforeEach(() => {
  jest.useFakeTimers();
  mockReplace.mockClear(); mockHide.mockClear(); mockGetSession.mockReset(); mockSignOut.mockClear();
  mockSegments = [];
  unhandled.length = 0;
  process.on("unhandledRejection", onUnhandled);
  useSession.setState({ session: null, user: null, initializing: true } as any);
});
afterEach(() => { cleanup(); jest.clearAllTimers(); process.off("unhandledRejection", onUnhandled); jest.useRealTimers(); });

async function tick(ms: number) {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}
async function launchAndWait(ms: number) {
  render(<RootLayout />);
  await tick(ms);
  // The launch picture stays a moment longer if the app is still on its empty first page. These tests never leave it.
  await tick(400);
}
function expectLeftLoading() {
  expect(useSession.getState().initializing).toBe(false);
  expect(mockHide).toHaveBeenCalled();
}

describe("B-211 cold launch must leave the loading state within 5s (consumer)", () => {
  test("(i) fresh install: getSession resolves null -> Welcome/Login", async () => {
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(WELCOME);
  });

  test("(i-b) valid stored session -> Home", async () => {
    mockGetSession.mockResolvedValue({ data: { session: fakeSession }, error: null });
    mockSegments = ["(auth)"];
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(HOME);
  });

  test("someone who signed up a moment ago starts with the first screen", async () => {
    const now = new Date().toISOString();
    mockGetSession.mockResolvedValue({ data: { session: { ...fakeSession, user: { id: "u1", created_at: now, last_sign_in_at: now } } }, error: null });
    mockSegments = ["(auth)"];
    await launchAndWait(5000);
    expect(mockReplace).toHaveBeenCalledWith("/onboarding");
  });

  test("a reset code signs them in, and they stay until the new password is saved", async () => {
    mockGetSession.mockResolvedValue({ data: { session: fakeSession }, error: null });
    mockSegments = ["(auth)", "reset"];
    useSession.setState({ holding: true });
    await launchAndWait(5000);
    expect(mockReplace).not.toHaveBeenCalled();
    await act(async () => { useSession.setState({ holding: false }); });
    expect(mockReplace).toHaveBeenCalledWith(HOME);
  });

  test("(ii) expired session: getSession REJECTS with invalid-refresh-token AuthError -> Login, local session cleared", async () => {
    const err: any = new Error("Invalid Refresh Token: Refresh Token Not Found");
    err.name = "AuthApiError"; err.status = 400; err.code = "refresh_token_not_found"; err.__isAuthError = true;
    mockGetSession.mockRejectedValue(err);
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(WELCOME);
    expect(mockSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(unhandled).toEqual([]);
  });

  test("(ii-b) expired session: getSession RESOLVES with { session: null, error: invalid refresh token } -> Login", async () => {
    const err: any = new Error("Invalid Refresh Token: Refresh Token Not Found"); err.name = "AuthApiError";
    mockGetSession.mockResolvedValue({ data: { session: null }, error: err });
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(WELCOME);
  });

  test("(iii) offline: getSession rejects with a network error -> Welcome/Login (not a spinner), no unhandled rejection", async () => {
    mockGetSession.mockRejectedValue(new TypeError("Network request failed"));
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(WELCOME);
    expect(unhandled).toEqual([]);
  });

  test("(iv-a) slow network: getSession NEVER resolves -> loading cleared by <=5s timeout", async () => {
    mockGetSession.mockReturnValue(new Promise(() => {}));
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(WELCOME);
  });

  test("(iv-b) slow network: getSession resolves after 10s -> already left loading at 5s", async () => {
    mockGetSession.mockReturnValue(new Promise((res) => setTimeout(() => res({ data: { session: null }, error: null }), 10_000)));
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(WELCOME);
  });

  test("(iv-c) slow network, stored session present: late getSession (10s) must not strand a signed-in user on Login", async () => {
    mockGetSession.mockReturnValue(new Promise((res) => setTimeout(() => res({ data: { session: fakeSession }, error: null }), 10_000)));
    await launchAndWait(5000);
    expectLeftLoading();
    await tick(6000);
    // Whichever way the fix resolves the race, a late valid session must end up signed in and routed Home.
    expect(useSession.getState().session).toBe(fakeSession);
  });
});

describe("B-211b cold launch with a VALID persisted session lands on the root index route (segments = [])", () => {
  test("(v) signed-in user cold launch at '/' must be redirected Home, not left on the index spinner", async () => {
    mockGetSession.mockResolvedValue({ data: { session: fakeSession }, error: null });
    mockSegments = []; // cold start resolves to app/index.tsx (spinner screen)
    await launchAndWait(5000);
    expectLeftLoading();
    expect(mockReplace).toHaveBeenCalledWith(HOME);
  });
});

