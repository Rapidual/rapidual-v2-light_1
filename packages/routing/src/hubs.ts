import {
  PRIMARY_HUB_ID,
  WASHHQ_PLACEHOLDER,
  WASHHQ_PLACEHOLDER_ADDRESS,
} from "./constants.ts";
import { storeOrderKey } from "./constraints.ts";
import { dispatchDay, type DispatchDriver, type DispatchInput, type DispatchResult, type HeldStop } from "./dispatch.ts";
import { milesBetween } from "./geo.ts";
import { metersToMiles } from "./metrics.ts";
import type { LatLng, RoutingStop } from "./types.ts";

export interface WashHub {
  id: string;
  name: string;
  lat: number;
  lng: number;
  addressLine: string | null;
  placeholder: boolean;
}

export interface DepotHubRow {
  id?: unknown;
  name?: unknown;
  lat?: unknown;
  lng?: unknown;
  address_line?: unknown;
  is_placeholder?: unknown;
}

export interface HubCatalog {
  enabled: boolean;
  hubs: WashHub[];
  primary: WashHub;
}

export interface HubDispatchInput extends Omit<DispatchInput, "depot"> {
  hubs: WashHub[];
  multiHub?: boolean;
  intakeBagsByHub?: Record<string, number>;
}

export interface HubAssignment {
  hubId: string;
  stopIds: string[];
  driverIds: string[];
  intakeBags: number;
  intakeUsed: number;
}

export interface HubDispatchResult extends DispatchResult {
  hubId: string;
  hubs: HubAssignment[];
  multiHub: boolean;
}

/** Irvine 92614 placeholder. Routing may use it until the real WashHQ address is set. */
export const DEFAULT_WASH_HUB: WashHub = {
  id: PRIMARY_HUB_ID,
  name: "WashHQ",
  lat: WASHHQ_PLACEHOLDER.lat,
  lng: WASHHQ_PLACEHOLDER.lng,
  addressLine: WASHHQ_PLACEHOLDER_ADDRESS,
  placeholder: true,
};

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function asFinite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asId(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** Depot rows with coordinates become WashHQ hubs. A row with no pin is skipped. */
export function hubsFromDepotRows(rows: DepotHubRow[] | null | undefined): WashHub[] {
  const hubs: WashHub[] = [];
  for (const row of rows ?? []) {
    const id = asId(row.id);
    const lat = asFinite(row.lat);
    const lng = asFinite(row.lng);
    if (!id || lat == null || lng == null) continue;
    hubs.push({
      id,
      name: asId(row.name) ?? id,
      lat,
      lng,
      addressLine: typeof row.address_line === "string" ? row.address_line : null,
      placeholder: row.is_placeholder !== false,
    });
  }
  return hubs.sort((a, b) => byId(a.id, b.id));
}

export function multiHubEnabled(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return (value as { enabled?: unknown }).enabled === true;
}

/**
 * One primary hub unless the multi-hub switch is on.
 * Adding a second OC WashHQ is then a depots row. The Irvine placeholder stays the default.
 */
export function resolveHubCatalog(
  rows: DepotHubRow[] | null | undefined,
  settings?: unknown,
): HubCatalog {
  const parsed = hubsFromDepotRows(rows);
  const hubs = parsed.length > 0 ? parsed : [DEFAULT_WASH_HUB];
  const primary = hubs.find((hub) => hub.id === PRIMARY_HUB_ID) ?? hubs[0] ?? DEFAULT_WASH_HUB;
  const enabled = multiHubEnabled(settings) && hubs.length > 1;
  return {
    enabled,
    hubs: enabled ? hubs : [primary],
    primary,
  };
}

export function hubPoint(hub: WashHub): LatLng {
  return { lat: hub.lat, lng: hub.lng };
}

export function customerMetricsForHubs(hubs: WashHub[]): "coming_soon" | "ready" {
  return hubs.length > 0 && hubs.every((hub) => hub.placeholder === false) ? "ready" : "coming_soon";
}

function centroid(stops: { lat: number; lng: number }[]): LatLng | null {
  if (stops.length === 0) return null;
  return {
    lat: stops.reduce((sum, stop) => sum + stop.lat, 0) / stops.length,
    lng: stops.reduce((sum, stop) => sum + stop.lng, 0) / stops.length,
  };
}

/** Hub a driver-day starts from. One hub while the switch is off. */
export function hubForStops(catalog: HubCatalog, stops: { lat: number; lng: number }[]): WashHub {
  if (!catalog.enabled) return catalog.primary;
  const point = centroid(stops);
  return point ? nearestHub(point, catalog.hubs) : catalog.primary;
}

/** Nearest hub by straight-line miles. Ties break by hub id. */
export function nearestHub(point: LatLng, hubs: WashHub[]): WashHub {
  if (hubs.length === 0) return DEFAULT_WASH_HUB;
  return hubs.slice().sort((a, b) => {
    const miles = milesBetween(point, a) - milesBetween(point, b);
    if (miles !== 0) return miles;
    return byId(a.id, b.id);
  })[0]!;
}

function jobKey(stop: RoutingStop): string {
  const store = storeOrderKey(stop);
  if (store) return store;
  if (stop.orderId) return `laundry:${stop.orderId}`;
  return `stop:${stop.id}`;
}

function jobPoint(stops: RoutingStop[]): LatLng {
  const store = stops.find((stop) => stop.kind === "retail_store_pickup");
  if (store) return { lat: store.lat, lng: store.lng };
  const lat = stops.reduce((sum, stop) => sum + stop.lat, 0) / stops.length;
  const lng = stops.reduce((sum, stop) => sum + stop.lng, 0) / stops.length;
  return { lat, lng };
}

/** Whole laundry orders and store orders stay on one hub. */
export function assignStopsToHubs(stops: RoutingStop[], hubs: WashHub[]): Map<string, RoutingStop[]> {
  const catalog = hubs.length > 0 ? hubs : [DEFAULT_WASH_HUB];
  const jobs = new Map<string, RoutingStop[]>();
  for (const stop of stops) {
    const key = jobKey(stop);
    const list = jobs.get(key) ?? [];
    list.push(stop);
    jobs.set(key, list);
  }
  const byHub = new Map<string, RoutingStop[]>();
  for (const hub of catalog) byHub.set(hub.id, []);
  for (const [, job] of [...jobs.entries()].sort((a, b) => byId(a[0], b[0]))) {
    const hub = nearestHub(jobPoint(job), catalog);
    byHub.get(hub.id)!.push(...job);
  }
  return byHub;
}

function driverHub(driver: DispatchDriver, hubs: WashHub[], primary: WashHub): WashHub {
  if (driver.hubId) {
    const named = hubs.find((hub) => hub.id === driver.hubId);
    if (named) return named;
  }
  if (driver.origin) return nearestHub(driver.origin, hubs);
  return primary;
}

function assignDriversToHubs(
  drivers: DispatchDriver[],
  hubs: WashHub[],
  stopsByHub: Map<string, RoutingStop[]>,
  primary: WashHub,
): Map<string, DispatchDriver[]> {
  const byHub = new Map<string, DispatchDriver[]>();
  for (const hub of hubs) byHub.set(hub.id, []);
  const remaining: DispatchDriver[] = [];
  for (const driver of drivers.slice().sort((a, b) => byId(a.driverId, b.driverId))) {
    if (driver.hubId || driver.origin) {
      const hub = driverHub(driver, hubs, primary);
      byHub.get(hub.id)!.push(driver);
    } else {
      remaining.push(driver);
    }
  }
  const needy = hubs
    .filter((hub) => (stopsByHub.get(hub.id)?.length ?? 0) > 0)
    .sort((a, b) => byId(a.id, b.id));
  const targets = needy.length > 0 ? needy : hubs;
  remaining.forEach((driver, index) => {
    const hub = targets[index % targets.length]!;
    byHub.get(hub.id)!.push(driver);
  });
  for (const hub of hubs) {
    if ((stopsByHub.get(hub.id)?.length ?? 0) === 0) continue;
    if ((byHub.get(hub.id)?.length ?? 0) > 0) continue;
    const donor = hubs
      .slice()
      .sort((a, b) => (byHub.get(b.id)?.length ?? 0) - (byHub.get(a.id)?.length ?? 0) || byId(a.id, b.id))
      .find((other) => (byHub.get(other.id)?.length ?? 0) > 1 || (stopsByHub.get(other.id)?.length ?? 0) === 0);
    if (!donor) continue;
    const moved = byHub.get(donor.id)!.pop();
    if (moved) byHub.get(hub.id)!.push(moved);
  }
  return byHub;
}

function mergeHeld(rows: HeldStop[]): HeldStop[] {
  return rows.slice().sort((a, b) => byId(a.stopId, b.stopId));
}

/**
 * Dispatch one day. With one hub this is the current single-depot path.
 * With the multi-hub switch on, each stop and driver belongs to a hub and
 * routes start and end at that hub.
 */
export function dispatchWithHubs(input: HubDispatchInput): HubDispatchResult {
  const hubs = input.hubs.length > 0 ? input.hubs : [DEFAULT_WASH_HUB];
  const primary = hubs.find((hub) => hub.id === PRIMARY_HUB_ID) ?? hubs[0]!;
  const multiHub = input.multiHub === true && hubs.length > 1;
  if (!multiHub) {
    const result = dispatchDay({
      serviceDate: input.serviceDate,
      depot: hubPoint(primary),
      stops: input.stops,
      drivers: input.drivers,
      intakeBags: input.intakeBagsByHub?.[primary.id] ?? input.intakeBags,
      returnReadyByOrder: input.returnReadyByOrder,
    });
    return {
      ...result,
      hubId: primary.id,
      hubs: [{
        hubId: primary.id,
        stopIds: input.stops.map((stop) => stop.id).sort(byId),
        driverIds: input.drivers.map((driver) => driver.driverId).sort(byId),
        intakeBags: result.intakeBags,
        intakeUsed: result.intakeUsed,
      }],
      multiHub: false,
    };
  }

  const stopsByHub = assignStopsToHubs(input.stops, hubs);
  const driversByHub = assignDriversToHubs(input.drivers, hubs, stopsByHub, primary);
  const assignments = [];
  const held: HeldStop[] = [];
  const hubRows: HubAssignment[] = [];
  let intakeUsed = 0;
  let intakeBags = 0;
  for (const hub of hubs.slice().sort((a, b) => byId(a.id, b.id))) {
    const hubStops = stopsByHub.get(hub.id) ?? [];
    const hubDrivers = driversByHub.get(hub.id) ?? [];
    const hubIntake = input.intakeBagsByHub?.[hub.id] ?? input.intakeBags;
    if (hubStops.length === 0) {
      hubRows.push({
        hubId: hub.id,
        stopIds: [],
        driverIds: hubDrivers.map((driver) => driver.driverId).sort(byId),
        intakeBags: hubIntake ?? 0,
        intakeUsed: 0,
      });
      continue;
    }
    const result = dispatchDay({
      serviceDate: input.serviceDate,
      depot: hubPoint(hub),
      stops: hubStops,
      drivers: hubDrivers,
      intakeBags: hubIntake,
      returnReadyByOrder: input.returnReadyByOrder,
    });
    assignments.push(...result.assignments);
    held.push(...result.held);
    intakeUsed += result.intakeUsed;
    intakeBags += result.intakeBags;
    hubRows.push({
      hubId: hub.id,
      stopIds: hubStops.map((stop) => stop.id).sort(byId),
      driverIds: hubDrivers.map((driver) => driver.driverId).sort(byId),
      intakeBags: result.intakeBags,
      intakeUsed: result.intakeUsed,
    });
  }
  assignments.sort((a, b) => byId(a.driverId, b.driverId));
  const stopCounts = assignments.map((row) => row.stops);
  const minutes = assignments.map((row) => row.minutes);
  const stopSpread = stopCounts.length ? Math.max(...stopCounts) - Math.min(...stopCounts) : 0;
  const minuteSpread = minutes.length ? Number((Math.max(...minutes) - Math.min(...minutes)).toFixed(1)) : 0;
  const feasible = held.length === 0 && assignments.length > 0 && assignments.every((row) => row.plan.feasible && row.keptCurrent);
  return {
    serviceDate: input.serviceDate,
    assignments,
    held: mergeHeld(held),
    intakeBags,
    intakeUsed,
    stopSpread,
    minuteSpread,
    feasible,
    hubId: primary.id,
    hubs: hubRows,
    multiHub: true,
  };
}

export function hubDispatchMiles(result: HubDispatchResult): number {
  const miles = result.assignments.reduce((sum, row) => sum + metersToMiles(row.plan.distanceMeters), 0);
  return Number(miles.toFixed(2));
}
