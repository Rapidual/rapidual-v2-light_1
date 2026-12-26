import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Network from "expo-network";
import { create } from "zustand";
import { env } from "@/lib/env";
import { useLastSeen } from "@/lib/lastSeen";

/** Whether the phone has a connection. True until the phone says otherwise. */
export const useOnline = create<{ online: boolean }>(() => ({ online: true }));

const ASK_MS = 4_000;
const RECHECK_MS = 15_000;
const say = (online: boolean) => { if (useOnline.getState().online !== online) useOnline.setState({ online }); };

/** Whether our server answers. Any answer counts, even a no. With no signal this fails at once. */
async function reached(): Promise<boolean> {
  if (!env.supabaseUrl) return false;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ASK_MS);
  try {
    await fetch(`${env.supabaseUrl}/auth/v1/health`, { headers: { apikey: env.supabaseAnonKey }, signal: stop.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

let turn = 0;
/**
 * iOS can be wrong about this. The library gives it five seconds to answer at launch and calls silence
 * "no connection", after the real answer already came. So a no is checked before anyone sees "Offline".
 */
async function take(state: Network.NetworkState | undefined): Promise<void> {
  const mine = ++turn;
  // "Unknown" isn't offline. Only a clear no counts.
  if (!(state?.isConnected === false || state?.isInternetReachable === false)) { say(true); return; }
  const answered = await reached();
  if (mine === turn) say(answered);
}

/** Called once, at the root. */
export function useWatchConnection(): void {
  const online = useOnline((s) => s.online);
  useEffect(() => {
    // Only for the first answer. Once the phone has reported a change, that's newer.
    let heard = false;
    Network.getNetworkStateAsync().then((state) => { if (!heard) void take(state); }).catch(() => undefined);
    const sub = Network.addNetworkStateListener((state) => { heard = true; void take(state); });
    return () => { turn += 1; sub.remove(); };
  }, []);
  // While it says offline, keep looking. A missed "you're back" would leave the app stuck on old news.
  useEffect(() => {
    if (online) return;
    const look = async () => { const mine = ++turn; if (AppState.currentState !== "background" && await reached() && mine === turn) say(true); };
    const timer = setInterval(() => void look(), RECHECK_MS);
    return () => clearInterval(timer);
  }, [online]);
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
