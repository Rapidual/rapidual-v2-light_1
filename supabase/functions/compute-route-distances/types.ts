export type LonLat = { lat: number; lng: number };

export type StopInput = {
  id: string;
  driverId: string;
  serviceDate: string;
  seq: number;
  kind: string;
  lat: number | null;
  lng: number | null;
  retailerId: string | null;
  completedAt: string | null;
  updatedAt: string;
  /** Null when stops.coord_source is absent or unset. */
  coordSource: string | null;
};

export type ResolvedStop = StopInput & { lat: number; lng: number };

export type RouteKind = "combined" | "laundry" | "retail";

export type DirectionsResult =
  | { ok: true; legs: { distance: number; duration: number }[] }
  | { ok: false; code: string; message: string };

export type LegWrite = {
  routeKind: RouteKind;
  legIndex: number;
  fromStopId: string | null;
  toStopId: string | null;
  meters: number;
  seconds: number;
  isEmptyLeg: boolean;
};

export type DayWrite = {
  driverId: string;
  serviceDate: string;
  combinedM: number | null;
  laundryM: number | null;
  retailM: number | null;
  stopsWithCoords: number;
  stopsTotal: number;
  stopsExcluded: number;
  provider: string;
  computedAt: string;
  depotLat: number;
  depotLng: number;
  stopsHash: string;
  /** estimated: the map service didn't answer, so these are straight lines times ROAD_FACTOR. Never counted as measured. */
  status: "ok" | "partial" | "failed" | "estimated";
  error: string | null;
  legs: LegWrite[];
};

export type DepotRow = {
  lat: number | null;
  lng: number | null;
  /** A temporary stand-in for WashHQ. Nothing is measured from it. */
  isPlaceholder: boolean;
  updatedAt: string;
};

export type RetailerRow = { retailerId: string; lat: number; lng: number };

export type ExistingDistance = {
  driverId: string;
  serviceDate: string;
  computedAt: string;
  status: string;
};

export interface DistanceStore {
  readDepot(id: string): Promise<DepotRow | null>;
  readRetailers(): Promise<RetailerRow[]>;
  readCompletedStops(args: { serviceDates: string[]; driverId: string | null }): Promise<StopInput[]>;
  readExisting(args: { serviceDates: string[]; driverId: string | null }): Promise<ExistingDistance[]>;
  writeDay(day: DayWrite): Promise<void>;
}

export type ComputeBody = {
  serviceDate?: string;
  driverId?: string;
  force?: boolean;
};

export const DISTANCE_PROVIDER = "mapbox_directions_driving";
export const ESTIMATE_PROVIDER = "straight_line_x1.3";
