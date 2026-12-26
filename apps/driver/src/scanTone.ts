import { Platform } from "react-native";
import { success } from "./haptics";

/** Haptic always. A short tone on web, where the dock scanner is often a laptop. */
export function confirmScan(): void {
  success();
  if (Platform.OS !== "web" || typeof window === "undefined") return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = 880;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
    osc.onended = () => {
      void ctx.close();
    };
  } catch {
    // A blocked audio context must not stop the scan.
  }
}
