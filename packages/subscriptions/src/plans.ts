import { isInServiceArea } from "@rapidual/shared";
import { canSkipPickup, firstWeekdayOnOrAfter, isPickupWindowId, nextWeekdayOnOrAfter, todayPacific, weekdayAllowed } from "./calendar.ts";
import { canAccessSubscription, canManageBilling } from "./household.ts";
import {
  err,
  ok,
  type Cadence,
  type EngineOutcome,
  type LaundrySubscription,
  type PickupWindowId,
  type PlanDiscount,
  type SubscriptionSkip,
} from "./types.ts";

export interface CreatePlanInput {
  id: string;
  userId: string;
  cadence: Cadence;
  pickupWeekday: number;
  windowId: PickupWindowId;
  bagsPerPickup: number;
  addressId: string;
  zip: string;
  discount?: PlanDiscount;
  anchorDate?: string;
  today?: string;
}

function validCadence(value: string): value is Cadence {
  return value === "weekly" || value === "biweekly";
}

export function createConsumerPlan(input: CreatePlanInput): EngineOutcome<LaundrySubscription> {
  if (!validCadence(input.cadence)) return err("invalid_cadence", "Choose weekly or bi-weekly.");
  if (!weekdayAllowed(input.pickupWeekday)) return err("invalid_weekday", "Scheduled pickups run Monday to Friday.");
  if (!isPickupWindowId(input.windowId)) return err("invalid_window", "Choose a pickup window between 8 AM and 6 PM.");
  const bags = Math.floor(input.bagsPerPickup);
  if (bags < 1 || bags > 20) return err("invalid_bags", "Bag count must be between 1 and 20.");
  if (!isInServiceArea(input.zip)) return err("out_of_area", "That ZIP is outside the Orange County service area.");
  const today = input.today ?? todayPacific();
  const anchor = input.anchorDate ?? firstWeekdayOnOrAfter(today, input.pickupWeekday);
  if (!anchor) return err("no_anchor", "Could not find a first pickup day.");
  return ok({
    id: input.id,
    userId: input.userId,
    status: "active",
    cadence: input.cadence,
    pickupWeekday: input.pickupWeekday,
    windowId: input.windowId,
    bagsPerPickup: bags,
    addressId: input.addressId,
    zip: input.zip,
    discount: input.discount ?? {},
    pausedUntil: null,
    anchorDate: anchor,
    members: [{ userId: input.userId, role: "owner" }],
  });
}

export function pauseSubscription(
  subscription: LaundrySubscription,
  actorId: string,
  pausedUntil: string | null = null,
): EngineOutcome<LaundrySubscription> {
  if (!canManageBilling(subscription, actorId)) return err("forbidden", "Only the household owner can pause this plan.");
  if (subscription.status === "canceled") return err("canceled", "A canceled plan cannot be paused.");
  return ok({ ...subscription, status: "paused", pausedUntil });
}

export function resumeSubscription(
  subscription: LaundrySubscription,
  actorId: string,
): EngineOutcome<LaundrySubscription> {
  if (!canManageBilling(subscription, actorId)) return err("forbidden", "Only the household owner can resume this plan.");
  if (subscription.status === "canceled") return err("canceled", "A canceled plan cannot be resumed.");
  return ok({ ...subscription, status: "active", pausedUntil: null });
}

export function cancelSubscription(
  subscription: LaundrySubscription,
  actorId: string,
): EngineOutcome<LaundrySubscription> {
  if (!canManageBilling(subscription, actorId)) return err("forbidden", "Only the household owner can cancel this plan.");
  return ok({ ...subscription, status: "canceled", pausedUntil: null });
}

export function changePickupPreference(
  subscription: LaundrySubscription,
  actorId: string,
  pickupWeekday: number,
  windowId: PickupWindowId,
  today = todayPacific(),
): EngineOutcome<LaundrySubscription> {
  if (!canAccessSubscription(subscription, actorId)) return err("forbidden", "You cannot change this plan.");
  if (subscription.status === "canceled") return err("canceled", "A canceled plan cannot be changed.");
  if (!weekdayAllowed(pickupWeekday)) return err("invalid_weekday", "Scheduled pickups run Monday to Friday.");
  if (!isPickupWindowId(windowId)) return err("invalid_window", "Choose a pickup window between 8 AM and 6 PM.");
  const anchor = nextWeekdayOnOrAfter(today, pickupWeekday);
  if (!anchor) return err("no_anchor", "Could not find a pickup day.");
  return ok({ ...subscription, pickupWeekday, windowId, anchorDate: anchor });
}

export function skipNextPickup(
  subscription: LaundrySubscription,
  actorId: string,
  nextPickupOn: string,
  existing: readonly SubscriptionSkip[],
  now: Date = new Date(),
): EngineOutcome<SubscriptionSkip> {
  if (!canAccessSubscription(subscription, actorId)) return err("forbidden", "You cannot skip this pickup.");
  if (subscription.status === "paused") return err("paused", "Resume the plan before skipping a week.");
  if (subscription.status !== "active") return err("inactive", "Only an active plan can skip a pickup.");
  if (existing.some((skip) => skip.subscriptionId === subscription.id && skip.pickupOn === nextPickupOn)) {
    return ok({ subscriptionId: subscription.id, pickupOn: nextPickupOn });
  }
  if (!canSkipPickup(nextPickupOn, now)) {
    return err("cutoff", "Skip closes at 6 PM Pacific the day before pickup.");
  }
  return ok({ subscriptionId: subscription.id, pickupOn: nextPickupOn });
}

export function isPausedOn(subscription: LaundrySubscription, isoDate: string): boolean {
  if (subscription.status !== "paused") return false;
  if (!subscription.pausedUntil) return true;
  return isoDate < subscription.pausedUntil;
}
