import { useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Location from "expo-location";
import { hasCoords } from "@/staff/components/map/projection";
import { setHeartbeats } from "@/staff/lib/location";
import { ocClockMinutes, ocToday } from "@/staff/lib/ocDate";
import type { Trigger } from "@/staff/data/routePlan";
import { useArrivals, setArrivalTarget } from "@/staff/store/arrivals";
import { useOps } from "@/staff/store/manifest";
import { useRoutePlan } from "@/staff/store/routePlan";
import { useOnReconnect } from "@/store/online";
import { arrange, timesHold } from "@/staff/route/plan";
import { useShift } from "@/staff/store/shift";

/** Dispatch can add several stops one after another. They're one change. */
export const SETTLE_MS = 1200;
/** How often to ask again when the driver is behind. */
export const LATE_EVERY_MS = 10 * 60_000;

const isOpen = (status: string | undefined) => status === "pending" || status === "enroute";

/** Why the order may need another look, from what the server last said about each stop. */
export function whatChanged(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): Trigger | null {
  if ([...after].some(([id, status]) => isOpen(status) && !before.has(id))) return "added";
  if ([...before].some(([id, status]) => isOpen(status) && (!after.has(id) || after.get(id) === "exception"))) return "skipped";
  if ([...before].some(([id, status]) => isOpen(status) && after.get(id) === "completed")) return "completed";
  return null;
}

async function whereNow(): Promise<{ lat: number; lng: number } | null> {
  try {
    const fix = await Location.getLastKnownPositionAsync({ maxAge: 5 * 60_000 });
    return fix ? { lat: fix.coords.latitude, lng: fix.coords.longitude } : null;
  } catch {
    return null;
  }
}

/** Keeps the driver's order current from any screen. Does nothing while the switch is off. */
export function RoutePlanHost() {
  const userId = useOps((s) => s.userId);
  // The server's own view. Work still on this phone hasn't happened yet as far as the engine knows.
  const base = useOps((s) => s.base);
  const online = useShift((s) => s.status === "online");
  const enabled = useRoutePlan((s) => s.enabled);
  const { load, again } = useRoutePlan.getState();
  const seen = useRef<Map<string, string> | null>(null);
  const lastLate = useRef(0);

  useEffect(() => {
    if (!online || !userId) return;
    void load(userId);
    const sub = AppState.addEventListener("change", (state) => { if (state === "active") void load(userId); });
    return () => sub.remove();
  }, [load, online, userId]);

  // The plan can load after the shift does. Dispatch's map starts then.
  useEffect(() => { if (enabled && online) setHeartbeats(true); }, [enabled, online]);

  useEffect(() => {
    if (!enabled || !online) { seen.current = null; return; }
    const now = new Map((base?.stops ?? []).filter((s) => s.assignedDriverId === userId && s.serviceDate === ocToday()).map((s) => [s.id, s.status] as const));
    const planned = new Set((useRoutePlan.getState().plan?.stops ?? []).map((s) => s.id));
    // First look: ask only when the saved plan is missing something.
    const trigger = seen.current ? whatChanged(seen.current, now)
      : [...now].some(([id, status]) => isOpen(status) && !planned.has(id)) ? "added" : null;
    if (!trigger) { seen.current = now; return; }
    const timer = setTimeout(() => {
      seen.current = now;
      const current = [...now].find(([, status]) => status === "enroute")?.[0] ?? null;
      const open = [...now].filter(([, status]) => isOpen(status)).map(([id]) => id);
      void whereNow().then((at) => again(trigger, current, at, open));
    }, seen.current ? SETTLE_MS : 0);
    return () => clearTimeout(timer);
  }, [again, base, enabled, online, userId]);

  useEffect(() => {
    if (!enabled || !online) return;
    const timer = setInterval(() => {
      const { plan } = useRoutePlan.getState();
      const { stops } = useOps.getState().manifest;
      const rows = arrange(stops, plan, 0);
      if (!plan || rows.length === 0 || timesHold(plan, rows, ocToday(), ocClockMinutes()) || Date.now() - lastLate.current < LATE_EVERY_MS) return;
      lastLate.current = Date.now();
      void whereNow().then((at) => again("late", stops.find((s) => s.stopStatus === "enroute")?.id ?? null, at, rows.map((r) => r.key)));
    }, 60_000);
    return () => clearInterval(timer);
  }, [again, enabled, online]);

  // The stop they're driving to, for noticing when they get there.
  const target = useOps((s) => s.manifest.stops.find((x) => x.stopStatus === "enroute"));
  useEffect(() => {
    setArrivalTarget(enabled && online && target && hasCoords(target) ? { userId, stopId: target.id, lat: target.lat, lng: target.lng } : null);
    return () => setArrivalTarget(null);
  }, [enabled, online, target, userId]);

  const flush = () => { if (userId) void useArrivals.getState().flush(userId); };
  useOnReconnect(flush);
  useEffect(() => {
    if (!enabled || !userId) return;
    void useArrivals.getState().flush(userId);
    const timer = setInterval(() => void useArrivals.getState().flush(userId), 60_000);
    return () => clearInterval(timer);
  }, [enabled, userId]);
  return null;
}
