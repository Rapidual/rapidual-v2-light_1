/**
 * Customer and driver push copy (spec §2.3).
 * Titles are at most 32 characters. Bodies are at most 90. Plain text, no emoji.
 * The payments work adds charge.counted and charge.failed to PUSH_EVENTS.
 * charge.failed is already allowed through quiet hours.
 */

export const PUSH_TITLE_MAX = 32;
export const PUSH_BODY_MAX = 90;

/** 9:00 PM through 6:59 AM Pacific. 7:00 AM is a sending hour. */
export const QUIET_START_HOUR = 21;
export const QUIET_END_HOUR = 7;

const PACIFIC = "America/Los_Angeles";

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
  | "retail.out_for_delivery"
  | "retail.delivered"
  | "driver.stop_assigned";

export const PUSH_EVENTS: Record<PushEvent, { title: string; icon: string; quietHours: "defer" | "allow" }> = {
  "laundry.picked_up": { title: "Bags picked up", icon: "checkmark-circle", quietHours: "defer" },
  "laundry.at_washhq": { title: "Your bags are at WashHQ", icon: "business", quietHours: "defer" },
  "laundry.out_for_return": { title: "Out for return", icon: "car", quietHours: "defer" },
  "laundry.delivered": { title: "Delivered", icon: "home", quietHours: "defer" },
  "retail.out_for_delivery": { title: "Out for delivery", icon: "car", quietHours: "defer" },
  "retail.delivered": { title: "Delivered", icon: "home", quietHours: "defer" },
  "driver.stop_assigned": { title: "New stop assigned", icon: "map", quietHours: "defer" },
};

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

function customerOf(value: string | null | undefined): string | null {
  const cleaned = cleanClause(value);
  if (!cleaned || PLACEHOLDER_NAMES.has(cleaned.toLowerCase())) return null;
  return cleaned;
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

function assignmentBody(facts: PushFacts): string {
  const kind = stopKindLabel(facts.kind) ?? "New stop";
  const name = customerOf(facts.customerName);
  const when = serviceLabel(facts.serviceDate);
  const withName = name ? `${kind} for ${name}` : kind;
  const full = `${when ? `${withName} on ${when}` : withName}.`;
  if (pushTextLength(full) <= PUSH_BODY_MAX) return full;
  const noName = `${when ? `${kind} on ${when}` : kind}.`;
  if (pushTextLength(noName) <= PUSH_BODY_MAX) return noName;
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
    case "driver.stop_assigned":
      body = assignmentBody(facts);
      break;
  }
  return { title: spec.title, body, icon: spec.icon };
}

export function defersForQuietHours(event: string): boolean {
  if ((QUIET_HOURS_ALLOW as readonly string[]).includes(event)) return false;
  if (event in PUSH_EVENTS && PUSH_EVENTS[event as PushEvent].quietHours === "allow") return false;
  return true;
}

interface CivilTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export function pacificCivil(now: Date): CivilTime {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: PACIFIC,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(now)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  let hour = Number(bag.hour);
  if (hour === 24) hour = 0;
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour,
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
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
