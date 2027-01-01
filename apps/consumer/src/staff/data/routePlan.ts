import { withTimeout } from "@rapidual/utils";
import { supabase } from "@/lib/supabase";
import { ocClockMinutes, ocToday } from "@/staff/lib/ocDate";
import { readAnswer, readSaved, type DrivePlan, type SavedAnswer } from "@/staff/route/plan";

export type Trigger = "added" | "skipped" | "late" | "completed";
type Point = { lat: number; lng: number };

/** Longer than this and the driver is already moving. The order they have still works. */
const REPLAN_TIMEOUT_MS = 12_000;

/** The plan on the server, or null when it couldn't be read. Off when the switch is off. */
export async function loadPlan(): Promise<SavedAnswer | null> {
  const date = ocToday();
  try {
    const { data, error, status } = await supabase.rpc("my_route_plan", { p_date: date });
    // An older server doesn't have it. That's the same as off.
    if (error) return status === 404 || error.code === "PGRST202" ? { enabled: false, offers: false, plan: null } : null;
    return readSaved(data, date);
  } catch {
    return null;
  }
}

/** Asks the engine to work out what's left again. Null when it can't, and then nothing changes. */
export async function replan(driverId: string, trigger: Trigger, currentStopId: string | null, origin: Point | null): Promise<DrivePlan | null> {
  const date = ocToday();
  try {
    const { data, error } = await withTimeout(supabase.functions.invoke("reoptimize-driver-route", {
      body: { driver_id: driverId, service_date: date, trigger, now_min: ocClockMinutes(), current_stop_id: currentStopId, origin },
    }), REPLAN_TIMEOUT_MS);
    return error ? null : readAnswer(data, date);
  } catch {
    return null;
  }
}

export interface Arrival {
  stopId: string;
  source: "geofence" | "tap";
  /** Makes a second send safe. */
  eventId: string;
  observedAt: string;
  lat: number | null;
  lng: number | null;
}

/**
 * Records when the driver got there. The engine learns how long stops take from it.
 * True once the server has answered, whatever it said: this must never be the driver's problem.
 */
export async function sendArrivals(driverId: string, arrivals: readonly Arrival[], queued: boolean): Promise<boolean> {
  try {
    const { error } = await withTimeout(supabase.functions.invoke("record-stop-event", {
      body: {
        driver_id: driverId,
        events: arrivals.map((a) => ({
          stop_id: a.stopId, kind: "arrive", source: a.source, client_event_id: a.eventId, observed_at: a.observedAt, lat: a.lat, lng: a.lng, queued,
        })),
      },
    }), REPLAN_TIMEOUT_MS);
    return !error || error.name === "FunctionsHttpError";
  } catch {
    return false;
  }
}
