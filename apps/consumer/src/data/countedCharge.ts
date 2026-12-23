import { currency } from "@rapidual/utils";
import { currentUserId, isLive } from "@/lib/live";
import { supabase } from "@/lib/supabase";

/** A bag count that has been charged. Every number is what the server wrote on the order. */
export interface CountedCharge {
  orderId: string;
  bags: number;
  /** What the customer booked, only when WashHQ counted a different number. */
  bookedBags: number | null;
  amountCents: number;
  countedAt: string;
}

interface CountedRow {
  id?: unknown; bag_count?: unknown; estimated_bag_count?: unknown; amount_cents?: unknown;
  counted_at?: unknown; paid?: unknown; payment_status?: unknown;
}

const whole = (value: unknown, min: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= min;

/** Null until the card has been charged. A declined card has its own banner. */
export function countedChargeFromRow(row: CountedRow): CountedCharge | null {
  if (typeof row.id !== "string" || typeof row.counted_at !== "string") return null;
  if (row.paid !== true || !whole(row.bag_count, 1) || !whole(row.amount_cents, 0)) return null;
  const booked = whole(row.estimated_bag_count, 1) && row.estimated_bag_count !== row.bag_count ? row.estimated_bag_count : null;
  return { orderId: row.id, bags: row.bag_count, bookedBags: booked, amountCents: row.amount_cents, countedAt: row.counted_at };
}

const bagWord = (n: number) => `${n} ${n === 1 ? "bag" : "bags"}`;

export const countedChargeTitle = (c: CountedCharge) => `WashHQ counted ${bagWord(c.bags)} · ${currency(c.amountCents / 100)} charged`;

export const countedChargeDetail = (c: CountedCharge) =>
  c.bookedBags === null ? null : `You booked ${bagWord(c.bookedBags)}. You pay for what WashHQ counts.`;

/** Home shows a charge for three days. The receipt stays in Orders after that. */
export const COUNTED_CHARGE_DAYS = 3;

/**
 * The charge for one order, or the newest recent one. Null when there is
 * none. Undefined when the read failed, so the card on screen stays.
 */
export async function fetchCountedCharge(orderId?: string, now = Date.now()): Promise<CountedCharge | null | undefined> {
  try {
    const uid = await currentUserId();
    if (!uid || !(await isLive())) return undefined;
    // RLS also lets a driver read the orders they carry, so ask for our own.
    const mine = supabase
      .from("orders")
      .select("id, bag_count, estimated_bag_count, amount_cents, counted_at, paid, payment_status")
      .eq("user_id", uid)
      .eq("paid", true);
    const { data, error } = await (orderId
      ? mine.eq("id", orderId).limit(1)
      : mine
        .gte("counted_at", new Date(now - COUNTED_CHARGE_DAYS * 86_400_000).toISOString())
        .order("counted_at", { ascending: false })
        .limit(1));
    if (error || !Array.isArray(data)) return undefined;
    return data[0] ? countedChargeFromRow(data[0] as CountedRow) : null;
  } catch {
    return undefined;
  }
}
