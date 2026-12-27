export type RoutingStopKind =
  | "laundry_pickup"
  | "laundry_return"
  | "retail_store_pickup"
  | "retail_dropoff";

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RoutingStop {
  id: string;
  kind: RoutingStopKind;
  lat: number;
  lng: number;
  units: number;
  orderId?: string;
  retailOrderId?: string;
  /** Marketplace store order (stops.shop_order_id). Same precedence as retailOrderId. */
  shopOrderId?: string;
  retailerId?: string;
  /** Marketplace store (`stops.store_id`). Used to load store hours for co-routing. */
  storeId?: string;
  windowStartMin?: number | null;
  windowEndMin?: number | null;
  serviceMinutes?: number;
  status?: string | null;
  seq?: number;
  zip?: string;
  /** Pickup day for a laundry return. Used to enforce wash turnaround. */
  pickupDate?: string;
  /** When the stop was completed. Null until completion records it. */
  completedAt?: string | null;
  /** Store open, minutes from midnight Pacific. Set only when co-routing loaded hours. */
  storeOpenMin?: number | null;
  /** Store close, minutes from midnight Pacific. */
  storeCloseMin?: number | null;
  /** Earliest store pickup after pack-ready lead time. */
  packReadyMin?: number | null;
  /** When the store confirmed the order. Used to compute pack-ready. */
  confirmedAt?: string | null;
  /** True when the store is closed on the service date. */
  storeClosed?: boolean;
  /** Physical volume for this stop's units, liters. Used only when the vehicle has a volume cap. */
  volumeLiters?: number;
  /** Physical weight for this stop's units, kilograms. Used only when the vehicle has a weight cap. */
  weightKg?: number;
  /** True when the parcel should stay in the car no longer than the fragile ceiling. */
  fragile?: boolean;
  /** True when the parcel should stay in the car no longer than the perishable ceiling. */
  perishable?: boolean;
  /** Explicit max minutes in the car after pickup. Wins over fragile/perishable defaults. */
  maxInCarMin?: number;
  /** Per-store prep minutes after confirm. Used when store-prep routing is on. */
  prepMinutes?: number;
  /** Multi-store cart key. Defaults to shopOrderId or retailOrderId. */
  cartId?: string;
}

export interface Vehicle {
  bags: number;
  parcels: number;
  shiftStartMin: number;
  shiftEndMin: number;
  /** Trunk volume cap, liters. Omitted means the volume check is skipped. */
  volumeLiters?: number;
  /** Trunk payload cap, kilograms. Omitted means the weight check is skipped. */
  weightKg?: number;
  /** Driver home. Used only when head-home matching is on. */
  home?: LatLng;
}

export interface OptimizeInput {
  depot: LatLng;
  stops: RoutingStop[];
  vehicle: Vehicle;
  origin?: LatLng | null;
  serviceDate: string;
  mode?: "scheduled" | "on_demand";
  matrix?: TravelMatrix;
  /** Learned service times and drive factors. Omitted means the default 4-minute clock. */
  etaModel?: import("./eta.ts").EtaModel | null;
}

export interface TravelMatrix {
  ids: string[];
  durationSec: number[][];
  distanceM: number[][];
  source: "mapbox" | "fallback";
}

export interface PlannedStop {
  id: string;
  kind: RoutingStopKind | "depot_unload";
  seq: number;
  lat: number;
  lng: number;
  etaMin: number;
  waitMin: number;
  lateMin: number;
  legMeters: number;
  legSeconds: number;
  loadBags: number;
  loadParcels: number;
  /** Laundry return due-back date. Null on every other stop, and when no pickup date is known. */
  dueBackDate?: string | null;
  /** 1 is the earliest due-back among returns on this plan. Null when the stop is not a laundry return. */
  dueBackRank?: number | null;
}

export interface LateWindow {
  id: string;
  lateMin: number;
  windowEndMin: number;
  /** True when the stop misses its window even if it is served as early as the shift allows. */
  infeasible: boolean;
}

export interface RoutePlan {
  serviceDate: string;
  sequence: PlannedStop[];
  distanceMeters: number;
  durationSeconds: number;
  driveSeconds: number;
  serviceSeconds: number;
  waitSeconds: number;
  lateStops: number;
  onTimeStops: number;
  feasible: boolean;
  violations: string[];
  /** Late stops the admin board can show. Empty when every window is met. */
  lateWindows: LateWindow[];
  matrixSource: "mapbox" | "fallback";
  peakBags: number;
  peakParcels: number;
  /** Laundry returns on this plan, earliest due-back first. Empty when the day has no returns. */
  dueBackOrder: DueBackItem[];
}

export interface DueBackItem {
  id: string;
  orderId: string | null;
  dueBackDate: string | null;
  rank: number;
  /** Position of this return on the driven sequence. */
  seq: number;
  overdue: boolean;
}

export interface LiveRoute {
  driverId: string;
  plan: RoutePlan;
  stops: RoutingStop[];
  vehicle: Vehicle;
  origin?: LatLng | null;
  depot: LatLng;
  serviceDate: string;
}

export interface InsertionCandidate {
  kind: "laundry_on_demand" | "store_order";
  stops: RoutingStop[];
}

export interface RankedOffer {
  driverId: string;
  addedMinutes: number;
  addedMeters: number;
  onTimeRisk: number;
  /** 1 when the insertion adds no meters. Lower means a longer detour. */
  routeEfficiency: number;
  /** Lower is better. Combines added minutes, on-time risk, and route efficiency. */
  rankScore: number;
  feasible: boolean;
  reason: string;
  sequenceIds: string[];
}

export type ReplaySource = "fixture" | "hosted" | "supplied";

export interface ReplayReport {
  serviceDate: string;
  optimized: DayScore;
  naive: DayScore;
  /** Naive miles minus optimized miles. Negative when the optimized route is longer. */
  milesSaved: number;
  source: ReplaySource;
  /** True only for the OC pilot fixture. Hosted and supplied days are false. */
  fixture: boolean;
}

export interface DailyReplayDriver {
  driverId: string | null;
  report: ReplayReport;
}

export interface DailyReplayReport {
  serviceDate: string;
  source: "daily";
  persisted: false;
  hostedStops: number;
  /** OC pilot day. Every number in this object is a fixture result. */
  fixtureReport: ReplayReport;
  /** Hosted day when stops exist. Null when that service date has no stops. */
  hosted: ReplayReport | null;
  drivers: DailyReplayDriver[];
  gap: string | null;
}

export interface DayScore {
  distanceMeters: number;
  miles: number;
  stops: number;
  hours: number;
  stopsPerHour: number;
  /** Null when no stop in the score had a window. */
  onTimePct: number | null;
  onTimeStops: number;
  lateStops: number;
  /** Customer stops with no stored window. Left out of onTimePct. */
  untimedStops: number;
}
