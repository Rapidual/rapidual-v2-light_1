import { act, renderHook } from "@testing-library/react-native";
import * as Network from "expo-network";
import { useOnline, useWatchConnection } from "@/store/online";

jest.mock("@/lib/env", () => ({ env: { supabaseUrl: "https://abcd.supabase.co", supabaseAnonKey: "anon", mapboxToken: "", stripeKey: "" } }));
const NO = { isConnected: false, isInternetReachable: false } as Network.NetworkState, YES = { isConnected: true, isInternetReachable: true } as Network.NetworkState;
const ask = jest.fn();
let tell: (s: Network.NetworkState) => void = () => undefined;
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
beforeEach(() => {
  jest.useFakeTimers();
  useOnline.setState({ online: true });
  ask.mockReset();
  global.fetch = ask as never;
  jest.spyOn(Network, "addNetworkStateListener").mockImplementation((f) => { tell = f as never; return { remove: jest.fn() } as never; });
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

it("doesn't say Offline while our server is answering, whatever the phone says", async () => {
  jest.spyOn(Network, "getNetworkStateAsync").mockResolvedValue(NO);
  ask.mockResolvedValue({ ok: true });
  await renderHook(() => useWatchConnection());
  await wait(100);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(useOnline.getState().online).toBe(true);
});

it("ignores a first answer that comes after a newer one", async () => {
  jest.spyOn(Network, "getNetworkStateAsync").mockImplementation(() => new Promise((r) => setTimeout(() => r(NO), 5_000)));
  ask.mockRejectedValue(new TypeError("Network request failed"));
  await renderHook(() => useWatchConnection());
  await act(async () => { tell(YES); });
  await wait(6_000);
  expect(useOnline.getState().online).toBe(true);
});

it("says Offline when it really is, and notices by itself when it's back", async () => {
  jest.spyOn(Network, "getNetworkStateAsync").mockResolvedValue(YES);
  ask.mockRejectedValue(new TypeError("Network request failed"));
  await renderHook(() => useWatchConnection());
  await act(async () => { tell(NO); });
  await wait(10);
  expect(useOnline.getState().online).toBe(false);
  // The phone never says it's back. The server answers.
  ask.mockResolvedValue({ ok: true });
  await wait(15_000);
  expect(useOnline.getState().online).toBe(true);
});
