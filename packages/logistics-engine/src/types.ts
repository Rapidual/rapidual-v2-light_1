import type { StopKind } from "@rapidual/shared";
import type { ServiceAreaBBox } from "./serviceArea";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface SequenceStop {
  id: string;
  kind: StopKind;
  /** Null when this stop has no pin. It is not used as a route point. */
  lat: number | null;
  lng: number | null;
  /** Bag-equivalent units handled here (bags for laundry, parcels for retail). */
  units: number;
  /**
   * Retail order this stop belongs to. Every store pickup for the order
   * (one per retailer) must be sequenced before that order's drop-off.
   */
  retailOrderId?: string;
  /** Retailer counter for a store pickup. */
  retailerId?: string;
  /** Where lat/lng came from. `legacy_default` is the old mock depot pin and is not routable. */
  coordSource?: string | null;
  /** Booked window, clock time such as "8:00 AM". Absent means unconstrained. */
  windowStart?: string | null;
  windowEnd?: string | null;
  /** done/completed/active/enroute/in_progress stay a fixed prefix. */
  status?: string | null;
}

/** Caller-supplied van limits. Omit a dimension to skip that check. No numeric default. */
export interface CapacityConfig {
  bags?: number;
  parcels?: number;
  /** Combined bag-equivalent units. `vehicleCapacity` maps here when this is omitted. */
  units?: number;
}

/** Start and end of the tour. They may be the same point. */
export interface DepotEnds {
  start: LatLng;
  end: LatLng;
}

export interface OptimizeInput {
  /**
   * Where the van starts and where it finishes.
   * A single point is used for both. Pass null when no depot is configured:
   * the tour stays an open path and no depot coordinate is invented.
   */
  depot?: LatLng | DepotEnds | null;
  stops: SequenceStop[];
  /** Compartment limits. Omit to skip those checks. */
  capacity?: CapacityConfig;
  /**
   * Combined unit cap. Prefer `capacity.units`.
   * There is no engine default: omit both to skip the combined check.
   */
  vehicleCapacity?: number;
  avgSpeedMph?: number;
  serviceMinutesPerStop?: number;
  /** Driver GPS. The free stops start here; otherwise the last locked stop, then the depot. */
  origin?: LatLng | null;
  /** Minutes from midnight the van is free to leave. Omitted: earliest booked window, else 0. */
  departAtMinutes?: number;
  /**
   * Inclusive service-area envelope. A routable stop outside it is left out
   * of the sequence. A depot or GPS start outside it is not used.
   * Omitted: Orange County, California.
   */
  serviceArea?: ServiceAreaBBox;
}

export interface LegLoad {
  afterStopId: string;
  /** Bags plus parcels after this stop. Negative when the van is short. */
  load: number;
  bags: number;
  parcels: number;
}

export type RouteViolationCode =
  | "duplicate_stop"
  | "missing_stop"
  | "extra_stop"
  | "precedence"
  | "negative_load"
  | "over_capacity"
  | "depot"
  | "window"
  | "outside_service_area";

export type LoadDimension = "bags" | "parcels" | "units";

export interface RouteViolation {
  code: RouteViolationCode;
  message: string;
  stopId?: string;
  /** Set on outside_service_area. The point that fell outside the envelope. */
  lat?: number;
  lng?: number;
  retailOrderId?: string;
  /** Signed load at this point. Negative values are kept, not clamped to zero. */
  load?: number;
  capacity?: number;
  dimension?: LoadDimension;
  /** Minutes after window end. Present on window violations. */
  latenessMinutes?: number;
}

export interface OptimizedRoute {
  sequence: SequenceStop[];
  /** Closed-tour ends, or null when the caller did not supply a usable depot. */
  depot: DepotEnds | null;
  distanceMiles: number;
  durationMinutes: number;
  initialLoad: number;
  peakLoad: number;
  /** Combined unit cap, or null when the caller did not set one. */
  capacity: number | null;
  capacityBags: number | null;
  capacityParcels: number | null;
  /** Peak combined load ÷ combined capacity, or null when that cap was omitted. */
  fill: number | null;
  /** Average load while moving ÷ peak load. */
  utilization: number;
  /** Fraction of legs the van travels with a positive load. */
  loadedLegRatio: number;
  /** False when any route invariant fails, including a negative or over-capacity load. */
  feasible: boolean;
  violations: RouteViolation[];
  laundryLegs: number;
  parcelLegs: number;
  loadProfile: LegLoad[];
}

export interface ValidateRouteOptions {
  /** Required. A point is both the start and the end. */
  depot?: LatLng | DepotEnds;
  capacity?: CapacityConfig;
}

export interface RouteCheck {
  ok: boolean;
  violations: RouteViolation[];
}
