import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

/** Runs when they come back to the app, from Maps, a call, or a locked phone. Timers slept, so what's on screen is old. */
export function useOnActive(run: () => void, on = true): void {
  const latest = useRef(run);
  useEffect(() => { latest.current = run; });
  useEffect(() => {
    if (!on) return;
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") latest.current(); });
    return () => sub.remove();
  }, [on]);
}
/** False while the app is behind something else. */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setActive(s !== "background"));
    return () => sub.remove();
  }, []);
  return active;
}
