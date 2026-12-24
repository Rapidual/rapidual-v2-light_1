/**
 * B-211 launch-hang harness (QA throwaway, driver app).
 * Renders the real app/_layout.tsx with a mocked supabase client and fake timers and asserts the
 * root leaves the loading state (initializing=false, splash hidden, routed) within 5s.
 * Run: pnpm --filter @rapidual/driver exec jest __tests__/b211-launch.test.tsx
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
jest.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: jest.fn().mockResolvedValue(undefined),
  hideAsync: (...a: unknown[]) => mockHide(...a),
}));
jest.mock("expo-status-bar", () => ({ StatusBar: () => null }));
jest.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: ({ children }: any) => children }));
jest.mock("@/lib/push", () => ({ usePushRegistration: () => undefined }));
jest.mock("@/data/ops", () => ({ supabaseConfigured: () => false }));
jest.mock("@/store/manifest", () => ({ useOps: { getState: () => ({ hydrate: jest.fn().mockResolvedValue(undefined) }) } }));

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

const WELCOME = "/(auth)/login";
const HOME = "/(app)/manifest";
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
}
function expectLeftLoading() {
  expect(useSession.getState().initializing).toBe(false);
  expect(mockHide).toHaveBeenCalled();
}

describe("B-211 C9 driver app without Supabase keys (supabaseConfigured() false)", () => {
  test("(d1) unconfigured cold start at '/' -> Login, never a sample route, splash hidden", async () => {
    mockSegments = [];
    await launchAndWait(1000);
    expectLeftLoading();
    expect(mockGetSession).not.toHaveBeenCalled();
    expect(mockReplace).toHaveBeenCalledWith(WELCOME);
    expect(mockReplace).not.toHaveBeenCalledWith(HOME);
  });
  test("(d2) unconfigured inside (auth) stays there", async () => {
    mockSegments = ["(auth)"];
    await launchAndWait(1000);
    expectLeftLoading();
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
