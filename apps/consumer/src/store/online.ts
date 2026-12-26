import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Network from "expo-network";
import { create } from "zustand";
import { useLastSeen } from "@/lib/lastSeen";

/** Whether the phone has a connection. True until the phone says otherwise. */
export const useOnline = create<{ online: boolean }>(() => ({ online: true }));

const take = (state: Network.NetworkState | undefined) => {
  // "Unknown" isn't offline. Only a clear no counts.
  const online = !(state?.isConnected === false || state?.isInternetReachable === false);
  if (useOnline.getState().online !== online) useOnline.setState({ online });
};

/** Called once, at the root. */
export function useWatchConnection(): void {
  useEffect(() => {
    Network.getNetworkStateAsync().then(take).catch(() => undefined);
    const sub = Network.addNetworkStateListener(take);
    return () => sub.remove();
  }, []);
}

/** Runs when the connection comes back, or the server answers again, not when the screen opens. */
export function useOnReconnect(run: () => void): void {
  const online = useOnline((s) => s.online);
  const back = useLastSeen((s) => s.back);
  const was = useRef(online), seen = useRef(back);
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  useEffect(() => {
    if (online && (!was.current || back !== seen.current)) latest.current();
    was.current = online;
    seen.current = back;
  }, [online, back]);
}

const AGAIN_MS = [10_000, 20_000, 40_000, 60_000];

/**
 * Tries again by itself while something hasn't loaded, a little less often each time. A phone can have
 * a fine connection while our server is having a bad minute, and then no "connection's back" ever comes.
 */
export function useTryAgain(failed: boolean, run: () => void): void {
  const online = useOnline((s) => s.online);
  const tries = useRef(0);
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  useEffect(() => {
    if (!failed || !online) return;
    const wait = AGAIN_MS[Math.min(tries.current, AGAIN_MS.length - 1)];
    const timer = setTimeout(() => { tries.current += 1; if (AppState.currentState !== "background") latest.current(); }, wait);
    return () => clearTimeout(timer);
  }, [failed, online]);
}
