/** Irvine placeholder until the real WashHQ address is set. Routing may use it. */
export const WASHHQ_PLACEHOLDER = { lat: 33.6846, lng: -117.8510 } as const;
export const WASHHQ_PLACEHOLDER_ADDRESS = "Irvine, CA 92614";

export const ROAD_FACTOR = 1.3;
export const FALLBACK_SPEED_MPH = 18;
export const METERS_PER_MILE = 1609.344;
export const DEFAULT_SERVICE_MINUTES = 4;
export const DEFAULT_BAGS = 40;
export const DEFAULT_PARCELS = 16;
export const DEFAULT_SHIFT_START_MIN = 8 * 60;
export const SCHEDULED_SHIFT_END_MIN = 18 * 60;
export const ON_DEMAND_SHIFT_END_MIN = 20 * 60;
export const INSERTION_MAX_ADDED_MINUTES = 10;
/** Default WashHQ intake until Thomas sets the real daily bag limit. Two vans of 40. */
export const DEFAULT_INTAKE_BAGS = 80;
/** Straight-line geofence for auto-arrive. Manual tap is the fallback outside this radius. */
export const GEOFENCE_METERS = 75;
/** Hosted completed stops with arrival times required before the learner leaves the default clock. */
export const MIN_ETA_SAMPLES = 8;
export const CO2_G_PER_VEHICLE_MILE = 400;
/** Documented Mapbox Matrix free tier. Routing stops calling Mapbox at this monthly element count. */
export const MAPBOX_MATRIX_MONTHLY_ELEMENT_CAP = 100_000;
/** Mapbox Matrix calls allowed in one edge request. Later calls use the fallback matrix. */
export const MAPBOX_MATRIX_CALLS_PER_REQUEST = 25;
/** Repeated Matrix results stay reusable for this many hours. */
export const MAPBOX_MATRIX_CACHE_HOURS = 6;

export const CLOSED_DATES = new Set(["2026-12-25", "2027-01-01"]);
export const EXTRA_PICKUP_DATES = new Set(["2026-12-31"]);

/** Same-day store packing lead after the store confirms. Matches shop confirm_minutes. */
export const CO_ROUTE_PACK_LEAD_MINUTES = 30;
/** Evening cutoff for same-day store pickup. Shop ordering ends at 5 PM. */
export const CO_ROUTE_EVENING_CUTOFF_MIN = 17 * 60;
/**
 * Driver-pay formula used only by the co-route benchmark.
 * From docs/on-demand-epic.md: $2.50 + $0.35/min + $0.40/mile, $8 minimum.
 * Not a customer price.
 */
export const DRIVER_TRIP_BASE_CENTS = 250;
export const DRIVER_CENTS_PER_MINUTE = 35;
export const DRIVER_CENTS_PER_MILE = 40;
export const DRIVER_TRIP_MIN_CENTS = 800;
/** Live disruption recovery stays off until this switch is turned on. */
export const ROUTING_RECOVERY_DEFAULT_ENABLED = false;
/** A driver running more than this many minutes behind triggers recovery. */
export const DRIVER_LATE_RECOVERY_MIN = 15;
/** 10x Orange County stress day: at least this many stops. */
export const OC_PILOT_10X_MIN_STOPS = 500;
/** 10x Orange County stress day: at least this many drivers. */
export const OC_PILOT_10X_MIN_DRIVERS = 20;
/** On-time floor the 10x OC stress suite must clear. */
export const OC_PILOT_10X_ON_TIME_PCT = 95;
/** Wall-clock budget for planning or recovering the 10x OC day, in milliseconds. */
export const OC_PILOT_10X_SOLVER_BUDGET_MS = 45_000;
