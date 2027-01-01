import { bagSubtotalCents, bagTierCents } from "@rapidual/utils";
import { supabase } from "./supabase";

/** A code the server accepted, with the exact discount for each bag count. */
export interface AppliedPromo {
  code: string;
  /** Server copy, such as "15% off your bags". */
  label: string;
  rows: Record<number, { discountCents: number; amountCents: number }>;
}

export type PromoCheck =
  | { status: "applied"; promo: AppliedPromo }
  | { status: "invalid" | "used" | "unavailable"; message: string };

export interface LaundryOffer {
  code: string;
  title: string;
  reason: string;
}

/** What to call a code on an order. A partner's is kept with its terms in front: P15-COAST is COAST. */
export const shownCode = (stored: string): string => stored.replace(/^(P\d{2}|D\d{4})-/, "");
/** The database said no to the code, not to the pickup. */
export const isCodeProblem = (message: string | undefined): message is string => message !== undefined && /^(You already used that code|That code )/.test(message);
/** Also what the database says when a booking tries a code a second time. */
export const PROMO_USED = "You already used that code.";
const UNAVAILABLE = "We couldn't check that code. Try again.";

const isCents = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

function readPromo(data: unknown): AppliedPromo | null {
  if (typeof data !== "object" || data === null) return null;
  const body = data as { ok?: unknown; code?: unknown; label?: unknown; rows?: unknown };
  if (body.ok !== true || typeof body.code !== "string" || typeof body.label !== "string" || !Array.isArray(body.rows)) return null;
  const rows: AppliedPromo["rows"] = {};
  for (const item of body.rows as unknown[]) {
    const row = item as { bags?: unknown; discountCents?: unknown; amountCents?: unknown } | null;
    if (!row || !isCents(row.bags) || !isCents(row.discountCents) || !isCents(row.amountCents)) return null;
    // A row that does not add up is never shown as a price.
    if (row.discountCents + row.amountCents !== bagSubtotalCents(row.bags)) return null;
    rows[row.bags] = { discountCents: row.discountCents, amountCents: row.amountCents };
  }
  return { code: body.code, label: body.label, rows };
}

/** Asks the server what a code takes off. The app holds no list of codes. */
export async function checkPromo(raw: string): Promise<PromoCheck> {
  const code = raw.trim();
  if (!code) return { status: "invalid", message: "Enter a code." };
  try {
    const { data, error } = await supabase.functions.invoke("quote-laundry", { body: { action: "promo", promoCode: code } });
    if (error) return { status: "unavailable", message: UNAVAILABLE };
    const promo = readPromo(data);
    if (promo) return { status: "applied", promo };
    if ((data as { code?: unknown } | null)?.code === "promo_used") return { status: "used", message: PROMO_USED };
    const no = data as { code?: unknown; message?: unknown } | null;
    if (no?.code === "promo_no" && typeof no.message === "string") return { status: "invalid", message: no.message };
    if ((data as { code?: unknown } | null)?.code === "promo_invalid") return { status: "invalid", message: "That code isn't valid." };
    return { status: "unavailable", message: UNAVAILABLE };
  } catch {
    return { status: "unavailable", message: UNAVAILABLE };
  }
}

/** Offers for this customer. An empty list also covers a failed read: no offer is shown. */
export async function fetchOffers(): Promise<LaundryOffer[]> {
  try {
    const { data, error } = await supabase.functions.invoke("quote-laundry", { body: { action: "offers" } });
    const offers = (data as { ok?: unknown; offers?: unknown } | null)?.offers;
    if (error || !Array.isArray(offers)) return [];
    return offers.filter((o): o is LaundryOffer =>
      typeof o === "object" && o !== null
      && typeof (o as LaundryOffer).code === "string"
      && typeof (o as LaundryOffer).title === "string"
      && typeof (o as LaundryOffer).reason === "string");
  } catch {
    return [];
  }
}

export interface PickupPrice {
  tierCents: number;
  subtotalCents: number;
  discountCents: number;
  amountCents: number;
  /** Null when the code does not apply to this bag count, so it is not sent either. */
  promo: AppliedPromo | null;
}

export function pickupPrice(bags: number, promo: AppliedPromo | null): PickupPrice {
  const subtotalCents = bagSubtotalCents(bags);
  const row = promo?.rows[bags];
  return {
    tierCents: bagTierCents(bags),
    subtotalCents,
    discountCents: row?.discountCents ?? 0,
    amountCents: row?.amountCents ?? subtotalCents,
    promo: row && promo ? promo : null,
  };
}
