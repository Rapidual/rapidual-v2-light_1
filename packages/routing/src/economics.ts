import {
  CA_MIN_WAGE_CENTS_2026,
  CA_MIN_WAGE_CENTS_2027,
  DEFAULT_BAGS,
  DEFAULT_PARCELS,
  DEFAULT_SERVICE_MINUTES,
  DEFAULT_SHIFT_START_MIN,
  METERS_PER_MILE,
  ON_DEMAND_PAY_BASE_CENTS,
  ON_DEMAND_PAY_MILE_CENTS,
  ON_DEMAND_PAY_MINIMUM_CENTS,
  ON_DEMAND_PAY_MINUTE_CENTS,
  PROP22_MILE_CENTS_2026,
  PROP22_MILE_CENTS_2027,
  PROP22_WAGE_DENOMINATOR,
  PROP22_WAGE_NUMERATOR,
  SCHEDULED_SHIFT_END_MIN,
  STRIPE_FEE_BPS,
  STRIPE_FEE_FIXED_CENTS,
  UNIT_ECONOMICS_MAX_DRIVERS,
} from "./constants.ts";
import { isClosedDate, isDrivingDay } from "./calendar.ts";
import { storeOrderKey } from "./constraints.ts";
import { dispatchDay, type DispatchDriver } from "./dispatch.ts";
import { ocPilotDay, PILOT_DEPOT, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { metersToMiles, scorePlan } from "./metrics.ts";
import { optimizeRoute } from "./optimize.ts";
import type { EtaModel } from "./eta.ts";
import type { LatLng, RoutePlan, RoutingStop, TravelMatrix, Vehicle } from "./types.ts";
import type { HostedReplayStop } from "./replay.ts";

export type OrderKind = "laundry" | "retail" | "shop";
export type RevenueSource = "hosted_amount" | "bag_ladder" | "delivery_fee" | "unknown";
export type EngagedBasis = "planned_route" | "recorded_accept_to_complete";
export type PayBasis = "recorded_offer" | "unset";

export interface Prop22Rates {
  year: number;
  minWageCents: number;
  mileCents: number;
  wageNumerator: number;
  wageDenominator: number;
  source: string;
}

export interface OnDemandPayRates {
  baseCents: number;
  minuteCents: number;
  mileCents: number;
  minimumCents: number;
}

export interface OrderMoney {
  orderKey: string;
  kind: OrderKind;
  /** Customer charge Rapidual keeps for this order, in cents. Null when unknown. */
  revenueCents: number | null;
  revenueSource: RevenueSource;
  bags: number | null;
  /** Accepted offer pay for this order. Null when no offer pay is stored. */
  recordedPayCents: number | null;
  tipsCents: number | null;
}

export interface OrderEconomics {
  orderKey: string;
  kind: OrderKind;
  driverId: string | null;
  stopIds: string[];
  bags: number | null;
  engagedSeconds: number;
  engagedMeters: number;
  engagedMiles: number;
  prop22FloorCents: number;
  revenueCents: number | null;
  revenueSource: RevenueSource;
  cardFeeCents: number | null;
  washCostCents: number | null;
  recordedPayCents: number | null;
  scenarioPayCents: number;
  allocatedFloorCents: number;
  /** Revenue minus card fee, wash, and Prop 22 floor. Null when revenue or wash is unknown. */
  marginCents: number | null;
  /** Revenue minus card fee and Prop 22 floor. Wash is left out. Null when revenue is unknown. */
  marginBeforeWashCents: number | null;
  tipsCents: number | null;
  gap: string | null;
}

export interface RouteEconomics {
  driverId: string | null;
  serviceDate: string;
  engagedBasis: EngagedBasis;
  engagedSeconds: number;
  engagedMeters: number;
  engagedMiles: number;
  prop22FloorCents: number;
  recordedPayCents: number | null;
  payBasis: PayBasis;
  /** On-demand formula applied once to the whole route. Scenario only. Scheduled pay is unset. */
  scenarioPayCents: number;
  scenarioMeetsFloor: boolean;
  prop22Compliant: boolean | null;
  topUpCents: number | null;
  feasible: boolean;
  onTimePct: number | null;
  stops: number;
  plan: RoutePlan;
  gap: string | null;
}

export interface ShiftRecommendation {
  driverId: string;
  shiftStartMin: number;
  shiftEndMin: number;
  recommendedStartMin: number;
  recommendedEndMin: number;
  engagedSeconds: number;
  engagedMeters: number;
  engagedMiles: number;
  prop22FloorCents: number;
  scenarioPayCents: number;
  stops: number;
  feasible: boolean;
}

export interface FleetCandidate {
  drivers: number;
  feasible: boolean;
  onTimePct: number | null;
  hours: number;
  miles: number;
  prop22FloorCents: number;
  scenarioPayCents: number;
  held: number;
}

export interface OptimalShiftPlan {
  serviceDate: string;
  drivers: number | null;
  feasible: boolean;
  onTimePct: number | null;
  hours: number | null;
  miles: number | null;
  prop22FloorCents: number | null;
  scenarioPayCents: number | null;
  shifts: ShiftRecommendation[];
  candidates: FleetCandidate[];
  reason: string;
  gap: string | null;
}

export interface UnitEconomicsReport {
  serviceDate: string;
  fixture: boolean;
  rates: Prop22Rates;
  payRates: OnDemandPayRates;
  washCostPerBagCents: number | null;
  scheduledPaySet: boolean;
  routes: RouteEconomics[];
  orders: OrderEconomics[];
  shifts: OptimalShiftPlan;
  totals: {
    engagedSeconds: number | null;
    engagedMeters: number | null;
    engagedMiles: number | null;
    prop22FloorCents: number | null;
    revenueCents: number | null;
    marginBeforeWashCents: number | null;
    marginCents: number | null;
    orders: number;
    ordersWithRevenue: number;
  };
  gap: string | null;
  offersCreated: false;
}

export interface ScoredRouteInput {
  driverId?: string | null;
  plan: RoutePlan;
  stops: RoutingStop[];
  /** Recorded accept-to-complete seconds. Used only when every stop on the route has those times. */
  recordedEngagedSeconds?: number | null;
  recordedPayCents?: number | null;
}

const DEFAULT_PAY: OnDemandPayRates = {
  baseCents: ON_DEMAND_PAY_BASE_CENTS,
  minuteCents: ON_DEMAND_PAY_MINUTE_CENTS,
  mileCents: ON_DEMAND_PAY_MILE_CENTS,
  minimumCents: ON_DEMAND_PAY_MINIMUM_CENTS,
};

const DEFAULT_VEHICLE: Vehicle = {
  bags: DEFAULT_BAGS,
  parcels: DEFAULT_PARCELS,
  shiftStartMin: DEFAULT_SHIFT_START_MIN,
  shiftEndMin: SCHEDULED_SHIFT_END_MIN,
};

export function prop22RatesFor(serviceDate: string): Prop22Rates {
  const year = Number(serviceDate.slice(0, 4));
  if (year >= 2027) {
    return {
      year: 2027,
      minWageCents: CA_MIN_WAGE_CENTS_2027,
      mileCents: PROP22_MILE_CENTS_2027,
      wageNumerator: PROP22_WAGE_NUMERATOR,
      wageDenominator: PROP22_WAGE_DENOMINATOR,
      source: "CA DIR minimum wage $17.40 from 2027-01-01; CA Treasurer Prop 22 mile rate $0.38 in 2027",
    };
  }
  return {
    year: 2026,
    minWageCents: CA_MIN_WAGE_CENTS_2026,
    mileCents: PROP22_MILE_CENTS_2026,
    wageNumerator: PROP22_WAGE_NUMERATOR,
    wageDenominator: PROP22_WAGE_DENOMINATOR,
    source: "CA DIR MW-2026 $16.90; CA Treasurer Prop 22 mile rate $0.37 in 2026",
  };
}

/** Net earnings floor in cents. Tips are excluded from the pay this floor is compared against. */
export function prop22FloorCents(
  engagedSeconds: number,
  engagedMeters: number,
  rates: Prop22Rates,
): number {
  const seconds = Math.max(0, engagedSeconds);
  const meters = Math.max(0, engagedMeters);
  const wage = (rates.wageNumerator * rates.minWageCents * seconds)
    / (rates.wageDenominator * 3600);
  const miles = meters / METERS_PER_MILE;
  return Math.ceil(wage + rates.mileCents * miles);
}

/** Same formula as private.job_pay in migration 0057. Night bonus is not applied on scheduled hours. */
export function onDemandScenarioPayCents(
  engagedSeconds: number,
  engagedMeters: number,
  pay: OnDemandPayRates = DEFAULT_PAY,
): number {
  const minutes = Math.max(0, engagedSeconds) / 60;
  const miles = Math.max(0, engagedMeters) / METERS_PER_MILE;
  return Math.max(
    pay.minimumCents,
    Math.ceil(pay.baseCents + pay.minuteCents * minutes + pay.mileCents * miles),
  );
}

export function stripeCardFeeCents(amountCents: number): number {
  if (amountCents <= 0) return 0;
  return Math.round((amountCents * STRIPE_FEE_BPS) / 10_000) + STRIPE_FEE_FIXED_CENTS;
}

export function orderKeyFor(stop: RoutingStop): string | null {
  const store = storeOrderKey(stop);
  if (store) return store;
  if (stop.orderId) return `laundry:${stop.orderId}`;
  return null;
}

function orderKind(orderKey: string): OrderKind {
  if (orderKey.startsWith("shop:")) return "shop";
  if (orderKey.startsWith("retail:")) return "retail";
  return "laundry";
}

function serviceSeconds(stop: RoutingStop | undefined): number {
  return (stop?.serviceMinutes ?? DEFAULT_SERVICE_MINUTES) * 60;
}

interface StopShare {
  stopId: string;
  orderKey: string | null;
  engagedSeconds: number;
  engagedMeters: number;
}

function allocatePlan(plan: RoutePlan, stops: RoutingStop[]): {
  shares: StopShare[];
  depotSeconds: number;
  depotMeters: number;
} {
  const byId = new Map(stops.map((stop) => [stop.id, stop]));
  const shares: StopShare[] = [];
  let depotSeconds = 0;
  let depotMeters = 0;
  for (const planned of plan.sequence) {
    if (planned.kind === "depot_unload") {
      depotSeconds += planned.legSeconds;
      depotMeters += planned.legMeters;
      continue;
    }
    const stop = byId.get(planned.id);
    shares.push({
      stopId: planned.id,
      orderKey: stop ? orderKeyFor(stop) : null,
      engagedSeconds: planned.legSeconds + planned.waitMin * 60 + serviceSeconds(stop),
      engagedMeters: planned.legMeters,
    });
  }
  return { shares, depotSeconds, depotMeters };
}

function recordedEngagedSeconds(stops: Array<RoutingStop & { acceptedAt?: string | null }>): number | null {
  if (stops.length === 0) return null;
  let firstAccept: number | null = null;
  let lastComplete: number | null = null;
  for (const stop of stops) {
    if (!stop.acceptedAt || !stop.completedAt) return null;
    const accepted = Date.parse(stop.acceptedAt);
    const completed = Date.parse(stop.completedAt);
    if (!Number.isFinite(accepted) || !Number.isFinite(completed) || completed < accepted) return null;
    firstAccept = firstAccept == null ? accepted : Math.min(firstAccept, accepted);
    lastComplete = lastComplete == null ? completed : Math.max(lastComplete, completed);
  }
  if (firstAccept == null || lastComplete == null) return null;
  return Math.round((lastComplete - firstAccept) / 1000);
}

function moneyMap(orders: OrderMoney[] | undefined): Map<string, OrderMoney> {
  return new Map((orders ?? []).map((row) => [row.orderKey, row]));
}

function defaultMoney(orderKey: string, bags: number | null, fixture: boolean): OrderMoney {
  return {
    orderKey,
    kind: orderKind(orderKey),
    revenueCents: null,
    revenueSource: "unknown",
    bags,
    recordedPayCents: null,
    tipsCents: null,
  };
}

function scoreOrdersForRoute(input: {
  driverId: string | null;
  plan: RoutePlan;
  stops: RoutingStop[];
  rates: Prop22Rates;
  pay: OnDemandPayRates;
  money: Map<string, OrderMoney>;
  washCostPerBagCents: number | null;
  fixture: boolean;
}): OrderEconomics[] {
  const { shares, depotSeconds, depotMeters } = allocatePlan(input.plan, input.stops);
  const byOrder = new Map<string, { stopIds: string[]; seconds: number; meters: number; bags: number }>();
  let allocatedSeconds = 0;
  for (const share of shares) {
    allocatedSeconds += share.engagedSeconds;
    if (!share.orderKey) continue;
    const row = byOrder.get(share.orderKey) ?? { stopIds: [], seconds: 0, meters: 0, bags: 0 };
    row.stopIds.push(share.stopId);
    row.seconds += share.engagedSeconds;
    row.meters += share.engagedMeters;
    const stop = input.stops.find((item) => item.id === share.stopId);
    if (stop && (stop.kind === "laundry_pickup" || stop.kind === "laundry_return")) {
      row.bags += stop.units;
    }
    byOrder.set(share.orderKey, row);
  }

  const keys = [...byOrder.keys()].sort();
  return keys.map((orderKey) => {
    const row = byOrder.get(orderKey)!;
    const share = allocatedSeconds > 0 ? row.seconds / allocatedSeconds : 1 / keys.length;
    const engagedSeconds = Math.round(row.seconds + depotSeconds * share);
    const engagedMeters = Math.round(row.meters + depotMeters * share);
    const money = input.money.get(orderKey) ?? defaultMoney(orderKey, row.bags || null, input.fixture);
    const bags = money.bags ?? (row.bags > 0 ? row.bags : null);
    const floor = prop22FloorCents(engagedSeconds, engagedMeters, input.rates);
    const cardFee = money.revenueCents == null ? null : stripeCardFeeCents(money.revenueCents);
    const wash = input.washCostPerBagCents != null && bags != null
      ? input.washCostPerBagCents * bags
      : null;
    const marginBeforeWash = money.revenueCents == null || cardFee == null
      ? null
      : money.revenueCents - cardFee - floor;
    const margin = marginBeforeWash == null || wash == null ? null : marginBeforeWash - wash;
    const gaps: string[] = [];
    if (money.revenueCents == null) gaps.push("order revenue is unknown");
    if (input.washCostPerBagCents == null) gaps.push("wash cost per bag is unset");
    if (money.recordedPayCents == null) gaps.push("scheduled route pay is unset");
    return {
      orderKey,
      kind: money.kind,
      driverId: input.driverId,
      stopIds: row.stopIds,
      bags,
      engagedSeconds,
      engagedMeters,
      engagedMiles: Number(metersToMiles(engagedMeters).toFixed(2)),
      prop22FloorCents: floor,
      revenueCents: money.revenueCents,
      revenueSource: money.revenueSource,
      cardFeeCents: cardFee,
      washCostCents: wash,
      recordedPayCents: money.recordedPayCents,
      scenarioPayCents: onDemandScenarioPayCents(engagedSeconds, engagedMeters, input.pay),
      allocatedFloorCents: floor,
      marginCents: margin,
      marginBeforeWashCents: marginBeforeWash,
      tipsCents: money.tipsCents,
      gap: gaps.length > 0 ? gaps.join("; ") : null,
    };
  });
}

export function scoreRouteEconomics(input: {
  driverId?: string | null;
  serviceDate: string;
  plan: RoutePlan;
  stops: RoutingStop[];
  orders?: OrderMoney[];
  rates?: Prop22Rates;
  pay?: OnDemandPayRates;
  recordedEngagedSeconds?: number | null;
  recordedPayCents?: number | null;
  washCostPerBagCents?: number | null;
  fixture?: boolean;
}): { route: RouteEconomics; orders: OrderEconomics[] } {
  const rates = input.rates ?? prop22RatesFor(input.serviceDate);
  const pay = input.pay ?? DEFAULT_PAY;
  const recorded = input.recordedEngagedSeconds
    ?? recordedEngagedSeconds(input.stops as Array<RoutingStop & { acceptedAt?: string | null }>);
  const engagedBasis: EngagedBasis = recorded != null ? "recorded_accept_to_complete" : "planned_route";
  const engagedSeconds = Number((recorded ?? input.plan.durationSeconds).toFixed(3));
  const engagedMeters = Number(input.plan.distanceMeters.toFixed(3));
  const floor = prop22FloorCents(engagedSeconds, engagedMeters, rates);
  const scenarioPay = onDemandScenarioPayCents(engagedSeconds, engagedMeters, pay);
  const recordedPay = input.recordedPayCents
    ?? sumRecordedPay(input.stops, moneyMap(input.orders));
  const payBasis: PayBasis = recordedPay != null ? "recorded_offer" : "unset";
  const score = scorePlan(input.plan, input.stops);
  const gap = recordedPay == null
    ? "scheduled route pay is unset"
    : null;
  const route: RouteEconomics = {
    driverId: input.driverId ?? null,
    serviceDate: input.serviceDate,
    engagedBasis,
    engagedSeconds,
    engagedMeters,
    engagedMiles: Number(metersToMiles(engagedMeters).toFixed(2)),
    prop22FloorCents: floor,
    recordedPayCents: recordedPay,
    payBasis,
    scenarioPayCents: scenarioPay,
    scenarioMeetsFloor: scenarioPay >= floor,
    prop22Compliant: recordedPay == null ? null : recordedPay >= floor,
    topUpCents: recordedPay == null ? null : Math.max(0, floor - recordedPay),
    feasible: input.plan.feasible,
    onTimePct: score.onTimePct,
    stops: score.stops,
    plan: input.plan,
    gap,
  };
  const orders = scoreOrdersForRoute({
    driverId: input.driverId ?? null,
    plan: input.plan,
    stops: input.stops,
    rates,
    pay,
    money: moneyMap(input.orders),
    washCostPerBagCents: input.washCostPerBagCents ?? null,
    fixture: input.fixture === true,
  });
  return { route, orders };
}

function sumRecordedPay(stops: RoutingStop[], money: Map<string, OrderMoney>): number | null {
  const keys = new Set(stops.flatMap((stop) => {
    const key = orderKeyFor(stop);
    return key ? [key] : [];
  }));
  let total = 0;
  let any = false;
  for (const key of keys) {
    const row = money.get(key);
    if (row?.recordedPayCents == null) return null;
    total += row.recordedPayCents;
    any = true;
  }
  return any ? total : null;
}

function lastEtaMin(plan: RoutePlan): number {
  if (plan.sequence.length === 0) return DEFAULT_SHIFT_START_MIN;
  return Math.max(...plan.sequence.map((stop) => stop.etaMin + stop.waitMin));
}

function firstEtaMin(plan: RoutePlan, vehicle: Vehicle): number {
  const first = plan.sequence.find((stop) => stop.kind !== "depot_unload");
  if (!first) return vehicle.shiftStartMin;
  return Math.max(vehicle.shiftStartMin, Math.min(first.etaMin, vehicle.shiftEndMin));
}

function fleetDrivers(count: number, vehicle: Vehicle): DispatchDriver[] {
  return Array.from({ length: count }, (_, index) => ({
    driverId: `sched-${String.fromCharCode(97 + index)}`,
    vehicle,
  }));
}

function candidateFromDispatch(input: {
  serviceDate: string;
  depot: LatLng;
  stops: RoutingStop[];
  drivers: number;
  vehicle: Vehicle;
  rates: Prop22Rates;
  pay: OnDemandPayRates;
  matrix?: TravelMatrix;
  etaModel?: EtaModel | null;
}): { candidate: FleetCandidate; shifts: ShiftRecommendation[]; plans: ScoredRouteInput[] } {
  const dispatched = dispatchDay({
    serviceDate: input.serviceDate,
    depot: input.depot,
    stops: input.stops,
    drivers: fleetDrivers(input.drivers, input.vehicle),
  });
  const plans: ScoredRouteInput[] = dispatched.assignments.map((assignment) => {
    const assigned = input.stops.filter((stop) => assignment.stopIds.includes(stop.id));
    const plan = input.matrix || input.etaModel
      ? optimizeRoute({
        depot: input.depot,
        stops: assigned,
        vehicle: input.vehicle,
        serviceDate: input.serviceDate,
        matrix: input.matrix,
        etaModel: input.etaModel,
      })
      : assignment.plan;
    return { driverId: assignment.driverId, plan, stops: assigned };
  });
  const scored = plans.map((row) => scoreRouteEconomics({
    driverId: row.driverId,
    serviceDate: input.serviceDate,
    plan: row.plan,
    stops: row.stops,
    rates: input.rates,
    pay: input.pay,
  }).route);
  const hours = scored.reduce((sum, row) => sum + row.engagedSeconds / 3600, 0);
  const miles = scored.reduce((sum, row) => sum + row.engagedMiles, 0);
  const onTimeStops = plans.reduce((sum, row) => sum + row.plan.onTimeStops, 0);
  const lateStops = plans.reduce((sum, row) => sum + row.plan.lateStops, 0);
  const timed = onTimeStops + lateStops;
  const feasible = dispatched.feasible && plans.every((row) => row.plan.feasible);
  const candidate: FleetCandidate = {
    drivers: input.drivers,
    feasible,
    onTimePct: timed > 0 ? Number(((onTimeStops / timed) * 100).toFixed(1)) : null,
    hours: Number(hours.toFixed(3)),
    miles: Number(miles.toFixed(2)),
    prop22FloorCents: scored.reduce((sum, row) => sum + row.prop22FloorCents, 0),
    scenarioPayCents: scored.reduce((sum, row) => sum + row.scenarioPayCents, 0),
    held: dispatched.held.length,
  };
  const shifts: ShiftRecommendation[] = plans.map((row, index) => {
    const route = scored[index]!;
    return {
      driverId: row.driverId ?? `sched-${index}`,
      shiftStartMin: input.vehicle.shiftStartMin,
      shiftEndMin: input.vehicle.shiftEndMin,
      recommendedStartMin: Number(firstEtaMin(row.plan, input.vehicle).toFixed(1)),
      recommendedEndMin: Number(Math.min(input.vehicle.shiftEndMin, Math.max(input.vehicle.shiftStartMin, lastEtaMin(row.plan))).toFixed(1)),
      engagedSeconds: route.engagedSeconds,
      engagedMeters: route.engagedMeters,
      engagedMiles: route.engagedMiles,
      prop22FloorCents: route.prop22FloorCents,
      scenarioPayCents: route.scenarioPayCents,
      stops: route.stops,
      feasible: row.plan.feasible,
    };
  });
  return { candidate, shifts, plans };
}

function betterCandidate(a: FleetCandidate, b: FleetCandidate): boolean {
  if (a.feasible !== b.feasible) return a.feasible;
  const aOn = a.onTimePct ?? -1;
  const bOn = b.onTimePct ?? -1;
  if (aOn !== bOn) return aOn > bOn;
  if (a.prop22FloorCents !== b.prop22FloorCents) return a.prop22FloorCents < b.prop22FloorCents;
  if (a.drivers !== b.drivers) return a.drivers < b.drivers;
  return a.hours < b.hours;
}

export function optimalOcShifts(input: {
  serviceDate: string;
  stops: RoutingStop[];
  depot?: LatLng;
  vehicle?: Vehicle;
  maxDrivers?: number;
  rates?: Prop22Rates;
  pay?: OnDemandPayRates;
  matrix?: TravelMatrix;
  etaModel?: EtaModel | null;
}): OptimalShiftPlan {
  const vehicle = input.vehicle ?? DEFAULT_VEHICLE;
  const depot = input.depot ?? PILOT_DEPOT;
  const rates = input.rates ?? prop22RatesFor(input.serviceDate);
  const pay = input.pay ?? DEFAULT_PAY;
  if (isClosedDate(input.serviceDate) || !isDrivingDay(input.serviceDate)) {
    return {
      serviceDate: input.serviceDate,
      drivers: null,
      feasible: false,
      onTimePct: null,
      hours: null,
      miles: null,
      prop22FloorCents: null,
      scenarioPayCents: null,
      shifts: [],
      candidates: [],
      reason: "closed date",
      gap: "closed date",
    };
  }
  if (input.stops.length === 0) {
    return {
      serviceDate: input.serviceDate,
      drivers: null,
      feasible: false,
      onTimePct: null,
      hours: null,
      miles: null,
      prop22FloorCents: null,
      scenarioPayCents: null,
      shifts: [],
      candidates: [],
      reason: "no stops",
      gap: "no stops with coordinates on this service date",
    };
  }
  const maxDrivers = Math.max(1, Math.min(input.maxDrivers ?? UNIT_ECONOMICS_MAX_DRIVERS, input.stops.length));
  let best: { candidate: FleetCandidate; shifts: ShiftRecommendation[] } | null = null;
  const candidates: FleetCandidate[] = [];
  for (let drivers = 1; drivers <= maxDrivers; drivers++) {
    const row = candidateFromDispatch({
      serviceDate: input.serviceDate,
      depot,
      stops: input.stops,
      drivers,
      vehicle,
      rates,
      pay,
      matrix: input.matrix,
      etaModel: input.etaModel,
    });
    candidates.push(row.candidate);
    if (!best || betterCandidate(row.candidate, best.candidate)) {
      best = { candidate: row.candidate, shifts: row.shifts };
    }
  }
  if (!best) {
    return {
      serviceDate: input.serviceDate,
      drivers: null,
      feasible: false,
      onTimePct: null,
      hours: null,
      miles: null,
      prop22FloorCents: null,
      scenarioPayCents: null,
      shifts: [],
      candidates,
      reason: "no feasible fleet",
      gap: "no feasible Orange County fleet for this day",
    };
  }
  return {
    serviceDate: input.serviceDate,
    drivers: best.candidate.drivers,
    feasible: best.candidate.feasible,
    onTimePct: best.candidate.onTimePct,
    hours: best.candidate.hours,
    miles: best.candidate.miles,
    prop22FloorCents: best.candidate.prop22FloorCents,
    scenarioPayCents: best.candidate.scenarioPayCents,
    shifts: best.shifts,
    candidates,
    reason: best.candidate.feasible
      ? "smallest feasible fleet that keeps on-time, then lowest Prop 22 floor"
      : "no feasible fleet; showing the closest candidate",
    gap: best.candidate.feasible ? null : "no feasible fleet inside scheduled hours",
  };
}

function groupStops(stops: HostedReplayStop[]): Map<string, HostedReplayStop[]> {
  const groups = new Map<string, HostedReplayStop[]>();
  for (const stop of stops) {
    const key = stop.driverId ?? "";
    const list = groups.get(key) ?? [];
    list.push(stop);
    groups.set(key, list);
  }
  return groups;
}

export function scoreUnitEconomics(input: {
  serviceDate: string;
  stops: HostedReplayStop[];
  depot?: LatLng;
  vehicle?: Vehicle;
  orders?: OrderMoney[];
  routes?: ScoredRouteInput[];
  washCostPerBagCents?: number | null;
  pay?: OnDemandPayRates;
  fixture?: boolean;
  matrix?: TravelMatrix;
  etaModel?: EtaModel | null;
  maxDrivers?: number;
}): UnitEconomicsReport {
  const rates = prop22RatesFor(input.serviceDate);
  const pay = input.pay ?? DEFAULT_PAY;
  const vehicle = input.vehicle ?? DEFAULT_VEHICLE;
  const depot = input.depot ?? PILOT_DEPOT;
  const fixture = input.fixture === true;
  if (input.stops.length === 0 && (!input.routes || input.routes.length === 0)) {
    return emptyReport(input.serviceDate, fixture, rates, pay, input.washCostPerBagCents ?? null, "no stops with coordinates on this service date");
  }

  const planned: ScoredRouteInput[] = input.routes && input.routes.length > 0
    ? input.routes
    : [...groupStops(input.stops).entries()].map(([driverId, stops]) => ({
      driverId: driverId.length > 0 ? driverId : null,
      stops,
      plan: optimizeRoute({
        depot,
        stops,
        vehicle,
        serviceDate: input.serviceDate,
        matrix: input.matrix,
        etaModel: input.etaModel,
      }),
    }));

  const routes: RouteEconomics[] = [];
  const orders: OrderEconomics[] = [];
  for (const row of planned) {
    const scored = scoreRouteEconomics({
      driverId: row.driverId,
      serviceDate: input.serviceDate,
      plan: row.plan,
      stops: row.stops,
      orders: input.orders,
      rates,
      pay,
      recordedEngagedSeconds: row.recordedEngagedSeconds,
      recordedPayCents: row.recordedPayCents,
      washCostPerBagCents: input.washCostPerBagCents ?? null,
      fixture,
    });
    routes.push(scored.route);
    orders.push(...scored.orders);
  }

  const shifts = optimalOcShifts({
    serviceDate: input.serviceDate,
    stops: input.stops.length > 0 ? input.stops : planned.flatMap((row) => row.stops),
    depot,
    vehicle,
    maxDrivers: input.maxDrivers,
    rates,
    pay,
    matrix: input.matrix,
    etaModel: input.etaModel,
  });

  const revenueKnown = orders.filter((order) => order.revenueCents != null);
  const marginBefore = orders.filter((order) => order.marginBeforeWashCents != null);
  const marginKnown = orders.filter((order) => order.marginCents != null);
  const gaps: string[] = [];
  if (orders.some((order) => order.revenueCents == null)) gaps.push("some order revenue is unknown");
  if ((input.washCostPerBagCents ?? null) == null) gaps.push("wash cost per bag is unset");
  if (routes.some((route) => route.payBasis === "unset")) gaps.push("scheduled route pay is unset");

  return {
    serviceDate: input.serviceDate,
    fixture,
    rates,
    payRates: pay,
    washCostPerBagCents: input.washCostPerBagCents ?? null,
    scheduledPaySet: routes.every((route) => route.payBasis === "recorded_offer"),
    routes,
    orders,
    shifts,
    totals: {
      engagedSeconds: Number(routes.reduce((sum, row) => sum + row.engagedSeconds, 0).toFixed(3)),
      engagedMeters: Number(routes.reduce((sum, row) => sum + row.engagedMeters, 0).toFixed(3)),
      engagedMiles: Number(routes.reduce((sum, row) => sum + row.engagedMiles, 0).toFixed(2)),
      prop22FloorCents: routes.reduce((sum, row) => sum + row.prop22FloorCents, 0),
      revenueCents: revenueKnown.length === orders.length && orders.length > 0
        ? revenueKnown.reduce((sum, order) => sum + (order.revenueCents ?? 0), 0)
        : null,
      marginBeforeWashCents: marginBefore.length === orders.length && orders.length > 0
        ? marginBefore.reduce((sum, order) => sum + (order.marginBeforeWashCents ?? 0), 0)
        : null,
      marginCents: marginKnown.length === orders.length && orders.length > 0
        ? marginKnown.reduce((sum, order) => sum + (order.marginCents ?? 0), 0)
        : null,
      orders: orders.length,
      ordersWithRevenue: revenueKnown.length,
    },
    gap: gaps.length > 0 ? gaps.join("; ") : null,
    offersCreated: false,
  };
}

function emptyReport(
  serviceDate: string,
  fixture: boolean,
  rates: Prop22Rates,
  pay: OnDemandPayRates,
  washCostPerBagCents: number | null,
  gap: string,
): UnitEconomicsReport {
  return {
    serviceDate,
    fixture,
    rates,
    payRates: pay,
    washCostPerBagCents,
    scheduledPaySet: false,
    routes: [],
    orders: [],
    shifts: optimalOcShifts({ serviceDate, stops: [] }),
    totals: {
      engagedSeconds: null,
      engagedMeters: null,
      engagedMiles: null,
      prop22FloorCents: null,
      revenueCents: null,
      marginBeforeWashCents: null,
      marginCents: null,
      orders: 0,
      ordersWithRevenue: 0,
    },
    gap,
    offersCreated: false,
  };
}

/** Fixture bag-ladder revenue. Units on the OC day are fixture counts, not booked bags. */
export function fixtureLaundryRevenueCents(bags: number, bagSubtotalCents: (bags: number) => number): number {
  return bagSubtotalCents(bags);
}

export function ocPilotUnitEconomics(input?: {
  orders?: OrderMoney[];
  washCostPerBagCents?: number | null;
  bagSubtotalCents?: (bags: number) => number;
}): UnitEconomicsReport {
  const day = ocPilotDay();
  const orders = input?.orders ?? fixtureOrdersFromStops(day.stops, input?.bagSubtotalCents);
  return scoreUnitEconomics({
    serviceDate: day.serviceDate,
    stops: day.stops,
    depot: PILOT_DEPOT,
    vehicle: PILOT_VEHICLE,
    orders,
    washCostPerBagCents: input?.washCostPerBagCents ?? null,
    fixture: true,
  });
}

export function fixtureOrdersFromStops(
  stops: RoutingStop[],
  bagSubtotalCents?: (bags: number) => number,
): OrderMoney[] {
  const bags = new Map<string, number>();
  const kinds = new Map<string, OrderKind>();
  for (const stop of stops) {
    const key = orderKeyFor(stop);
    if (!key) continue;
    kinds.set(key, orderKind(key));
    if (stop.kind === "laundry_pickup" || stop.kind === "laundry_return") {
      bags.set(key, Math.max(bags.get(key) ?? 0, stop.units));
    }
  }
  return [...kinds.keys()].sort().map((orderKey) => {
    const kind = kinds.get(orderKey)!;
    const count = bags.get(orderKey) ?? null;
    if (kind === "laundry" && count != null && bagSubtotalCents) {
      return {
        orderKey,
        kind,
        revenueCents: bagSubtotalCents(count),
        revenueSource: "bag_ladder" as const,
        bags: count,
        recordedPayCents: null,
        tipsCents: null,
      };
    }
    return {
      orderKey,
      kind,
      revenueCents: null,
      revenueSource: "unknown" as const,
      bags: count,
      recordedPayCents: null,
      tipsCents: null,
    };
  });
}

