import { useEffect, useRef } from "react";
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
