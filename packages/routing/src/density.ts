/**
 * Orange County ZIP density and dynamic window nudges.
 * Green windows are places a real driver is already routed nearby.
 * Discounts stay inside Prop 22 contribution margin. No driver offer is created.
 */
import { isClosedDate, isDrivingDay } from "./calendar.ts";
import {
  DENSITY_DEFAULT_WINDOW_MIN,
  DENSITY_DISCOUNT_MARGIN_SHARE,
  DENSITY_GREEN_MAX_ADDED_MILES,
  DENSITY_GREEN_MAX_PRESSURE,
  DENSITY_HORIZON_END_MIN,
  DENSITY_HORIZON_START_MIN,
  DENSITY_MAX_DISCOUNT_CENTS,
  DENSITY_MIN_MARGIN_CENTS,
  DENSITY_NEARBY_MILES,
  DENSITY_SURGE_PRESSURE,
  DENSITY_WINDOW_MAX,
  DENSITY_WINDOW_MIN,
  ROUTING_DENSITY_DEFAULT_ENABLED,
  ROUTING_DENSITY_ENV,
  ROUTING_DENSITY_SETTING,
} from "./constants.ts";
import {
  prop22FloorCents,
  prop22RatesFor,
  stripeCardFeeCents,
  type Prop22Rates,
} from "./economics.ts";
import {
  densityBaselineStops,
  ocDensityDay,
  type DensityIncoming,
  type OcDensityDay,
} from "./fixtures/ocDensityDay.ts";
import { PILOT_DEPOT, PILOT_VEHICLE, ZIP_POINTS } from "./fixtures/ocPilot.ts";
import { fallbackLeg, milesBetween } from "./geo.ts";
import { metersToMiles } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import type { LatLng, LiveRoute, RoutePlan, RoutingStop, Vehicle } from "./types.ts";

export type DensityColor = "green" | "amber" | "red";
export type DensityNudgeKind = "keep" | "discount" | "nudge" | "surge_guard";
export type DensityDemandKind = "laundry" | "retail";

export interface DensityWindow {
  startMin: number;
  endMin: number;
}

export interface DensityDriver {
  driverId: string;
  lat: number;
  lng: number;
  zip?: string;
  remainingStops?: RoutingStop[];
  plan?: RoutePlan | null;
  online?: boolean;
}

export interface DensityDemand {
  id: string;
  zip: string;
  kind: DensityDemandKind;
  windowStartMin?: number | null;
  windowEndMin?: number | null;
  lat?: number;
  lng?: number;
}

export interface ZipWindowPressure {
  zip: string;
  startMin: number;
  endMin: number;
  supplyDrivers: number;
  nearbyDriverIds: string[];
  openLaundry: number;
  openRetail: number;
  demand: number;
  /** demand / max(supply, 0.25). Higher means tighter supply. */
  pressure: number;
  color: DensityColor;
}

export interface ZipDensitySnapshot {
  serviceDate: string;
  windowMinutes: number;
  nowMin: number;
  zips: string[];
  cells: ZipWindowPressure[];
}

export interface DensityNudge {
  kind: DensityNudgeKind;
  discountCents: number;
  reason: string;
}

export interface DensityWindowQuote {
  startMin: number;
  endMin: number;
  color: DensityColor;
  nearbyDriverIds: string[];
  incrementalMiles: number;
  incrementalMinutes: number;
  incrementalMeters: number;
  prop22FloorCents: number;
  cardFeeCents: number;
  marginBeforeWashCents: number | null;
  pressure: number;
  supplyDrivers: number;
  openLaundry: number;
  openRetail: number;
  nudge: DensityNudge;
  recommended: boolean;
}

export interface DensityQuoteInput {
  enabled?: boolean;
  setting?: unknown;
  envValue?: string | null;
  serviceDate: string;
  nowMin: number;
  zip: string;
  lat?: number;
  lng?: number;
  kind?: DensityDemandKind;
  bags?: number;
  revenueCents?: number | null;
  requestedStartMin?: number | null;
  requestedEndMin?: number | null;
  windowMinutes?: number;
  drivers?: DensityDriver[];
  routes?: LiveRoute[];
  demand?: DensityDemand[];
  depot?: LatLng;
  vehicle?: Vehicle;
  rates?: Prop22Rates;
}

export interface DensityQuote {
  enabled: boolean;
  reason: string;
  serviceDate: string;
  zip: string;
  windowMinutes: number;
  snapshot: ZipDensitySnapshot | null;
  windows: DensityWindowQuote[];
  recommendation: {
    startMin: number;
    endMin: number;
    color: DensityColor;
    nearbyDriverIds: string[];
    discountCents: number;
    nudge: DensityNudgeKind;
    reason: string;
  } | null;
  offersCreated: false;
  persisted: false;
}

export interface DensityDayScore {
  miles: number;
  orders: number;
  stops: number;
  milesPerOrder: number;
  milesPerStop: number;
  engagedSeconds: number;
  prop22FloorCents: number;
  revenueCents: number;
  discountCents: number;
  cardFeeCents: number;
  marginBeforeWashCents: number;
  marginPerStopCents: number;
  feasible: boolean;
}

export interface DensityBenchmark {
  serviceDate: string;
  fixture: true;
  windowMinutes: number;
  baseline: DensityDayScore;
  nudged: DensityDayScore;
  milesPerOrderSaved: number;
  marginPerStopGainCents: number;
  nudgesApplied: number;
  discountsCents: number;
  offersCreated: false;
}

function clampWindowMinutes(value: number | undefined): number {
  const raw = value == null || !Number.isFinite(value) ? DENSITY_DEFAULT_WINDOW_MIN : Math.round(value);
  return Math.min(DENSITY_WINDOW_MAX, Math.max(DENSITY_WINDOW_MIN, raw));
}

function zipPoint(zip: string): LatLng | null {
  const found = ZIP_POINTS[zip];
  return found ? { lat: found.lat, lng: found.lng } : null;
}

function demandKind(stop: RoutingStop): DensityDemandKind {
  return stop.kind === "laundry_pickup" || stop.kind === "laundry_return" ? "laundry" : "retail";
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function windowContains(startMin: number, endMin: number, minute: number): boolean {
  return startMin <= minute && minute < endMin;
}

/** True only when ROUTING_DENSITY is `1` or `true`. Unset means off. */
export function routingDensityEnvOn(value: string | null | undefined): boolean {
  const trimmed = (value ?? "").trim().toLowerCase();
  return trimmed === "1" || trimmed === "true";
}

/** True only when app_settings.routing_density.enabled is true. Missing means off. */
export function routingDensitySettingOn(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  return (value as { enabled?: unknown }).enabled === true;
}

/**
 * Live quotes run when the settings row is on or the env switch is on.
 * Both default off. Missing setting and unset env stay off.
 */
export function routingDensityEnabled(setting: unknown, envValue?: string | null): boolean {
  if (ROUTING_DENSITY_DEFAULT_ENABLED) return true;
  return routingDensitySettingOn(setting) || routingDensityEnvOn(envValue);
}

export function densitySwitchNames(): { setting: string; env: string; defaultEnabled: false } {
  return {
    setting: ROUTING_DENSITY_SETTING,
    env: ROUTING_DENSITY_ENV,
    defaultEnabled: false,
  };
}

/** Slice [startMin, endMin) into 15–30 minute windows. */
export function sliceDensityWindows(
  startMin = DENSITY_HORIZON_START_MIN,
  endMin = DENSITY_HORIZON_END_MIN,
  windowMinutes?: number,
): DensityWindow[] {
  const size = clampWindowMinutes(windowMinutes);
  const windows: DensityWindow[] = [];
  for (let start = startMin; start < endMin; start += size) {
    windows.push({ startMin: start, endMin: Math.min(endMin, start + size) });
  }
  return windows;
}

function stopNearZip(stop: Pick<RoutingStop, "zip" | "lat" | "lng">, zip: string, nearbyMiles: number): boolean {
  if (stop.zip === zip) return true;
  const point = zipPoint(zip);
  if (!point) return false;
  return milesBetween(point, stop) <= nearbyMiles;
}

function driverNearbyInWindow(
  driver: DensityDriver,
  zip: string,
  window: DensityWindow,
  nowMin: number,
  nearbyMiles: number,
): boolean {
  if (driver.online === false) return false;
  const point = zipPoint(zip);
  if (point && milesBetween(point, driver) <= nearbyMiles && overlaps(window.startMin, window.endMin, nowMin, nowMin + (window.endMin - window.startMin))) {
    return true;
  }
  const plan = driver.plan;
  if (plan) {
    const byId = new Map((driver.remainingStops ?? []).map((stop) => [stop.id, stop]));
    for (const planned of plan.sequence) {
      if (planned.kind === "depot_unload") continue;
      if (!windowContains(window.startMin, window.endMin, planned.etaMin) && !overlaps(window.startMin, window.endMin, planned.etaMin, planned.etaMin + 8)) {
        continue;
      }
      const stop = byId.get(planned.id);
      if (stop && stopNearZip(stop, zip, nearbyMiles)) return true;
      if (point && milesBetween(point, planned) <= nearbyMiles) return true;
    }
  }
  for (const stop of driver.remainingStops ?? []) {
    if (!stopNearZip(stop, zip, nearbyMiles)) continue;
    const start = stop.windowStartMin ?? window.startMin;
    const end = stop.windowEndMin ?? window.endMin;
    if (overlaps(start, end, window.startMin, window.endMin)) return true;
  }
  return false;
}

function demandInWindow(row: DensityDemand, window: DensityWindow, nowMin: number): boolean {
  if (row.windowStartMin == null && row.windowEndMin == null) {
    return overlaps(nowMin, nowMin + (window.endMin - window.startMin), window.startMin, window.endMin);
  }
  const start = row.windowStartMin ?? nowMin;
  const end = row.windowEndMin ?? start + (window.endMin - window.startMin);
  return overlaps(start, end, window.startMin, window.endMin);
}

function colorFor(supply: number, pressure: number, nearby: number): DensityColor {
  if (nearby > 0 && supply > 0 && pressure <= DENSITY_GREEN_MAX_PRESSURE) return "green";
  if (supply === 0 || pressure > DENSITY_SURGE_PRESSURE) return "red";
  return "amber";
}

export function zipDensitySnapshot(input: {
  serviceDate: string;
  nowMin: number;
  windowMinutes?: number;
  zips?: string[];
  drivers: DensityDriver[];
  demand: DensityDemand[];
  nearbyMiles?: number;
}): ZipDensitySnapshot {
  const windowMinutes = clampWindowMinutes(input.windowMinutes);
  const zips = (input.zips ?? Object.keys(ZIP_POINTS)).slice().sort();
  const nearbyMiles = input.nearbyMiles ?? DENSITY_NEARBY_MILES;
  const windows = sliceDensityWindows(DENSITY_HORIZON_START_MIN, DENSITY_HORIZON_END_MIN, windowMinutes);
  const cells: ZipWindowPressure[] = [];
  for (const zip of zips) {
    for (const window of windows) {
      const nearbyDriverIds = input.drivers
        .filter((driver) => driverNearbyInWindow(driver, zip, window, input.nowMin, nearbyMiles))
        .map((driver) => driver.driverId)
        .sort();
      const open = input.demand.filter((row) => row.zip === zip && demandInWindow(row, window, input.nowMin));
      const openLaundry = open.filter((row) => row.kind === "laundry").length;
      const openRetail = open.filter((row) => row.kind === "retail").length;
      const demand = openLaundry + openRetail;
      const supplyDrivers = nearbyDriverIds.length;
      const pressure = Number((demand / Math.max(supplyDrivers, 0.25)).toFixed(3));
      cells.push({
        zip,
        startMin: window.startMin,
        endMin: window.endMin,
        supplyDrivers,
        nearbyDriverIds,
        openLaundry,
        openRetail,
        demand,
        pressure,
        color: colorFor(supplyDrivers, pressure, nearbyDriverIds.length),
      });
    }
  }
  return {
    serviceDate: input.serviceDate,
    windowMinutes,
    nowMin: input.nowMin,
    zips,
    cells,
  };
}

function withWindow(stop: RoutingStop, startMin: number, endMin: number): RoutingStop {
  return { ...stop, windowStartMin: startMin, windowEndMin: endMin };
}

function planStops(stops: RoutingStop[], serviceDate: string, depot: LatLng, vehicle: Vehicle): RoutePlan {
  return optimizeRoute({ depot, stops, vehicle, serviceDate });
}

function incrementalForWindow(input: {
  candidate: RoutingStop;
  startMin: number;
  endMin: number;
  routes: LiveRoute[];
  depot: LatLng;
  vehicle: Vehicle;
  serviceDate: string;
}): { meters: number; seconds: number; driverId: string | null } {
  const candidate = withWindow(input.candidate, input.startMin, input.endMin);
  if (input.routes.length === 0) {
    const plan = planStops([candidate], input.serviceDate, input.depot, input.vehicle);
    return { meters: plan.distanceMeters, seconds: plan.durationSeconds, driverId: null };
  }
  let best: { meters: number; seconds: number; driverId: string | null } | null = null;
  for (const route of input.routes) {
    const baseline = route.plan.distanceMeters > 0 || route.stops.length === 0
      ? route.plan
      : planStops(route.stops, route.serviceDate, route.depot, route.vehicle);
    const next = planStops([...route.stops, candidate], route.serviceDate, route.depot, route.vehicle);
    const meters = Math.max(0, next.distanceMeters - baseline.distanceMeters);
    const seconds = Math.max(0, next.durationSeconds - baseline.durationSeconds);
    if (
      !best
      || meters < best.meters - 1e-6
      || (Math.abs(meters - best.meters) <= 1e-6 && route.driverId < (best.driverId ?? "~"))
    ) {
      best = { meters, seconds, driverId: route.driverId };
    }
  }
  return best ?? { meters: 0, seconds: 0, driverId: null };
}

function boundedDiscountCents(marginBeforeWashCents: number | null, color: DensityColor, surge: boolean): DensityNudge {
  if (surge || color === "red") {
    return { kind: "surge_guard", discountCents: 0, reason: "surge guardrail: no discount while ZIP pressure is high" };
  }
  if (color !== "green") {
    return { kind: "keep", discountCents: 0, reason: "window is not a green density window" };
  }
  if (marginBeforeWashCents == null) {
    return { kind: "keep", discountCents: 0, reason: "revenue unknown; discount stays 0" };
  }
  const room = marginBeforeWashCents - DENSITY_MIN_MARGIN_CENTS;
  if (room <= 0) {
    return { kind: "keep", discountCents: 0, reason: "Prop 22 margin leaves no room for a discount" };
  }
  const share = Math.floor(Math.max(0, marginBeforeWashCents) * DENSITY_DISCOUNT_MARGIN_SHARE);
  const discount = Math.max(0, Math.min(DENSITY_MAX_DISCOUNT_CENTS, share, room));
  if (discount <= 0) {
    return { kind: "keep", discountCents: 0, reason: "green window, discount bounded to 0 by margin" };
  }
  return {
    kind: "discount",
    discountCents: discount,
    reason: "green window discount bounded by Prop 22 contribution margin",
  };
}

function requestedWindow(input: DensityQuoteInput, windows: DensityWindow[]): DensityWindow | null {
  if (input.requestedStartMin == null || input.requestedEndMin == null) return null;
  const match = windows.find((window) => overlaps(window.startMin, window.endMin, input.requestedStartMin!, input.requestedEndMin!));
  return match ?? { startMin: input.requestedStartMin, endMin: input.requestedEndMin };
}

function candidateStop(input: DensityQuoteInput): RoutingStop {
  const point = zipPoint(input.zip);
  const lat = input.lat ?? point?.lat ?? PILOT_DEPOT.lat;
  const lng = input.lng ?? point?.lng ?? PILOT_DEPOT.lng;
  const kind = input.kind === "retail" ? "retail_dropoff" : "laundry_pickup";
  return {
    id: `quote-${input.zip}`,
    kind,
    lat,
    lng,
    units: input.bags ?? (kind === "laundry_pickup" ? 2 : 1),
    orderId: kind === "laundry_pickup" ? `quote-${input.zip}` : undefined,
    retailOrderId: kind === "retail_dropoff" ? `quote-${input.zip}` : undefined,
    zip: input.zip,
  };
}

function emptyQuote(input: DensityQuoteInput, reason: string, enabled: boolean): DensityQuote {
  return {
    enabled,
    reason,
    serviceDate: input.serviceDate,
    zip: input.zip,
    windowMinutes: clampWindowMinutes(input.windowMinutes),
    snapshot: null,
    windows: [],
    recommendation: null,
    offersCreated: false,
    persisted: false,
  };
}

/** Fast quote of green windows and bounded nudges. Never creates a driver offer. */
export function quoteDensityWindow(input: DensityQuoteInput): DensityQuote {
  const enabled = input.enabled ?? routingDensityEnabled(input.setting, input.envValue);
  if (!enabled) return emptyQuote(input, "routing_density is off", false);
  if (!/^\d{5}$/.test(input.zip)) return emptyQuote(input, "zip required", true);
  if (isClosedDate(input.serviceDate) || !isDrivingDay(input.serviceDate)) {
    return emptyQuote(input, "closed date", true);
  }

  const windowMinutes = clampWindowMinutes(input.windowMinutes);
  const depot = input.depot ?? PILOT_DEPOT;
  const vehicle = input.vehicle ?? PILOT_VEHICLE;
  const rates = input.rates ?? prop22RatesFor(input.serviceDate);
  const drivers = (input.drivers ?? []).filter((driver) => driver.online !== false && driver.driverId);
  const routes = input.routes ?? [];
  const demand = input.demand ?? [];
  const snapshot = zipDensitySnapshot({
    serviceDate: input.serviceDate,
    nowMin: input.nowMin,
    windowMinutes,
    zips: [...new Set([input.zip, ...demand.map((row) => row.zip)])],
    drivers,
    demand,
  });
  const windows = sliceDensityWindows(DENSITY_HORIZON_START_MIN, DENSITY_HORIZON_END_MIN, windowMinutes)
    .filter((window) => window.endMin > input.nowMin);
  const candidate = candidateStop(input);
  const revenue = typeof input.revenueCents === "number" ? input.revenueCents : null;
  const cardFee = revenue == null ? 0 : stripeCardFeeCents(revenue);
  const quoted: DensityWindowQuote[] = [];

  for (const window of windows) {
    const cell = snapshot.cells.find((row) => row.zip === input.zip && row.startMin === window.startMin)
      ?? {
        zip: input.zip,
        startMin: window.startMin,
        endMin: window.endMin,
        supplyDrivers: 0,
        nearbyDriverIds: [] as string[],
        openLaundry: 0,
        openRetail: 0,
        demand: 0,
        pressure: 0,
        color: "red" as DensityColor,
      };
    const added = incrementalForWindow({
      candidate,
      startMin: window.startMin,
      endMin: window.endMin,
      routes,
      depot,
      vehicle,
      serviceDate: input.serviceDate,
    });
    const miles = metersToMiles(added.meters);
    const nearby = cell.nearbyDriverIds;
    let color = cell.color;
    if (nearby.length > 0 && miles <= DENSITY_GREEN_MAX_ADDED_MILES && cell.pressure <= DENSITY_GREEN_MAX_PRESSURE) {
      color = "green";
    } else if (nearby.length === 0 || cell.pressure > DENSITY_SURGE_PRESSURE || miles > DENSITY_GREEN_MAX_ADDED_MILES * 2) {
      color = color === "green" ? "amber" : cell.pressure > DENSITY_SURGE_PRESSURE || nearby.length === 0 ? "red" : "amber";
    }
    const floor = prop22FloorCents(added.seconds, added.meters, rates);
    const margin = revenue == null ? null : revenue - cardFee - floor;
    const surge = cell.pressure > DENSITY_SURGE_PRESSURE || color === "red";
    const nudge = boundedDiscountCents(margin, color, surge);
    quoted.push({
      startMin: window.startMin,
      endMin: window.endMin,
      color,
      nearbyDriverIds: nearby,
      incrementalMiles: Number(miles.toFixed(2)),
      incrementalMinutes: Number((added.seconds / 60).toFixed(2)),
      incrementalMeters: Number(added.meters.toFixed(1)),
      prop22FloorCents: floor,
      cardFeeCents: cardFee,
      marginBeforeWashCents: margin == null ? null : Number(margin.toFixed(0)),
      pressure: cell.pressure,
      supplyDrivers: cell.supplyDrivers,
      openLaundry: cell.openLaundry,
      openRetail: cell.openRetail,
      nudge,
      recommended: false,
    });
  }

  quoted.sort((a, b) => a.startMin - b.startMin);
  const requested = requestedWindow(input, quoted);
  const requestedQuote = requested
    ? quoted.find((row) => overlaps(row.startMin, row.endMin, requested.startMin, requested.endMin)) ?? null
    : null;
  const greens = quoted.filter((row) => row.color === "green");
  greens.sort((a, b) => {
    if (a.incrementalMiles !== b.incrementalMiles) return a.incrementalMiles - b.incrementalMiles;
    if (a.nudge.discountCents !== b.nudge.discountCents) return b.nudge.discountCents - a.nudge.discountCents;
    return a.startMin - b.startMin;
  });
  const bestGreen = greens[0] ?? null;
  let chosen = requestedQuote;
  if (bestGreen && (!requestedQuote || requestedQuote.color !== "green" || bestGreen.incrementalMiles + 0.05 < requestedQuote.incrementalMiles)) {
    chosen = bestGreen;
  }
  if (!chosen) chosen = quoted.slice().sort((a, b) => a.incrementalMiles - b.incrementalMiles || a.startMin - b.startMin)[0] ?? null;

  if (chosen) {
    for (const row of quoted) row.recommended = row.startMin === chosen.startMin && row.endMin === chosen.endMin;
    if (requestedQuote && chosen.startMin !== requestedQuote.startMin) {
      chosen.nudge = {
        kind: chosen.color === "green" ? (chosen.nudge.discountCents > 0 ? "discount" : "nudge") : "nudge",
        discountCents: chosen.color === "green" ? chosen.nudge.discountCents : 0,
        reason: chosen.color === "green"
          ? "nudge to a green window where a driver is already routed nearby"
          : "requested window is not nearby; recommend a lower-mile window",
      };
    } else if (requestedQuote?.color === "red" && chosen.color !== "green") {
      chosen.nudge = {
        kind: "surge_guard",
        discountCents: 0,
        reason: "surge guardrail: keep the booked window, no discount, no driver offer",
      };
    }
  }

  return {
    enabled: true,
    reason: "routing_density is on",
    serviceDate: input.serviceDate,
    zip: input.zip,
    windowMinutes,
    snapshot,
    windows: quoted,
    recommendation: chosen
      ? {
        startMin: chosen.startMin,
        endMin: chosen.endMin,
        color: chosen.color,
        nearbyDriverIds: chosen.nearbyDriverIds,
        discountCents: chosen.nudge.discountCents,
        nudge: chosen.nudge.kind,
        reason: chosen.nudge.reason,
      }
      : null,
    offersCreated: false,
    persisted: false,
  };
}

export function densityDriversFromDay(day: OcDensityDay, stops: RoutingStop[]): DensityDriver[] {
  const plan = planStops(stops.filter((stop) => day.committed.some((row) => row.id === stop.id)), day.serviceDate, day.depot, day.vehicle);
  const first = day.committed[0];
  return [{
    driverId: "drv-oc-density",
    lat: first?.lat ?? day.depot.lat,
    lng: first?.lng ?? day.depot.lng,
    zip: first?.zip,
    remainingStops: day.committed,
    plan,
    online: true,
  }];
}

export function densityDemandFromDay(day: OcDensityDay, incomingWindows: "requested" | "as_sent" = "requested"): DensityDemand[] {
  const committed = day.committed.map((stop) => ({
    id: stop.id,
    zip: stop.zip ?? "",
    kind: demandKind(stop),
    windowStartMin: stop.windowStartMin,
    windowEndMin: stop.windowEndMin,
    lat: stop.lat,
    lng: stop.lng,
  }));
  const incoming = day.incoming.map((row) => ({
    id: row.stop.id,
    zip: row.stop.zip ?? "",
    kind: demandKind(row.stop),
    windowStartMin: incomingWindows === "requested" ? row.requestedStartMin : row.stop.windowStartMin,
    windowEndMin: incomingWindows === "requested" ? row.requestedEndMin : row.stop.windowEndMin,
    lat: row.stop.lat,
    lng: row.stop.lng,
  }));
  return [...committed, ...incoming].filter((row) => row.zip);
}

function liveRouteFromDay(day: OcDensityDay): LiveRoute {
  const plan = planStops(day.committed, day.serviceDate, day.depot, day.vehicle);
  return {
    driverId: "drv-oc-density",
    plan,
    stops: day.committed,
    vehicle: day.vehicle,
    depot: day.depot,
    serviceDate: day.serviceDate,
  };
}

function applyIncomingNudges(day: OcDensityDay): { stops: RoutingStop[]; nudges: number; discountCents: number } {
  const route = liveRouteFromDay(day);
  const drivers = densityDriversFromDay(day, day.committed);
  const demand = densityDemandFromDay(day, "requested");
  let nudges = 0;
  let discountCents = 0;
  const stops: RoutingStop[] = [...day.committed];
  for (const row of day.incoming) {
    const quote = quoteDensityWindow({
      enabled: true,
      serviceDate: day.serviceDate,
      nowMin: DENSITY_HORIZON_START_MIN,
      zip: row.stop.zip ?? "",
      lat: row.stop.lat,
      lng: row.stop.lng,
      kind: demandKind(row.stop),
      bags: row.stop.units,
      revenueCents: row.revenueCents,
      requestedStartMin: row.requestedStartMin,
      requestedEndMin: row.requestedEndMin,
      drivers,
      routes: [route],
      demand,
      depot: day.depot,
      vehicle: day.vehicle,
    });
    const rec = quote.recommendation;
    const moved = rec && (rec.startMin !== row.requestedStartMin || rec.endMin !== row.requestedEndMin);
    if (moved && rec) {
      nudges += 1;
      discountCents += rec.discountCents;
      stops.push(withWindow(row.stop, rec.startMin, rec.endMin));
    } else {
      discountCents += rec?.discountCents ?? 0;
      stops.push(withWindow(row.stop, row.requestedStartMin, row.requestedEndMin));
    }
  }
  return { stops, nudges, discountCents };
}

function scoreDensityDay(
  day: OcDensityDay,
  stops: RoutingStop[],
  discountCents: number,
): DensityDayScore {
  const plan = planStops(stops, day.serviceDate, day.depot, day.vehicle);
  const rates = prop22RatesFor(day.serviceDate);
  const floor = prop22FloorCents(plan.durationSeconds, plan.distanceMeters, rates);
  const revenue = day.incoming.reduce((sum, row) => sum + row.revenueCents, 0)
    + day.committed.filter((stop) => stop.kind === "laundry_pickup").length * 1300;
  const cardFee = day.incoming.reduce((sum, row) => sum + (row.revenueCents > 0 ? stripeCardFeeCents(row.revenueCents) : 0), 0)
    + day.committed.filter((stop) => stop.kind === "laundry_pickup").length * stripeCardFeeCents(1300);
  const orders = new Set(stops.map((stop) => stop.orderId ?? stop.retailOrderId ?? stop.shopOrderId ?? stop.id)).size;
  const customerStops = stops.filter((stop) => stop.kind !== "retail_store_pickup").length;
  const miles = metersToMiles(plan.distanceMeters);
  const margin = revenue - discountCents - cardFee - floor;
  return {
    miles: Number(miles.toFixed(2)),
    orders,
    stops: customerStops,
    milesPerOrder: Number((miles / Math.max(orders, 1)).toFixed(3)),
    milesPerStop: Number((miles / Math.max(customerStops, 1)).toFixed(3)),
    engagedSeconds: plan.durationSeconds,
    prop22FloorCents: floor,
    revenueCents: revenue,
    discountCents,
    cardFeeCents: cardFee,
    marginBeforeWashCents: Number(margin.toFixed(0)),
    marginPerStopCents: Number((margin / Math.max(customerStops, 1)).toFixed(2)),
    feasible: plan.feasible,
  };
}

/** Fixture proof: nudged windows cut miles per order and raise margin per stop. */
export function ocDensityBenchmark(day: OcDensityDay = ocDensityDay()): DensityBenchmark {
  const baselineStops = densityBaselineStops(day);
  const baseline = scoreDensityDay(day, baselineStops, 0);
  const nudgedPlan = applyIncomingNudges(day);
  const nudged = scoreDensityDay(day, nudgedPlan.stops, nudgedPlan.discountCents);
  return {
    serviceDate: day.serviceDate,
    fixture: true,
    windowMinutes: DENSITY_DEFAULT_WINDOW_MIN,
    baseline,
    nudged,
    milesPerOrderSaved: Number((baseline.milesPerOrder - nudged.milesPerOrder).toFixed(3)),
    marginPerStopGainCents: Number((nudged.marginPerStopCents - baseline.marginPerStopCents).toFixed(2)),
    nudgesApplied: nudgedPlan.nudges,
    discountsCents: nudgedPlan.discountCents,
    offersCreated: false,
  };
}

export function densityDemandFromStops(stops: Array<RoutingStop & { zip?: string }>): DensityDemand[] {
  return stops.flatMap((stop) => {
    if (!stop.zip) return [];
    if (stop.status === "completed" || stop.status === "done" || stop.status === "cancelled" || stop.status === "exception") {
      return [];
    }
    return [{
      id: stop.id,
      zip: stop.zip,
      kind: demandKind(stop),
      windowStartMin: stop.windowStartMin,
      windowEndMin: stop.windowEndMin,
      lat: stop.lat,
      lng: stop.lng,
    }];
  });
}

/** Straight-line miles from a point to a ZIP centroid. Fixture helper for tests. */
export function milesToZip(zip: string, point: LatLng): number | null {
  const centroid = zipPoint(zip);
  if (!centroid) return null;
  return milesBetween(centroid, point);
}

export function fallbackMinutesBetween(a: LatLng, b: LatLng): number {
  return fallbackLeg(a, b).seconds / 60;
}
