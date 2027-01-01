import { addDays, isDrivingDay, returnDate } from "./calendar.ts";
import {
  DEFAULT_FOLD_BAGS_PER_HOUR,
  DEFAULT_INTAKE_BAGS,
  DEFAULT_WASH_BAGS_PER_HOUR,
  DEFAULT_DRY_BAGS_PER_HOUR,
  ON_DEMAND_SHIFT_END_MIN,
  SCHEDULED_SHIFT_END_MIN,
  WASH_PLANT_CLOSE_MIN,
  WASH_PLANT_OPEN_MIN,
} from "./constants.ts";
import { DEFAULT_WASH_HUB, dispatchWithHubs, hubDispatchMiles, type WashHub } from "./hubs.ts";
import { ocPilotDay, PILOT_VEHICLE } from "./fixtures/ocPilot.ts";
import { scheduleWashhqIntake, type IntakeAdmission, type IntakePickup } from "./intake.ts";
import type { RoutingStop } from "./types.ts";

export type ServiceMode = "scheduled" | "on_demand";

export interface ThroughputSettings {
  enabled: boolean;
  washBagsPerHour: number;
  dryBagsPerHour: number;
  foldBagsPerHour: number;
  plantOpenMin: number;
  plantCloseMin: number;
  intakeBags: number;
}

export interface ThroughputHour {
  hour: number;
  queueBags: number;
  processedBags: number;
}

export interface ReturnWindow {
  id: string;
  orderId: string | null;
  hubId: string;
  pickupDate: string;
  intakeDate: string;
  dueBackDate: string;
  windowStartMin: number;
  windowEndMin: number;
  mode: ServiceMode;
  bags: number;
  queueWaitHours: number;
  processHours: number;
  overflowDays: number;
}

export interface ThroughputDay {
  hubId: string;
  serviceDate: string;
  queueStartBags: number;
  admittedBags: number;
  processedBags: number;
  queueEndBags: number;
  dailyProcessBags: number;
  pacedIntakeBags: number;
  hours: ThroughputHour[];
}

export interface ThroughputPlan {
  enabled: boolean;
  hubId: string;
  settings: ThroughputSettings;
  day: ThroughputDay;
  admissions: IntakeAdmission[];
  returnWindows: ReturnWindow[];
  pacedIntakeBags: number;
  returnReadyByOrder: Record<string, string>;
}

export interface ModelThroughputInput {
  hub?: WashHub;
  serviceDate: string;
  pickups: IntakePickup[];
  queueBags?: number;
  settings?: Partial<ThroughputSettings> | null;
  mode?: ServiceMode;
  intakeBags?: number;
}

const DEFAULT_SETTINGS: ThroughputSettings = {
  enabled: false,
  washBagsPerHour: DEFAULT_WASH_BAGS_PER_HOUR,
  dryBagsPerHour: DEFAULT_DRY_BAGS_PER_HOUR,
  foldBagsPerHour: DEFAULT_FOLD_BAGS_PER_HOUR,
  plantOpenMin: WASH_PLANT_OPEN_MIN,
  plantCloseMin: WASH_PLANT_CLOSE_MIN,
  intakeBags: DEFAULT_INTAKE_BAGS,
};

function positive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function clockMin(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 24 * 60) return value;
  if (typeof value !== "string") return fallback;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return fallback;
  return hour * 60 + minute;
}

export function throughputSettingsFrom(value: unknown): ThroughputSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_SETTINGS };
  const row = value as Record<string, unknown>;
  return {
    enabled: row.enabled === true,
    washBagsPerHour: positive(row.wash_bags_per_hour ?? row.washBagsPerHour, DEFAULT_SETTINGS.washBagsPerHour),
    dryBagsPerHour: positive(row.dry_bags_per_hour ?? row.dryBagsPerHour, DEFAULT_SETTINGS.dryBagsPerHour),
    foldBagsPerHour: positive(row.fold_bags_per_hour ?? row.foldBagsPerHour, DEFAULT_SETTINGS.foldBagsPerHour),
    plantOpenMin: clockMin(row.plant_open ?? row.plantOpenMin, DEFAULT_SETTINGS.plantOpenMin),
    plantCloseMin: clockMin(row.plant_close ?? row.plantCloseMin, DEFAULT_SETTINGS.plantCloseMin),
    intakeBags: positive(row.intake_bags ?? row.intakeBags, DEFAULT_SETTINGS.intakeBags),
  };
}

export function bottleneckBagsPerHour(settings: ThroughputSettings): number {
  return Math.min(settings.washBagsPerHour, settings.dryBagsPerHour, settings.foldBagsPerHour);
}

export function plantHours(settings: ThroughputSettings): number {
  return Math.max(0, (settings.plantCloseMin - settings.plantOpenMin) / 60);
}

/** Bags the wash/dry/fold line can finish in one plant day. */
export function dailyProcessBags(settings: ThroughputSettings): number {
  return Math.floor(bottleneckBagsPerHour(settings) * plantHours(settings));
}

export function returnWindowBounds(mode: ServiceMode): { startMin: number; endMin: number } {
  return {
    startMin: WASH_PLANT_OPEN_MIN,
    endMin: mode === "on_demand" ? ON_DEMAND_SHIFT_END_MIN : SCHEDULED_SHIFT_END_MIN,
  };
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function laterDrivingDate(from: string, extraDays: number): string {
  let date = from;
  let left = extraDays;
  for (let i = 0; i < 30 && left > 0; i++) {
    date = addDays(date, 1);
    if (isDrivingDay(date)) left -= 1;
  }
  return date;
}

function simulateHours(
  settings: ThroughputSettings,
  queueStart: number,
  admitted: number,
): { hours: ThroughputHour[]; processed: number; queueEnd: number } {
  const rate = bottleneckBagsPerHour(settings);
  const hours: ThroughputHour[] = [];
  let queue = queueStart + admitted;
  let processed = 0;
  const startHour = Math.floor(settings.plantOpenMin / 60);
  const endHour = Math.ceil(settings.plantCloseMin / 60);
  for (let hour = startHour; hour < endHour; hour++) {
    const done = Math.min(queue, rate);
    queue -= done;
    processed += done;
    hours.push({ hour, queueBags: queue, processedBags: done });
  }
  return { hours, processed, queueEnd: queue };
}

function queueWaitHours(queueAhead: number, bags: number, rate: number): { wait: number; process: number } {
  if (rate <= 0) return { wait: 0, process: 0 };
  return {
    wait: Number((queueAhead / rate).toFixed(2)),
    process: Number((bags / rate).toFixed(2)),
  };
}

/**
 * Model one hub's intake queue and wash/dry/fold turnaround.
 * Dispatch uses `pacedIntakeBags` so pickups stay inside what the plant can
 * finish for the promised return window. A Friday intake still returns Monday.
 */
export function modelWashThroughput(input: ModelThroughputInput): ThroughputPlan {
  const hub = input.hub ?? DEFAULT_WASH_HUB;
  const settings = throughputSettingsFrom({
    enabled: input.settings?.enabled,
    washBagsPerHour: input.settings?.washBagsPerHour,
    dryBagsPerHour: input.settings?.dryBagsPerHour,
    foldBagsPerHour: input.settings?.foldBagsPerHour,
    plantOpenMin: input.settings?.plantOpenMin,
    plantCloseMin: input.settings?.plantCloseMin,
    intakeBags: input.intakeBags ?? input.settings?.intakeBags,
  });
  if (input.settings?.enabled != null) settings.enabled = input.settings.enabled;
  const mode = input.mode ?? "scheduled";
  const queueStart = Math.max(0, input.queueBags ?? 0);
  const processCap = dailyProcessBags(settings);
  const pacedIntakeBags = Math.max(0, Math.min(settings.intakeBags, processCap - queueStart));
  const schedule = scheduleWashhqIntake({
    pickups: input.pickups,
    intakeBags: settings.intakeBags,
  });
  const admittedToday = schedule.admissions
    .filter((row) => row.intakeDate === input.serviceDate)
    .reduce((sum, row) => sum + row.bags, 0);
  const sim = isDrivingDay(input.serviceDate)
    ? simulateHours(settings, queueStart, admittedToday)
    : { hours: [], processed: 0, queueEnd: queueStart + admittedToday };
  const bounds = returnWindowBounds(mode);
  const rate = bottleneckBagsPerHour(settings);
  const dayHours = plantHours(settings);
  let remainingToday = processCap;
  let queueAhead = queueStart;
  const returnWindows: ReturnWindow[] = [];
  const returnReadyByOrder: Record<string, string> = {};
  const admissions = schedule.admissions.slice().sort((a, b) => (
    a.intakeDate < b.intakeDate ? -1 : a.intakeDate > b.intakeDate ? 1 : byId(a.id, b.id)
  ));
  for (const row of admissions) {
    if (row.intakeDate !== input.serviceDate) {
      remainingToday = processCap;
      queueAhead = 0;
    }
    const timing = queueWaitHours(queueAhead, row.bags, rate);
    const hoursNeeded = timing.wait + timing.process;
    let due = returnDate(row.intakeDate);
    let overflowDays = row.overflowDays;
    const finishesToday = row.bags <= remainingToday && hoursNeeded <= dayHours;
    if (!finishesToday) {
      const extra = Math.max(1, Math.ceil(Math.max(hoursNeeded - dayHours, row.bags - remainingToday) / Math.max(processCap, 1)));
      due = laterDrivingDate(due, extra);
      overflowDays += extra;
    } else {
      remainingToday -= row.bags;
    }
    const window: ReturnWindow = {
      id: row.id,
      orderId: row.orderId,
      hubId: hub.id,
      pickupDate: row.pickupDate,
      intakeDate: row.intakeDate,
      dueBackDate: due,
      windowStartMin: bounds.startMin,
      windowEndMin: bounds.endMin,
      mode,
      bags: row.bags,
      queueWaitHours: timing.wait,
      processHours: timing.process,
      overflowDays,
    };
    returnWindows.push(window);
    returnReadyByOrder[row.id] = due;
    if (row.orderId) returnReadyByOrder[row.orderId] = due;
    if (row.stopId) returnReadyByOrder[row.stopId] = due;
    queueAhead += row.bags;
    if (row.intakeDate !== input.serviceDate) queueAhead = row.bags;
  }

  return {
    enabled: settings.enabled,
    hubId: hub.id,
    settings,
    day: {
      hubId: hub.id,
      serviceDate: input.serviceDate,
      queueStartBags: queueStart,
      admittedBags: admittedToday,
      processedBags: sim.processed,
      queueEndBags: sim.queueEnd,
      dailyProcessBags: processCap,
      pacedIntakeBags,
      hours: sim.hours,
    },
    admissions: schedule.admissions,
    returnWindows,
    pacedIntakeBags,
    returnReadyByOrder,
  };
}

export function pickupsFromStops(stops: RoutingStop[], serviceDate: string): IntakePickup[] {
  return stops.flatMap((stop) => {
    if (stop.kind !== "laundry_pickup") return [];
    return [{
      id: stop.id,
      pickupDate: serviceDate,
      bags: stop.units,
      orderId: stop.orderId,
      stopId: stop.id,
    }];
  });
}

export function pacedIntakeForDispatch(plan: ThroughputPlan, fallback: number): number {
  if (!plan.settings.enabled) return fallback;
  return plan.pacedIntakeBags;
}

/** Per-hub throughput. A missing hub setting uses the plant defaults. */
export function modelHubThroughput(input: {
  hubs: WashHub[];
  serviceDate: string;
  pickupsByHub: Record<string, IntakePickup[]>;
  queueByHub?: Record<string, number>;
  settings?: unknown;
  mode?: ServiceMode;
}): ThroughputPlan[] {
  const settings = throughputSettingsFrom(input.settings ?? null);
  return input.hubs.map((hub) => modelWashThroughput({
    hub,
    serviceDate: input.serviceDate,
    pickups: input.pickupsByHub[hub.id] ?? [],
    queueBags: input.queueByHub?.[hub.id] ?? 0,
    settings,
    mode: input.mode,
  }));
}

export function throughputEnabled(value: unknown): boolean {
  return throughputSettingsFrom(value).enabled;
}

export interface ThroughputBenchmark {
  fixture: true;
  serviceDate: string;
  ocPickupBags: number;
  pacedIntakeBags: number;
  queueEndBags: number;
  fridayReturnDate: string;
  singleHubMiles: number;
  twoHubMiles: number;
  twoHubMilesSaved: number;
}

/** OC fixture throughput and a second coast hub. Fixture numbers, not hosted stops. */
export function throughputBenchmark(): ThroughputBenchmark {
  const day = ocPilotDay();
  const pickups = pickupsFromStops(day.stops, day.serviceDate);
  const ocPickupBags = pickups.reduce((sum, row) => sum + row.bags, 0);
  const plan = modelWashThroughput({
    serviceDate: day.serviceDate,
    pickups,
    settings: { enabled: true },
  });
  const friday = modelWashThroughput({
    serviceDate: "2026-12-18",
    pickups: [{ id: "fri", pickupDate: "2026-12-18", bags: 8, orderId: "fri" }],
  });
  const drivers = ["drv-a", "drv-b"].map((driverId) => ({ driverId, vehicle: PILOT_VEHICLE }));
  const coast = {
    id: "washhq-coast",
    name: "WashHQ Coast",
    lat: 33.6184,
    lng: -117.9002,
    addressLine: "fixture coast hub",
    placeholder: true,
  };
  const single = dispatchWithHubs({
    serviceDate: day.serviceDate,
    stops: day.stops,
    drivers,
    hubs: [DEFAULT_WASH_HUB],
    multiHub: false,
  });
  const split = dispatchWithHubs({
    serviceDate: day.serviceDate,
    stops: day.stops,
    drivers,
    hubs: [DEFAULT_WASH_HUB, coast],
    multiHub: true,
  });
  const singleHubMiles = hubDispatchMiles(single);
  const twoHubMiles = hubDispatchMiles(split);
  return {
    fixture: true,
    serviceDate: day.serviceDate,
    ocPickupBags,
    pacedIntakeBags: plan.pacedIntakeBags,
    queueEndBags: plan.day.queueEndBags,
    fridayReturnDate: friday.returnWindows[0]?.dueBackDate ?? "",
    singleHubMiles,
    twoHubMiles,
    twoHubMilesSaved: Number((singleHubMiles - twoHubMiles).toFixed(2)),
  };
}
