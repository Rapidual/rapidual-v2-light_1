export type MotionMode = "enroute" | "at_stop" | "idle" | "parked";
export type GpsAccuracy = "high" | "balanced" | "low";

export interface GpsCadence {
  mode: MotionMode;
  timeInterval: number;
  distanceInterval: number;
  accuracy: GpsAccuracy;
  upload: boolean;
}

export interface GpsFix {
  lat: number;
  lng: number;
  heading: number | null;
  accuracyM: number | null;
  speedMps: number | null;
  observedAt: string;
}

const PARKED_SPEED = 0.6;
const IDLE_SPEED = 2.2;

export function classifyMotion(input: {
  speedMps: number | null;
  nearStop: boolean;
  parkedForMs: number;
}): MotionMode {
  if (input.nearStop) return "at_stop";
  const speed = input.speedMps ?? 0;
  if (speed <= PARKED_SPEED && input.parkedForMs >= 45_000) return "parked";
  if (speed <= IDLE_SPEED) return "idle";
  return "enroute";
}

/**
 * Higher frequency while driving to a stop. Conservative when parked.
 * Offline still records locally; upload waits for signal.
 */
export function cadenceFor(mode: MotionMode, online: boolean): GpsCadence {
  if (mode === "enroute") {
    return { mode, timeInterval: 4000, distanceInterval: 15, accuracy: "high", upload: online };
  }
  if (mode === "at_stop") {
    return { mode, timeInterval: 8000, distanceInterval: 20, accuracy: "balanced", upload: online };
  }
  if (mode === "idle") {
    return { mode, timeInterval: 15_000, distanceInterval: 40, accuracy: "balanced", upload: online };
  }
  return { mode, timeInterval: 30_000, distanceInterval: 80, accuracy: "low", upload: online };
}

export class BreadcrumbBuffer {
  private fixes: GpsFix[] = [];

  constructor(private readonly limit = 400) {}

  add(fix: GpsFix): void {
    this.fixes.push(fix);
    if (this.fixes.length > this.limit) this.fixes = this.fixes.slice(-this.limit);
  }

  peek(): GpsFix[] {
    return [...this.fixes];
  }

  drain(): GpsFix[] {
    const out = this.fixes;
    this.fixes = [];
    return out;
  }

  latest(): GpsFix | null {
    return this.fixes.at(-1) ?? null;
  }

  size(): number {
    return this.fixes.length;
  }
}

export function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (n: number) => (n * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
