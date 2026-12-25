import { addDays, isDrivingDay, returnDate } from "./calendar.ts";
import { DEFAULT_INTAKE_BAGS } from "./constants.ts";
import type { DueBackItem, PlannedStop, RoutePlan, RoutingStop } from "./types.ts";

export interface IntakePickup {
  id: string;
  pickupDate: string;
  bags: number;
  orderId?: string;
  stopId?: string;
}

export interface IntakeAdmission {
  id: string;
  orderId: string | null;
  stopId: string | null;
  pickupDate: string;
  intakeDate: string;
  dueBackDate: string;
  bags: number;
  /** Driving days this order waited after its pickup day. Zero when admitted the same day. */
  overflowDays: number;
}

export interface IntakeHeld {
  id: string;
  orderId: string | null;
  pickupDate: string;
  bags: number;
  reason: string;
}

export interface IntakeDay {
  intakeDate: string;
  capacityBags: number;
  usedBags: number;
  remainingBags: number;
  admittedIds: string[];
}

export interface DueBackGroup {
  dueBackDate: string;
  ids: string[];
  bags: number;
}

export interface IntakeSchedule {
  intakeBags: number;
  days: IntakeDay[];
  admissions: IntakeAdmission[];
  held: IntakeHeld[];
  waiting: IntakeHeld[];
  dueBack: DueBackGroup[];
}

export interface ScheduleIntakeInput {
  pickups: IntakePickup[];
  intakeBags?: number;
  /** Last calendar day the scheduler will try to admit. Default: 60 days after the last pickup. */
  horizonEnd?: string;
}

function byId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function admissionKey(row: { orderId?: string | null; id: string }): string {
  return row.orderId ?? row.id;
}

/** First driving day on or after this date. Closed days and weekends skip forward. */
export function nextIntakeDate(isoDate: string): string {
  let date = isoDate;
  for (let i = 0; i < 14; i++) {
    if (isDrivingDay(date)) return date;
    date = addDays(date, 1);
  }
  return date;
}

function drivingDaysBetween(from: string, to: string): number {
  if (to <= from) return 0;
  let count = 0;
  let date = addDays(from, 1);
  for (let i = 0; i < 60 && date <= to; i++) {
    if (isDrivingDay(date)) count += 1;
    date = addDays(date, 1);
  }
  return count;
}

/**
 * Admit laundry into WashHQ against the daily bag cap.
 * Whole orders stay together. Overflow waits for the next driving day, which moves the due-back date.
 * A Friday intake returns Monday. Closed days are not intake days.
 */
export function scheduleWashhqIntake(input: ScheduleIntakeInput): IntakeSchedule {
  const intakeBags = input.intakeBags ?? DEFAULT_INTAKE_BAGS;
  const held: IntakeHeld[] = [];
  const queue: IntakePickup[] = [];
  for (const pickup of input.pickups) {
    const bags = pickup.bags;
    if (!Number.isFinite(bags) || bags <= 0) {
      held.push({
        id: pickup.id,
        orderId: pickup.orderId ?? null,
        pickupDate: pickup.pickupDate,
        bags: 0,
        reason: "bag count missing",
      });
      continue;
    }
    if (bags > intakeBags) {
      held.push({
        id: pickup.id,
        orderId: pickup.orderId ?? null,
        pickupDate: pickup.pickupDate,
        bags,
        reason: "order exceeds WashHQ intake",
      });
      continue;
    }
    queue.push({ ...pickup, bags });
  }
  queue.sort((a, b) => (a.pickupDate < b.pickupDate ? -1 : a.pickupDate > b.pickupDate ? 1 : byId(a.id, b.id)));

  const admissions: IntakeAdmission[] = [];
  const days: IntakeDay[] = [];
  if (queue.length === 0) {
    return { intakeBags, days, admissions, held, waiting: [], dueBack: [] };
  }

  const firstPickup = queue[0]!.pickupDate;
  const lastPickup = queue[queue.length - 1]!.pickupDate;
  const start = nextIntakeDate(firstPickup);
  const horizonEnd = input.horizonEnd ?? addDays(lastPickup, 60);
  let waiting = queue.slice();
  let date = start;
  for (let i = 0; i < 90 && waiting.length > 0 && date <= horizonEnd; i++) {
    if (!isDrivingDay(date)) {
      date = addDays(date, 1);
      continue;
    }
    const ready = waiting.filter((row) => nextIntakeDate(row.pickupDate) <= date);
    const later = waiting.filter((row) => nextIntakeDate(row.pickupDate) > date);
    const admittedIds: string[] = [];
    const leftover: IntakePickup[] = [];
    let used = 0;
    for (const row of ready) {
      if (used + row.bags > intakeBags) {
        leftover.push(row);
        continue;
      }
      used += row.bags;
      admittedIds.push(row.id);
      const intakeDate = date;
      admissions.push({
        id: row.id,
        orderId: row.orderId ?? null,
        stopId: row.stopId ?? null,
        pickupDate: row.pickupDate,
        intakeDate,
        dueBackDate: returnDate(intakeDate),
        bags: row.bags,
        overflowDays: drivingDaysBetween(nextIntakeDate(row.pickupDate), intakeDate),
      });
    }
    days.push({
      intakeDate: date,
      capacityBags: intakeBags,
      usedBags: used,
      remainingBags: intakeBags - used,
      admittedIds,
    });
    waiting = leftover.concat(later);
    date = addDays(date, 1);
  }

  const stillWaiting: IntakeHeld[] = waiting.map((row) => ({
    id: row.id,
    orderId: row.orderId ?? null,
    pickupDate: row.pickupDate,
    bags: row.bags,
    reason: "WashHQ intake",
  }));

  const grouped = new Map<string, DueBackGroup>();
  for (const row of admissions) {
    const group = grouped.get(row.dueBackDate) ?? { dueBackDate: row.dueBackDate, ids: [], bags: 0 };
    group.ids.push(row.id);
    group.bags += row.bags;
    grouped.set(row.dueBackDate, group);
  }
  const dueBack = [...grouped.values()]
    .map((group) => ({ ...group, ids: group.ids.slice().sort(byId) }))
    .sort((a, b) => (a.dueBackDate < b.dueBackDate ? -1 : a.dueBackDate > b.dueBackDate ? 1 : 0));

  return { intakeBags, days, admissions, held, waiting: stillWaiting, dueBack };
}

export function admissionsByOrder(admissions: IntakeAdmission[]): Map<string, IntakeAdmission> {
  const map = new Map<string, IntakeAdmission>();
  for (const row of admissions) {
    map.set(admissionKey(row), row);
    map.set(row.id, row);
  }
  return map;
}

export function dueBackDateFor(
  stop: RoutingStop,
  admissions?: Map<string, IntakeAdmission>,
): string | null {
  if (stop.kind !== "laundry_return") return null;
  const found = admissions?.get(stop.orderId ?? "") ?? admissions?.get(stop.id);
  if (found) return found.dueBackDate;
  if (stop.pickupDate) return returnDate(stop.pickupDate);
  return null;
}

function compareDueBack(a: { dueBackDate: string | null; id: string }, b: { dueBackDate: string | null; id: string }): number {
  if (a.dueBackDate && b.dueBackDate && a.dueBackDate !== b.dueBackDate) {
    return a.dueBackDate < b.dueBackDate ? -1 : 1;
  }
  if (a.dueBackDate && !b.dueBackDate) return -1;
  if (!a.dueBackDate && b.dueBackDate) return 1;
  return byId(a.id, b.id);
}

/** Due-back order for the laundry returns on one driver plan. Earlier due dates come first. */
export function dueBackOrderFor(
  plan: Pick<RoutePlan, "serviceDate" | "sequence">,
  stops: RoutingStop[],
  admissions?: Map<string, IntakeAdmission>,
): DueBackItem[] {
  const byStop = new Map(stops.map((stop) => [stop.id, stop]));
  const seqById = new Map(plan.sequence.map((stop) => [stop.id, stop.seq]));
  const returns = plan.sequence
    .filter((stop) => stop.kind === "laundry_return")
    .map((planned) => {
      const stop = byStop.get(planned.id);
      const dueBackDate = stop ? dueBackDateFor(stop, admissions) : planned.dueBackDate ?? null;
      return {
        id: planned.id,
        orderId: stop?.orderId ?? null,
        dueBackDate,
        seq: seqById.get(planned.id) ?? planned.seq,
        overdue: dueBackDate != null && dueBackDate < plan.serviceDate,
      };
    })
    .sort(compareDueBack);
  return returns.map((row, index) => ({ ...row, rank: index + 1 }));
}

function decorateStop(stop: PlannedStop, order: DueBackItem[]): PlannedStop {
  if (stop.kind !== "laundry_return") {
    return { ...stop, dueBackDate: null, dueBackRank: null };
  }
  const row = order.find((item) => item.id === stop.id);
  return {
    ...stop,
    dueBackDate: row?.dueBackDate ?? null,
    dueBackRank: row?.rank ?? null,
  };
}

/** Surface due-back dates and rank on a driver plan. Does not change the driven sequence. */
export function withDueBack(
  plan: RoutePlan,
  stops: RoutingStop[],
  admissions?: IntakeAdmission[] | Map<string, IntakeAdmission>,
): RoutePlan {
  const map = admissions instanceof Map ? admissions : admissions ? admissionsByOrder(admissions) : undefined;
  const dueBackOrder = dueBackOrderFor(plan, stops, map);
  return {
    ...plan,
    sequence: plan.sequence.map((stop) => decorateStop(stop, dueBackOrder)),
    dueBackOrder,
  };
}

/** Fill laundry-return pickupDate from the matching pickup stop's service date. A date already on the stop is kept. */
export function attachPickupDates(
  stops: RoutingStop[],
  pickupDateByOrder: Map<string, string>,
): RoutingStop[] {
  return stops.map((stop) => {
    if (stop.kind !== "laundry_return" || stop.pickupDate || !stop.orderId) return stop;
    const pickupDate = pickupDateByOrder.get(stop.orderId);
    if (!pickupDate) return stop;
    return { ...stop, pickupDate };
  });
}
