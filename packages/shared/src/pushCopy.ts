/**
 * Customer and driver push copy (spec §2.3).
 * Titles are at most 32 characters. Bodies are at most 90. Plain text, no emoji.
 * The payments work adds charge.counted and charge.failed to PUSH_EVENTS.
 * charge.failed is already allowed through quiet hours.
 */

import { dayLabel, pacificCivil, pacificDate, type CivilTime } from "./dates.ts";
import { nextServiceDate } from "./serviceWeek.ts";

export const PUSH_TITLE_MAX = 32;
export const PUSH_BODY_MAX = 90;

/** 9:00 PM through 6:59 AM Pacific. 7:00 AM is a sending hour. */
export const QUIET_START_HOUR = 21;
export const QUIET_END_HOUR = 7;

/**
 * Events that send overnight. charge.failed is named here so the payments
 * PR can add its copy without opening the quiet-hours window by accident.
 */
export const QUIET_HOURS_ALLOW = ["charge.failed"] as const;

export type PushEvent =
  | "laundry.picked_up"
  | "laundry.at_washhq"
  | "laundry.out_for_return"
  | "laundry.delivered"
  | "laundry.driver_on_way"
  | "job.accepted"
  | "job.on_way"
  | "job.arrived"
  | "job.no_driver"
  | "job.expired"
  | "shop.on_way"
  | "shop.delivered"
  | "retail.out_for_delivery"
  | "retail.delivered"
  | "driver.stop_assigned"
  | "driver.offer";

export const PUSH_EVENTS: Record<PushEvent, { title: string; icon: string; quietHours: "defer" | "allow" }> = {
  "laundry.picked_up": { title: "Bags picked up", icon: "checkmark-circle", quietHours: "defer" },
  "laundry.at_washhq": { title: "Your bags are at WashHQ", icon: "business", quietHours: "defer" },
  "laundry.out_for_return": { title: "Out for return", icon: "car", quietHours: "defer" },
  "laundry.delivered": { title: "Delivered", icon: "home", quietHours: "defer" },
  // These say what's happening this minute, so none of them waits for morning.
  "laundry.driver_on_way": { title: "Your driver is on the way", icon: "car", quietHours: "allow" },
  "job.accepted": { title: "You have a driver", icon: "car", quietHours: "allow" },
  "job.on_way": { title: "Your driver is on the way", icon: "car", quietHours: "allow" },
  "job.arrived": { title: "Your driver is here", icon: "car", quietHours: "allow" },
  "job.no_driver": { title: "No drivers nearby yet", icon: "time", quietHours: "allow" },
  "job.expired": { title: "We couldn't find a driver", icon: "time", quietHours: "allow" },
  "shop.on_way": { title: "Your order is on the way", icon: "car", quietHours: "allow" },
  "shop.delivered": { title: "Delivered", icon: "home", quietHours: "allow" },
  "retail.out_for_delivery": { title: "Out for delivery", icon: "car", quietHours: "defer" },
  "retail.delivered": { title: "Delivered", icon: "home", quietHours: "defer" },
  "driver.stop_assigned": { title: "New stop assigned", icon: "map", quietHours: "defer" },
  // Only drivers who are online get one, at any hour.
  "driver.offer": { title: "New trip", icon: "flash", quietHours: "allow" },
};

/** The only updates a person can turn off. 0130 keeps the same list, and checks the last three itself. Each still goes in the in-app list. */
export const MUTABLE_EVENTS = ["laundry.picked_up", "laundry.at_washhq", "laundry.out_for_return", "laundry.delivered", "laundry.driver_on_way", "job.accepted", "job.on_way", "shop.on_way", "shop.delivered", "order.confirmed", "order.bought", "laundry.ready"] as const;
/** Steps of a customer's own order. They belong in the app's list even when no phone can get a push. */
export const isOrderUpdate = (event: string | null): boolean => event !== null && /^(laundry|shop|retail)\./.test(event);
export type MutableEvent = (typeof MUTABLE_EVENTS)[number];

/** Whether this person turned this update off. Anything not on the list above is never muted, whatever is saved. */
export function isMuted(event: string, muted: unknown): boolean {
  return (MUTABLE_EVENTS as readonly string[]).includes(event) && Array.isArray(muted) && muted.includes(event);
}

export interface PushFacts {
  bagCount?: number | null;
  /** Full name. Only the first word is used, and placeholders are dropped. */
  driverName?: string | null;
  /** A real arrival window, such as "4–6 PM". Absent means there is no window. */
  arrivalWindow?: string | null;
  kind?: string | null;
  customerName?: string | null;
  /** Calendar date YYYY-MM-DD. */
  serviceDate?: string | null;
  /** What the trip pays, before tips. */
  payCents?: number | null;
  tripMinutes?: number | null;
  /** "Blue Honda Fit", so they know which car. */
  vehicle?: string | null;
}

/** Buttons under a notification, and where each goes. The app registers the same names. */
export const PUSH_BUTTONS = {
  order_done: [{ id: "rate", title: "Rate and tip" }, { id: "report", title: "Report a problem" }],
} as const;
export type PushCategory = keyof typeof PUSH_BUTTONS;

export interface PushExtras { category: PushCategory | null; actions: Record<string, string>; urgent: boolean; /** Seconds before it's too late to be worth showing. */ ttl: number | null }

/** What goes with the words. Someone waiting outside gets through a Focus. Nothing else does. */
export function pushExtras(event: string, url: string | null): PushExtras {
  const order = /^\/orders\/([0-9a-f-]{36})$/i.exec(url ?? "")?.[1];
  const done = event === "laundry.delivered" && order;
  return { category: done ? "order_done" : null, actions: done ? { rate: `/rate/${order}`, report: `/report/${order}` } : {}, urgent: event === "job.arrived", ttl: /^job\.|\.driver_on_way$|^shop\.on_way$/.test(event) ? 900 : null };
}

export interface PushMessage {
  title: string;
  body: string;
  icon: string;
}

const PLACEHOLDER_NAMES = new Set(["your driver", "customer"]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const EMOJI = /\p{Extended_Pictographic}/u;

export function pushTextLength(value: string): number {
  return Array.from(value).length;
}

export function withinPushLimits(message: { title: string; body: string }): boolean {
  return (
    pushTextLength(message.title) <= PUSH_TITLE_MAX &&
    pushTextLength(message.body) <= PUSH_BODY_MAX &&
    message.title.length > 0 &&
    message.body.length > 0 &&
    !EMOJI.test(message.title) &&
    !EMOJI.test(message.body)
  );
}

function cleanClause(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || EMOJI.test(trimmed)) return null;
  return trimmed;
}

function bagCountOf(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) return null;
  return value;
}

function firstNameOf(value: string | null | undefined): string | null {
  const cleaned = cleanClause(value);
  if (!cleaned || PLACEHOLDER_NAMES.has(cleaned.toLowerCase())) return null;
  const first = cleaned.split(/\s+/)[0];
  if (!first) return null;
  return first;
}

export function serviceLabel(isoDate: string | null | undefined): string | null {
  const cleaned = cleanClause(isoDate);
  if (!cleaned) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const name = MONTHS[month - 1];
  if (!name) return null;
  return `${name} ${day}`;
}

function bagsHeaded(count: number | null): string {
  if (count == null) return "Bags are headed to WashHQ.";
  if (count === 1) return "1 bag is headed to WashHQ.";
  return `${count} bags are headed to WashHQ.`;
}

function bagsAtDoor(count: number | null): string {
  if (count == null) return "Your bags are at your front door.";
  if (count === 1) return "Your 1 bag is at your front door.";
  return `Your ${count} bags are at your front door.`;
}

function stopKindLabel(kind: string | null | undefined): string | null {
  switch (kind) {
    case "laundry_pickup":
      return "Laundry pickup";
    case "laundry_return":
      return "Laundry return";
    case "retail_store_pickup":
      return "Retail store pickup";
    case "retail_dropoff":
      return "Retail drop-off";
    default:
      return null;
  }
}

/** Lock screen copy. Never includes the customer's full name. */
function assignmentBody(facts: PushFacts): string {
  const kind = stopKindLabel(facts.kind) ?? "New stop";
  const when = serviceLabel(facts.serviceDate);
  const body = when ? `${kind} on ${when}.` : `${kind}.`;
  if (pushTextLength(body) <= PUSH_BODY_MAX) return body;
  return `${kind}.`;
}

function outForReturnBody(facts: PushFacts): string {
  const fallback = "Your bags are on the way back.";
  const window = cleanClause(facts.arrivalWindow);
  if (!window) return fallback;
  const name = firstNameOf(facts.driverName);
  if (name) {
    const named = `${name} arrives ${window}.`;
    if (pushTextLength(named) <= PUSH_BODY_MAX) return named;
  }
  const unnamed = `Arrives ${window}.`;
  if (pushTextLength(unnamed) <= PUSH_BODY_MAX) return unnamed;
  return fallback;
}

/** The first name, or the plain sentence. */
function named(facts: PushFacts, withName: (name: string) => string, without: string): string {
  const name = firstNameOf(facts.driverName);
  const text = name ? withName(name) : without;
  return pushTextLength(text) <= PUSH_BODY_MAX ? text : without;
}

/** No name and no place. This shows on a lock screen. */
function offerBody(facts: PushFacts): string {
  const minutes = facts.tripMinutes;
  const about = typeof minutes === "number" && minutes > 0 ? `About ${Math.round(minutes)} min. ` : "";
  return `${about}Open to answer.`;
}

/** Renders one event. Unknown events return null so the caller can keep a supplied title and body. */
export function renderPush(event: string, facts: PushFacts = {}): PushMessage | null {
  if (!(event in PUSH_EVENTS)) return null;
  const spec = PUSH_EVENTS[event as PushEvent];
  const count = bagCountOf(facts.bagCount);
  let body: string;
  switch (event as PushEvent) {
    case "laundry.picked_up":
      body = bagsHeaded(count);
      break;
    case "laundry.at_washhq":
      body = "We'll count them and send your receipt.";
      break;
    case "laundry.out_for_return":
      body = outForReturnBody(facts);
      break;
    case "laundry.delivered":
      body = bagsAtDoor(count);
      break;
    case "retail.out_for_delivery":
      body = "Your order is on the way.";
      break;
    case "retail.delivered":
      body = "Your order was dropped off.";
      break;
    case "laundry.driver_on_way": {
      const window = cleanClause(facts.arrivalWindow);
      body = window ? named(facts, (n) => `${n} arrives ${window}. Have your bags ready.`, `They arrive ${window}. Have your bags ready.`) : "Have your bags ready.";
      break;
    }
    case "job.accepted": {
      const car = cleanClause(facts.vehicle);
      body = named(facts, (n) => (car ? `${n} is coming in a ${car}.` : `${n} is getting ready to leave.`), "We'll tell you when they leave.");
      break;
    }
    case "job.on_way":
      body = named(facts, (n) => `${n} is coming for your bags. Have them ready.`, "Have your bags ready.");
      break;
    case "job.arrived":
      body = named(facts, (n) => `${n} is outside for your bags.`, "They're outside for your bags.");
      break;
    case "job.no_driver":
      body = "Keep looking, or schedule a pickup instead. You haven't been charged.";
      break;
    case "job.expired":
      body = "You weren't charged. You can schedule a pickup instead.";
      break;
    case "shop.on_way":
      body = named(facts, (n) => `${n} is bringing it to you.`, "Open to follow it.");
      break;
    case "shop.delivered":
      body = "It's at your door.";
      break;
    case "driver.stop_assigned":
      body = assignmentBody(facts);
      break;
    case "driver.offer": {
      const pay = facts.payCents;
      const title = typeof pay === "number" && pay > 0 ? `${spec.title}: $${(pay / 100).toFixed(2)}` : spec.title;
      return { title, body: offerBody(facts), icon: spec.icon };
    }
  }
  return { title: spec.title, body, icon: spec.icon };
}

export function defersForQuietHours(event: string): boolean {
  if ((QUIET_HOURS_ALLOW as readonly string[]).includes(event)) return false;
  if (event in PUSH_EVENTS && PUSH_EVENTS[event as PushEvent].quietHours === "allow") return false;
  return true;
}


function civilToUtc(civil: CivilTime): Date {
  const utcGuess = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, civil.second);
  const seen = pacificCivil(new Date(utcGuess));
  const seenUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second);
  const wanted = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute, civil.second);
  return new Date(utcGuess - (seenUtc - wanted));
}

export function isQuietHours(now: Date): boolean {
  const { hour } = pacificCivil(now);
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

function nextSevenAmPacific(now: Date): Date {
  const civil = pacificCivil(now);
  const base = new Date(Date.UTC(civil.year, civil.month - 1, civil.day));
  if (civil.hour >= QUIET_START_HOUR) base.setUTCDate(base.getUTCDate() + 1);
  return civilToUtc({
    year: base.getUTCFullYear(),
    month: base.getUTCMonth() + 1,
    day: base.getUTCDate(),
    hour: QUIET_END_HOUR,
    minute: 0,
    second: 0,
  });
}

/** When this event may be sent. Quiet-hours events wait until 7:00 AM Pacific. */
export function nextPushAt(now: Date, event: string): Date {
  if (!defersForQuietHours(event) || !isQuietHours(now)) return new Date(now.getTime());
  return nextSevenAmPacific(now);
}

/**
 * Customer push copy for laundry charges.
 * Status and assignment copy can live beside these exports; keep the names stable.
 */

export interface PushCopy {
  title: string;
  body: string;
}

const CARD_BRANDS: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "Amex",
  american_express: "Amex",
  discover: "Discover",
  diners: "Diners",
  jcb: "JCB",
  unionpay: "UnionPay",
};

/** Stripe's lowercase brand, shown the way the card network writes it. */
export function displayCardBrand(brand: string): string {
  const key = brand.trim().toLowerCase();
  if (!key || key === "card") return "";
  const known = CARD_BRANDS[key];
  if (known) return known;
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/** `{brand} ••{last4}` with no space before the last four. */
export function cardBullets(brand: string, last4: string): string | null {
  const label = displayCardBrand(brand);
  if (!label || !/^\d{4}$/.test(last4)) return null;
  return `${label} ••${last4}`;
}

/** The next driving day after pickup, in Pacific time. `Tue, Jun 2`. A Friday pickup is back Monday. */
export function laundryReturnLabel(scheduledForIso: string): string {
  const back = nextServiceDate(pacificDate(scheduledForIso));
  return back ? dayLabel(back) : "";
}

/**
 * Counted-charge push.
 * Matching count: "{amount} charged to {brand} ••{last4}. Back {date}."
 * A different count: "You booked {m}. {amount} charged to {brand} ••{last4}. See photos."
 * An unknown card reads "your card" and an unknown date is left out. The charge is
 * real either way, so the customer is always told. Null only without a count or an amount.
 */
export function countedBagsPush(input: {
  bagCount: number;
  bookedBagCount: number | null;
  amount: string;
  brand: string;
  last4: string;
  returnDate: string;
}): PushCopy | null {
  if (!Number.isInteger(input.bagCount) || input.bagCount < 1) return null;
  if (!input.amount.startsWith("$")) return null;
  const card = cardBullets(input.brand, input.last4) ?? "your card";
  const noun = input.bagCount === 1 ? "bag" : "bags";
  const title = `WashHQ counted ${input.bagCount} ${noun}`;
  const booked = input.bookedBagCount;
  if (booked != null && Number.isInteger(booked) && booked > 0 && booked !== input.bagCount) {
    return {
      title,
      body: `You booked ${booked}. ${input.amount} charged to ${card}. See photos.`,
    };
  }
  const when = input.returnDate.trim();
  const charged = `${input.amount} charged to ${card}.`;
  return { title, body: when ? `${charged} Back ${when}.` : charged };
}

/** Charge-failed push. An unknown card reads "your card". */
export function paymentNeededPush(input: {
  brand: string;
  last4: string;
  amount: string;
}): PushCopy | null {
  if (!input.amount.startsWith("$")) return null;
  const card = cardBullets(input.brand, input.last4) ?? "your card";
  return {
    title: "Payment needed",
    body: `We couldn't charge ${card} for ${input.amount}. Update your card.`,
  };
}
