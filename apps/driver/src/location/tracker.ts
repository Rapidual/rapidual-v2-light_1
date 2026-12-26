import { Platform } from "react-native";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import {
  BreadcrumbBuffer,
  cadenceFor,
  classifyMotion,
  metersBetween,
  type GpsFix,
  type MotionMode,
} from "@rapidual/driver-offline";
import { connectivity, enqueueAction } from "../offline/runtime";
import { supabase } from "../supabase";

export const LOCATION_TASK = "rapidual-driver-field-location";

const buffer = new BreadcrumbBuffer();
let userId: string | null = null;
let routeId: string | null = null;
let nextStop: { lat: number; lng: number } | null = null;
let parkedSince = Date.now();
let lastMode: MotionMode = "idle";
let watch: Location.LocationSubscription | null = null;
let lastUploadAt = 0;

export function setTrackingContext(input: { userId: string | null; routeId: string | null; nextStop: { lat: number; lng: number } | null }): void {
  userId = input.userId;
  routeId = input.routeId;
  nextStop = input.nextStop;
}

function toFix(loc: Location.LocationObject): GpsFix {
  return {
    lat: loc.coords.latitude,
    lng: loc.coords.longitude,
    heading: loc.coords.heading,
    accuracyM: loc.coords.accuracy,
    speedMps: loc.coords.speed,
    observedAt: new Date(loc.timestamp).toISOString(),
  };
}

async function uploadLatest(fix: GpsFix): Promise<void> {
  await supabase.rpc("heartbeat", {
    p_lat: fix.lat,
    p_lng: fix.lng,
    p_heading: fix.heading,
    p_accuracy_m: fix.accuracyM,
  });
}

async function handleFix(fix: GpsFix): Promise<void> {
  const speed = fix.speedMps ?? 0;
  if (speed > 0.6) parkedSince = Date.now();
  const nearStop = Boolean(nextStop && metersBetween(fix, nextStop) <= 75);
  const mode = classifyMotion({ speedMps: fix.speedMps, nearStop, parkedForMs: Date.now() - parkedSince });
  const modeChanged = mode !== lastMode;
  lastMode = mode;
  buffer.add(fix);
  if (!userId) return;
  const online = connectivity.current() === "online";
  const cadence = cadenceFor(mode, online);
  if (!online) {
    await enqueueAction(userId, {
      type: "gps_breadcrumb",
      lat: fix.lat,
      lng: fix.lng,
      heading: fix.heading,
      accuracyM: fix.accuracyM,
      observedAt: fix.observedAt,
      routeId,
    });
  } else if (Date.now() - lastUploadAt >= cadence.timeInterval) {
    lastUploadAt = Date.now();
    await uploadLatest(fix).catch(() => undefined);
    buffer.drain();
  }
  if (modeChanged) await startNative(mode);
}

TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) return;
  const newest = (data as { locations?: Location.LocationObject[] })?.locations?.at(-1);
  if (newest) await handleFix(toFix(newest));
});

async function startNative(mode: MotionMode): Promise<void> {
  if (Platform.OS === "web") return;
  const cadence = cadenceFor(mode, connectivity.current() === "online");
  const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
  if (running) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: cadence.accuracy === "high" ? Location.Accuracy.High : cadence.accuracy === "low" ? Location.Accuracy.Low : Location.Accuracy.Balanced,
    timeInterval: cadence.timeInterval,
    distanceInterval: cadence.distanceInterval,
    pausesUpdatesAutomatically: mode === "parked",
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: "Rapidual Driver: on route",
      notificationBody: "Location stays on while you're working a stop.",
    },
  });
}

export async function startTracking(): Promise<boolean> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return false;
  if (watch) watch.remove();
  const cadence = cadenceFor(lastMode, true);
  watch = await Location.watchPositionAsync(
    {
      accuracy: cadence.accuracy === "high" ? Location.Accuracy.High : Location.Accuracy.Balanced,
      timeInterval: cadence.timeInterval,
      distanceInterval: cadence.distanceInterval,
    },
    (loc) => {
      void handleFix(toFix(loc));
    },
  );
  await startNative(lastMode);
  return true;
}

export async function stopTracking(): Promise<void> {
  watch?.remove();
  watch = null;
  if (Platform.OS === "web") return;
  const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
  if (running) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
}

/** When signal returns, flush the buffered trail through the offline queue. */
export async function flushBufferedTrail(): Promise<void> {
  if (!userId || connectivity.current() !== "online") return;
  const trail = buffer.drain();
  for (const fix of trail) {
    await enqueueAction(userId, {
      type: "gps_breadcrumb",
      lat: fix.lat,
      lng: fix.lng,
      heading: fix.heading,
      accuracyM: fix.accuracyM,
      observedAt: fix.observedAt,
      routeId,
    });
  }
}
