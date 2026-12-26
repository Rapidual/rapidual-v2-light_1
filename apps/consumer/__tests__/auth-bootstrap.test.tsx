import { act, renderHook, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { AUTH_BOOTSTRAP_TIMEOUT_MS } from "@rapidual/utils";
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

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const getSession = supabase.auth.getSession as jest.Mock;
const getItem = SecureStore.getItemAsync as jest.Mock;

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
  useSession.setState({ session: null, user: null, initializing: true });
  getSession.mockReset();
  getItem.mockReset();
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
    expect(useSession.getState().user?.id).toBe("user-live");
  });

  it("finishes with the cached session when getSession rejects", async () => {
    getSession.mockRejectedValue(new Error("refresh failed"));
    getItem.mockResolvedValue(cachedRaw);
    await renderHook(() => useAuthBootstrap());
    await settled();
    expect(useSession.getState().session?.access_token).toBe("cached-access");
    expect(useSession.getState().initializing).toBe(false);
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
  });

  it("finishes signed out when SecureStore throws", async () => {
    getSession.mockRejectedValue(new Error("getItem failed"));
    getItem.mockRejectedValue(new Error("SecureStore unavailable"));
    await renderHook(() => useAuthBootstrap());
    await settled();
    expect(useSession.getState().session).toBeNull();
    expect(useSession.getState().user).toBeNull();
    expect(getItem).toHaveBeenCalledWith("sb-abcd-auth-token");
  });

  it("opens as whoever was here while a slow sign-in renews, instead of waiting five seconds", async () => {
    jest.useFakeTimers();
    let renew: (v: unknown) => void = () => undefined;
    getSession.mockReturnValue(new Promise((done) => { renew = done; }));
    getItem.mockResolvedValue(cachedRaw);
    const { result } = await renderHook(() => useAuthBootstrap());
    await act(async () => { await jest.advanceTimersByTimeAsync(700); });
    expect(useSession.getState()).toMatchObject({ initializing: false, session: { access_token: "cached-access" } });
    expect(result.current.offline).toBe(false);
    await act(async () => { renew({ data: { session: liveSession }, error: null }); await jest.advanceTimersByTimeAsync(0); });
    expect(useSession.getState().session?.access_token).toBe("live-access");
  });

  it("signs out after all when that sign-in turns out to be no good", async () => {
    jest.useFakeTimers();
    let renew: (v: unknown) => void = () => undefined;
    getSession.mockReturnValue(new Promise((done) => { renew = done; }));
    getItem.mockResolvedValue(cachedRaw);
    await renderHook(() => useAuthBootstrap());
    await act(async () => { await jest.advanceTimersByTimeAsync(700); });
    await act(async () => { renew({ data: { session: null }, error: Object.assign(new Error("Invalid Refresh Token: Refresh Token Not Found"), { name: "AuthApiError" }) }); await jest.advanceTimersByTimeAsync(0); });
    expect(useSession.getState().session).toBeNull();
  });

  it("keeps them signed in when the server can't be reached to renew it", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: Object.assign(new Error("Network request failed"), { name: "AuthRetryableFetchError" }) });
    getItem.mockResolvedValue(cachedRaw);
    const { result } = await renderHook(() => useAuthBootstrap());
    await settled();
    expect(useSession.getState().session?.access_token).toBe("cached-access");
    expect(result.current.offline).toBe(true);
  });
});
