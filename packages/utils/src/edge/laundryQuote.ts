/**
 * What a promo code takes off a pickup, priced by the function that charges the
 * card. Pure, so Vitest covers it. supabase/functions/quote-laundry is the shell.
 */
import { creditCents, LAUNDRY_PROMOS, MIN_CHARGE_CENTS, quoteLaundryCharge } from "../billing.ts";

/** The largest count stripe-record-bag-count accepts. */
export const MAX_QUOTE_BAGS = 40;

export interface PromoRow {
  bags: number;
  discountCents: number;
  amountCents: number;
}

export type PromoAnswer =
  | { ok: true; code: string; label: string; rows: PromoRow[] }
  | { ok: false; code: "promo_invalid" | "promo_used"; message: string };

/** The database refuses a second use with the same sentence (0048). */
export const PROMO_USED: PromoAnswer = { ok: false, code: "promo_used", message: "You already used that code." };

export interface LaundryOffer {
  code: string;
  title: string;
  reason: string;
}

function promoLabel(code: string): string {
  const credit = creditCents(code);
  if (credit !== null) return `$${(credit / 100).toFixed(2)} off your bags`;
  const promo = LAUNDRY_PROMOS[code];
  if (!promo) return "";
  return promo.kind === "percent" ? `${promo.percent}% off your bags` : `$${(promo.cents / 100).toFixed(2)} off your bags`;
}

/**
 * Every bag count at once, so the stepper stays exact without another request.
 * A count whose total falls under Stripe's minimum has no row: the code cannot
 * be used on it.
 */
export function answerPromo(raw: unknown): PromoAnswer {
  const quoted = quoteLaundryCharge(1, typeof raw === "string" ? raw : null);
  if (!quoted.promoCode) return { ok: false, code: "promo_invalid", message: "That code isn't valid." };
  const code = quoted.promoCode;
  const rows: PromoRow[] = [];
  for (let bags = 1; bags <= MAX_QUOTE_BAGS; bags += 1) {
    const quote = quoteLaundryCharge(bags, code);
    if (quote.discountCents <= 0 || quote.amountCents < MIN_CHARGE_CENTS) continue;
    rows.push({ bags, discountCents: quote.discountCents, amountCents: quote.amountCents });
  }
  return { ok: true, code, label: promoLabel(code), rows };
}

/** Offers to show this customer. `laundryOrders` and their unused credits are read on the server. */
export function laundryOffers(laundryOrders: number, credits: readonly string[] = []): LaundryOffer[] {
  const theirs = credits.filter((code) => creditCents(code) !== null).map((code) => ({ code, title: "Your credit", reason: promoLabel(code) }));
  if (laundryOrders > 0 || !LAUNDRY_PROMOS.WELCOME15) return theirs;
  return [...theirs, { code: "WELCOME15", title: "Welcome offer", reason: promoLabel("WELCOME15") }];
}
