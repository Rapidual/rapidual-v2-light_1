import { useEffect } from "react";
import * as SplashScreen from "expo-splash-screen";

/** The first real screen should be up long before this. If it isn't, show whatever there is. */
const LATEST_MS = 400;

/**
 * Keeps the launch picture up until there's a screen under it. Hiding it as soon as the
 * app knew who was signed in showed an empty page for a moment, before Home.
 */
export function useSplash(known: boolean, onLaunchPage: boolean): void {
  useEffect(() => {
    if (!known) return;
    const hide = () => { void SplashScreen.hideAsync().catch(() => undefined); };
    if (onLaunchPage) {
      const timer = setTimeout(hide, LATEST_MS);
      return () => clearTimeout(timer);
    }
    // Two frames: one to lay the screen out, one to draw it.
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(hide); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [known, onLaunchPage]);
}
