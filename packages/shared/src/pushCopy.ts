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

/** The day after pickup, in Pacific time. `Tue, Jun 2`. */
export function laundryReturnLabel(scheduledForIso: string): string {
  const pickup = new Date(scheduledForIso);
  if (Number.isNaN(pickup.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(pickup);
  const num = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  const year = num("year");
  const month = num("month");
  const day = num("day");
  if (!year || !month || !day) return "";
  const back = new Date(Date.UTC(year, month - 1, day + 1, 20));
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(back);
}

/**
 * Counted-charge push.
 * Matching count: "{amount} charged to {brand} ••{last4}. Back {date}."
 * A different count: "You booked {m}. {amount} charged to {brand} ••{last4}. See photos."
 * Returns null when the card or the date is not known, so the caller does not invent them.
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
  const card = cardBullets(input.brand, input.last4);
  if (!card || !input.amount.startsWith("$")) return null;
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
  if (!when) return null;
  return {
    title,
    body: `${input.amount} charged to ${card}. Back ${when}.`,
  };
}

/** Charge-failed push. Null when the card is not known. */
export function paymentNeededPush(input: {
  brand: string;
  last4: string;
  amount: string;
}): PushCopy | null {
  const card = cardBullets(input.brand, input.last4);
  if (!card || !input.amount.startsWith("$")) return null;
  return {
    title: "Payment needed",
    body: `We couldn't charge ${card} for ${input.amount}. Update your card.`,
  };
}
