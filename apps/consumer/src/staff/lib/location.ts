import { useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { driverChannel, DRIVER_LOCATION_EVENT } from "@rapidual/shared";
import { driverLocationPayload, type NextStop } from "@rapidual/utils";
import { authorizeRealtime } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";
import { heartbeat } from "@/staff/data/offers";
import { noticeArrival } from "@/staff/store/arrivals";

export const LOCATION_TASK = "rapidual-driver-location";

// The background task runs outside React, so these are module-level.
let activeRouteIds: string[] = [];
let activeNext: NextStop | null = null;
/** The stop being driven to, so a customer sees only the driver who is on the way to them. */
export const setNextStop = (next: NextStop | null) => {
  activeNext = next;
};
export const setActiveRoutes = (routeIds: readonly string[]) => {
  activeRouteIds = [...new Set(routeIds.filter((id) => id.trim().length > 0))];
};

/** On only for a driver the server lets take trips. Nobody else's position goes to the search. */
let heartbeats = false;
let lastBeat = 0;
export const setHeartbeats = (on: boolean) => { heartbeats = on; lastBeat = 0; };
export const HEARTBEAT_MS = 12_000;

/** True or null when all is well. False when the server says the shift has ended. */
export async function beat(at: { lat: number; lng: number }): Promise<boolean | null> {
  if (!heartbeats || Date.now() - lastBeat < HEARTBEAT_MS) return null;
  lastBeat = Date.now();
  return heartbeat(at);
}

/** Sends where they are this second. "I'm here" is checked against it, and the last beat can be 12 seconds old. */
export async function beatNow(): Promise<void> {
  try {
    const fix = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => { setTimeout(() => resolve(null), 4000); }),
    ]);
    if (!fix) return;
    lastBeat = Date.now();
    await heartbeat({ lat: fix.coords.latitude, lng: fix.coords.longitude });
  } catch {
    // The server still has the last one.
  }
}

function subscribeWithTimeout(channel: ReturnType<typeof supabase.channel>): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 4000);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        clearTimeout(timer);
        resolve(true);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        clearTimeout(timer);
        resolve(false);
      }
    });
  });
}

// Background task: broadcasts the latest fix on each private route channel
// even when the app is backgrounded. A denied or timed-out join must not hang
// the task. Requires a dev build (background location + task manager).
TaskManager.defineTask(LOCATION_TASK, async ({ data, error }) => {
  if (error) return;
  const newest = (data as { locations?: Location.LocationObject[] })?.locations?.at(-1);
  // Maps is usually in front on the way to a stop, so this is where most arrivals are noticed.
  if (newest) noticeArrival({ lat: newest.coords.latitude, lng: newest.coords.longitude });
  if (activeRouteIds.length === 0 && !heartbeats) return;
  // On screen, useDriverBroadcast owns these channels. Joining the same topic
  // here would return its channel, and removing it below would cut it off.
  if (AppState.currentState === "active") return;
  const locations = (data as { locations?: Location.LocationObject[] })?.locations ?? [];
  const last = locations[locations.length - 1];
  if (!last) return;

  await beat({ lat: last.coords.latitude, lng: last.coords.longitude });
  if (activeRouteIds.length === 0) return;
  await authorizeRealtime();
  const payload = driverLocationPayload({ lat: last.coords.latitude, lng: last.coords.longitude }, activeNext);
  if (!payload) return;
  for (const routeId of activeRouteIds) {
    const ch = supabase.channel(driverChannel(routeId), {
      config: { private: true, broadcast: { self: false } },
    });
    const joined = await subscribeWithTimeout(ch);
    if (joined) {
      await ch.send({ type: "broadcast", event: DRIVER_LOCATION_EVENT, payload });
    }
    await supabase.removeChannel(ch);
  }
});

/** True when the driver's position is being shared. A phone that refuses is false, never an error. */
export async function startBackgroundLocation(routeIds: readonly string[]): Promise<boolean> {
  setActiveRoutes(routeIds);
  try {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (!fg.granted) return false;
    // A browser preview has no background task. The open screen still shares.
    if (Platform.OS === "web") return true;
    // "While using" is enough. The driver starts this with the app open, so iOS keeps it going behind Maps, with the
    // blue mark on screen, until they go offline. Never ask for "Always": nobody needs to be followed off shift.

    const already = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
    if (already) return true;

    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 8000,
      distanceInterval: 40,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: "Rapidual: on route",
        notificationBody: "Customers on your route can see when you're close.",
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function stopBackgroundLocation(): Promise<void> {
  setActiveRoutes([]);
  if (Platform.OS === "web") return;
  const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false);
  if (running) await Location.stopLocationUpdatesAsync(LOCATION_TASK).catch(() => undefined);
}

/** The last fix any screen had, so opening a second map doesn't start from nothing. */
let latest: { lat: number; lng: number; at: number } | null = null;
const FRESH_MS = 60_000;

/** Foreground live position for the map marker (null until the first fix). */
export function useDriverPosition() {
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(() => (latest && Date.now() - latest.at < FRESH_MS ? { lat: latest.lat, lng: latest.lng } : null));
  const sub = useRef<Location.LocationSubscription | null>(null);

  useEffect(() => {
    let active = true;
    const watch = async () => {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (!granted || !active) return;
      sub.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, timeInterval: 5000, distanceInterval: 25 },
        (loc) => {
          const at = { lat: loc.coords.latitude, lng: loc.coords.longitude };
          latest = { ...at, at: Date.now() };
          noticeArrival(at);
          if (active) setCoords(at);
        },
      );
    };
    // Location off or unavailable: the map just has no dot for them.
    watch().catch(() => undefined);
    return () => {
      active = false;
      sub.current?.remove();
    };
  }, []);

  return coords;
}
