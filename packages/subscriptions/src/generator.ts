import { addDays } from "@rapidual/shared";
import {
  addCadence,
  closedDateSet,
  daysBetween,
  firstWeekdayOnOrAfter,
  isPickupDay,
  pickupDayOnOrAfter,
  returnDateForPickup,
  todayPacific,
} from "./calendar.ts";
import { isPausedOn } from "./plans.ts";
import {
  DEFAULT_HORIZON_DAYS,
  type B2BAccount,
  type B2BLocation,
  type LaundrySubscription,
  type RecurringOccurrence,
  type SubscriptionSkip,
} from "./types.ts";

export interface GeneratorInput {
  fromDate?: string;
  horizonDays?: number;
  closedDates?: readonly string[];
  subscriptions: readonly LaundrySubscription[];
  skips: readonly SubscriptionSkip[];
  accounts: readonly B2BAccount[];
  locations: readonly B2BLocation[];
  existing?: readonly RecurringOccurrence[];
}

function occurrenceKey(source: RecurringOccurrence["source"], sourceId: string, pickupOn: string): string {
  return `${source}:${sourceId}:${pickupOn}`;
}

function cadenceDates(
  anchorDate: string,
  weekday: number,
  cadence: LaundrySubscription["cadence"],
  fromDate: string,
  untilDate: string,
  closed: ReadonlySet<string>,
): string[] {
  const dates: string[] = [];
  const seen = new Set<string>();
  let intended = firstWeekdayOnOrAfter(anchorDate, weekday);
  if (!intended) return dates;
  // Keep cadence on the preferred weekday. A holiday rolls that one pickup only.
  while (intended < fromDate) {
    const stepped = addCadence(intended, cadence);
    if (!stepped || stepped <= intended) break;
    intended = stepped;
  }
  while (intended && intended <= untilDate) {
    const pickupOn = pickupDayOnOrAfter(intended, closed);
    if (pickupOn && pickupOn >= fromDate && pickupOn <= untilDate && isPickupDay(pickupOn, closed) && !seen.has(pickupOn)) {
      seen.add(pickupOn);
      dates.push(pickupOn);
    }
    const stepped = addCadence(intended, cadence);
    if (!stepped || stepped <= intended) break;
    intended = stepped;
    if (daysBetween(fromDate, intended) > 400) break;
  }
  return dates;
}

function draft(partial: Omit<RecurringOccurrence, "id" | "status" | "idempotencyKey" | "returnOn"> & { returnOn?: string }): RecurringOccurrence | null {
  const returnOn = partial.returnOn ?? returnDateForPickup(partial.pickupOn);
  if (!returnOn) return null;
  const idempotencyKey = occurrenceKey(partial.source, partial.sourceId, partial.pickupOn);
  return {
    ...partial,
    id: idempotencyKey,
    returnOn,
    status: "draft",
    idempotencyKey,
  };
}

/**
 * Idempotent horizon generator. Existing keys are kept. Pauses, skips, weekends,
 * and closed dates produce no new draft.
 */
export function generateOccurrences(input: GeneratorInput): RecurringOccurrence[] {
  const fromDate = input.fromDate ?? todayPacific();
  const horizonDays = Math.max(1, Math.floor(input.horizonDays ?? DEFAULT_HORIZON_DAYS));
  const untilDate = addDays(fromDate, horizonDays);
  const closed = closedDateSet(input.closedDates);
  const skipSet = new Set(input.skips.map((skip) => `${skip.subscriptionId}:${skip.pickupOn}`));
  const existing = new Map((input.existing ?? []).map((row) => [row.idempotencyKey, row]));
  const out: RecurringOccurrence[] = [...existing.values()];

  for (const subscription of input.subscriptions) {
    if (subscription.status === "canceled") continue;
    const dates = cadenceDates(
      subscription.anchorDate,
      subscription.pickupWeekday,
      subscription.cadence,
      fromDate,
      untilDate,
      closed,
    );
    for (const pickupOn of dates) {
      if (isPausedOn(subscription, pickupOn)) continue;
      if (skipSet.has(`${subscription.id}:${pickupOn}`)) continue;
      const key = occurrenceKey("consumer", subscription.id, pickupOn);
      if (existing.has(key)) continue;
      const row = draft({
        source: "consumer",
        sourceId: subscription.id,
        locationId: null,
        ownerUserId: subscription.userId,
        pickupOn,
        windowId: subscription.windowId,
        bags: subscription.bagsPerPickup,
      });
      if (row) {
        existing.set(key, row);
        out.push(row);
      }
    }
  }

  const accounts = new Map(input.accounts.map((account) => [account.id, account]));
  for (const location of input.locations) {
    if (!location.active) continue;
    const account = accounts.get(location.accountId);
    if (!account || account.status !== "active") continue;
    const dates = cadenceDates(
      location.anchorDate,
      location.pickupWeekday,
      location.cadence,
      fromDate,
      untilDate,
      closed,
    );
    for (const pickupOn of dates) {
      const key = occurrenceKey("b2b", location.id, pickupOn);
      if (existing.has(key)) continue;
      const row = draft({
        source: "b2b",
        sourceId: location.id,
        locationId: location.id,
        ownerUserId: account.ownerUserId,
        pickupOn,
        windowId: location.windowId,
        bags: location.bagsPerPickup,
      });
      if (row) {
        existing.set(key, row);
        out.push(row);
      }
    }
  }

  return out.sort((a, b) => a.pickupOn.localeCompare(b.pickupOn) || a.idempotencyKey.localeCompare(b.idempotencyKey));
}

export function nextConsumerPickup(
  subscription: LaundrySubscription,
  skips: readonly SubscriptionSkip[],
  fromDate = todayPacific(),
  closedDates: readonly string[] = [],
): string | null {
  const generated = generateOccurrences({
    fromDate,
    horizonDays: 42,
    closedDates,
    subscriptions: [subscription],
    skips,
    accounts: [],
    locations: [],
  });
  return generated.find((row) => row.sourceId === subscription.id)?.pickupOn ?? null;
}
