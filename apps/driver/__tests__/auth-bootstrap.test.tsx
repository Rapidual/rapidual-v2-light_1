import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import * as SplashScreen from "expo-splash-screen";
import { AUTH_BOOTSTRAP_TIMEOUT_MS } from "@rapidual/utils";
import { supabaseConfigured } from "@/data/ops";
import { useAuthBootstrap } from "@/lib/authBootstrap";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/store/session";

jest.mock("@/lib/env", () => ({
  env: {
    supabaseUrl: "https://abcd.supabase.co",
    supabaseAnonKey: "anon-key",
    mapboxToken: "",
    stripeKey: "",
  },
}));

jest.mock("@/data/ops", () => ({
  supabaseConfigured: jest.fn(() => true),
}));

jest.mock("@/store/manifest", () => ({
  useOps: {
    getState: () => ({ hydrate: jest.fn().mockResolvedValue(undefined) }),
  },
}));

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

jest.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve(true)),
  hideAsync: jest.fn(() => Promise.resolve()),
}));

const getSession = supabase.auth.getSession as jest.Mock;
const getItem = SecureStore.getItemAsync as jest.Mock;
const hideAsync = SplashScreen.hideAsync as jest.Mock;
const configured = supabaseConfigured as jest.Mock;

const liveSession = {
  access_token: "live-access",
  refresh_token: "live-refresh",
  expires_in: 3600,
  token_type: "bearer",
  user: { id: "user-live" },
};

const cachedRaw = JSON.stringify({
  access_token: "cached-access",
  refresh_token: "cached-refresh",
  expires_in: 3600,
  token_type: "bearer",
  user: { id: "user-cached" },
});

beforeEach(() => {
  configured.mockReturnValue(true);
  useSession.setState({ session: null, user: null, initializing: true, demo: false });
  getSession.mockReset();
  getItem.mockReset();
  hideAsync.mockClear();
  hideAsync.mockResolvedValue(undefined);
  getItem.mockResolvedValue(null);
});

afterEach(() => {
  jest.useRealTimers();
});

async function settled(): Promise<void> {
  await waitFor(() => {
    expect(useSession.getState().initializing).toBe(false);
  });
}

describe("useAuthBootstrap", () => {
  it("finishes with the session when getSession resolves", async () => {
    getSession.mockResolvedValue({ data: { session: liveSession } });
    await renderHook(() => useAuthBootstrap());
    await settled();
    expect(useSession.getState().session?.access_token).toBe("live-access");
    expect(useSession.getState().demo).toBe(false);
    expect(hideAsync).toHaveBeenCalled();
  });

  it("finishes with the cached session when getSession rejects", async () => {
    getSession.mockRejectedValue(new Error("refresh failed"));
    getItem.mockResolvedValue(cachedRaw);
    await renderHook(() => useAuthBootstrap());
    await settled();
    expect(useSession.getState().session?.access_token).toBe("cached-access");
    expect(useSession.getState().initializing).toBe(false);
    expect(hideAsync).toHaveBeenCalled();
  });

  it("finishes when getSession hangs past the timeout", async () => {
    jest.useFakeTimers();
    getSession.mockReturnValue(new Promise(() => undefined));
    getItem.mockResolvedValue(cachedRaw);
    await renderHook(() => useAuthBootstrap());
    expect(useSession.getState().initializing).toBe(true);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(AUTH_BOOTSTRAP_TIMEOUT_MS);
    });
    expect(useSession.getState().initializing).toBe(false);
    expect(useSession.getState().session?.access_token).toBe("cached-access");
    expect(hideAsync).toHaveBeenCalled();
  });

  it("finishes signed out when SecureStore throws", async () => {
    getSession.mockRejectedValue(new Error("getItem failed"));
    getItem.mockRejectedValue(new Error("SecureStore unavailable"));
    await renderHook(() => useAuthBootstrap());
    await settled();
    expect(useSession.getState().session).toBeNull();
    expect(useSession.getState().demo).toBe(false);
    expect(getItem).toHaveBeenCalledWith("sb-abcd-auth-token");
    expect(hideAsync).toHaveBeenCalled();
  });

  it("finishes in demo mode without calling getSession when Supabase is not configured", async () => {
    configured.mockReturnValue(false);
    getSession.mockReturnValue(new Promise(() => undefined));
    await renderHook(() => useAuthBootstrap());
    await settled();
    expect(useSession.getState().demo).toBe(true);
    expect(useSession.getState().session).toBeNull();
    expect(getSession).not.toHaveBeenCalled();
    expect(hideAsync).toHaveBeenCalled();
  });
});
