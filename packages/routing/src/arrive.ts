import { GEOFENCE_METERS, METERS_PER_MILE } from "./constants.ts";
import { milesBetween } from "./geo.ts";
import type { LatLng } from "./types.ts";

export type StopEventKind = "arrive" | "depart";
export type StopEventSource = "geofence" | "tap";

export interface StopEventInput {
  stopId: string;
  kind: StopEventKind;
  source: StopEventSource;
  clientEventId: string;
  observedAt: string;
  lat?: number | null;
  lng?: number | null;
  queued?: boolean;
}

export interface StopEventState {
  stopId: string;
  assignedDriverId: string | null;
  lat: number | null;
  lng: number | null;
  arrivedAt: string | null;
  departedAt: string | null;
  status: string | null;
}

export interface StopEventDecision {
  ok: boolean;
  write: boolean;
  idempotent: boolean;
  reason: string;
  arrivedAt: string | null;
  departedAt: string | null;
}

const FUTURE_SKEW_MS = 2 * 60 * 1000;

export function metersBetween(a: LatLng, b: LatLng): number {
  return milesBetween(a, b) * METERS_PER_MILE;
}

export function parseObservedAt(value: string | null | undefined, now = new Date()): { ok: true; iso: string } | { ok: false; reason: string } {
  if (value == null || value.trim() === "") return { ok: false, reason: "observed_at required" };
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return { ok: false, reason: "observed_at is not a time" };
  if (at.getTime() > now.getTime() + FUTURE_SKEW_MS) return { ok: false, reason: "observed_at is in the future" };
  return { ok: true, iso: at.toISOString() };
}

/**
 * One write path for geofence auto-arrive, manual tap, offline replay, and departure.
 * Never invents a time. A second event for the same stop does not overwrite the first time.
 */
export function decideStopEvent(
  input: StopEventInput,
  stop: StopEventState,
  options: { callerId: string; isAdmin: boolean; geofenceMeters?: number; now?: Date },
): StopEventDecision {
  const keep = { arrivedAt: stop.arrivedAt, departedAt: stop.departedAt };
  if (!options.isAdmin && stop.assignedDriverId !== options.callerId) {
    return { ok: false, write: false, idempotent: false, reason: "stop is not on this driver", ...keep };
  }
  if (!input.clientEventId.trim()) {
    return { ok: false, write: false, idempotent: false, reason: "client_event_id required", ...keep };
  }
  const observed = parseObservedAt(input.observedAt, options.now);
  if (!observed.ok) return { ok: false, write: false, idempotent: false, reason: observed.reason, ...keep };

  if (input.kind === "arrive" && stop.arrivedAt) {
    return { ok: true, write: false, idempotent: true, reason: "arrival already recorded", arrivedAt: stop.arrivedAt, departedAt: stop.departedAt };
  }
  if (input.kind === "depart" && stop.departedAt) {
    return { ok: true, write: false, idempotent: true, reason: "departure already recorded", arrivedAt: stop.arrivedAt, departedAt: stop.departedAt };
  }
  if (input.kind === "depart" && !stop.arrivedAt) {
    return { ok: false, write: false, idempotent: false, reason: "departure needs a recorded arrival", ...keep };
  }

  if (input.source === "geofence") {
    if (input.lat == null || input.lng == null || stop.lat == null || stop.lng == null) {
      return { ok: false, write: false, idempotent: false, reason: "geofence needs a location", ...keep };
    }
    const meters = metersBetween({ lat: input.lat, lng: input.lng }, { lat: stop.lat, lng: stop.lng });
    const limit = options.geofenceMeters ?? GEOFENCE_METERS;
    if (meters > limit) {
      return { ok: false, write: false, idempotent: false, reason: "outside geofence, tap to confirm", ...keep };
    }
  }

  if (input.kind === "arrive") {
    return { ok: true, write: true, idempotent: false, reason: "arrival recorded", arrivedAt: observed.iso, departedAt: stop.departedAt };
  }
  return { ok: true, write: true, idempotent: false, reason: "departure recorded", arrivedAt: stop.arrivedAt, departedAt: observed.iso };
}

export function learnerReady(hostedSamples: number, minSamples: number): boolean {
  return hostedSamples >= minSamples;
}
