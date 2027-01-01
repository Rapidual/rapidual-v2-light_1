import { keep } from "@/lib/lastSeen";
import { bagSubtotalCents, bagTierCents } from "@rapidual/utils";
import { supabase } from "@/lib/supabase";
import { ownerId } from "@/lib/live";
import { fetchOrderFees, type OrderFees } from "@/data/onDemand";

export type ReceiptState = "not_counted" | "paid" | "due" | "processing";

/** Built only from what the server wrote on the order. */
export interface Receipt {
  orderId: string;
  state: ReceiptState;
  bags: number;
  /** Null when bags × price less a discount does not explain the charge. */
  lines: { tierCents: number; subtotalCents: number; discountCents: number; promoCode: string | null } | null;
  /** A "Pick up now" order's trip and night fees, and what has been paid so far. Null for a scheduled order. */
  fees: OrderFees | null;
  /** The whole charge. Null until WashHQ counts the bags. */
  amountCents: number | null;
  /** A tip Stripe has charged. A pending or failed tip is not here. */
  tipCents: number;
  countedAt: string | null;
}

export type ReceiptRead = { status: "ready"; receipt: Receipt } | { status: "missing" } | { status: "error" };

interface ReceiptRow {
  id?: unknown; bag_count?: unknown; amount_cents?: unknown; tip_cents?: unknown; paid?: unknown;
  payment_status?: unknown; counted_at?: unknown; promo_code?: unknown;
}

const cents = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null);

export function receiptFromRow(row: ReceiptRow, fees: OrderFees | null = null): Receipt | null {
  if (typeof row.id !== "string" || typeof row.bag_count !== "number") return null;
  const bags = row.bag_count;
  const countedAt = typeof row.counted_at === "string" ? row.counted_at : null;
  const paid = row.paid === true || row.payment_status === "charged" || row.payment_status === "paid";
  // amount_cents before the count would be a leftover, not a charge.
  const amountCents = countedAt || paid ? cents(row.amount_cents) : null;
  const state: ReceiptState = paid
    ? "paid"
    : amountCents === null
      ? "not_counted"
      : row.payment_status === "payment_needed" || row.payment_status === "authentication_required" || row.payment_status === "failed"
        ? "due"
        : "processing";
  let lines: Receipt["lines"] = null;
  if (amountCents !== null) {
    const subtotalCents = bagSubtotalCents(bags);
    const discountCents = subtotalCents - (amountCents - (fees ? fees.tripCents + fees.nightCents : 0));
    const promoCode = typeof row.promo_code === "string" && row.promo_code ? row.promo_code.trim().toUpperCase() : null;
    if (discountCents === 0 || (discountCents > 0 && promoCode)) {
      lines = { tierCents: bagTierCents(bags), subtotalCents, discountCents, promoCode: discountCents > 0 ? promoCode : null };
    }
  }
  return { orderId: row.id, state, bags, lines, fees, amountCents, tipCents: cents(row.tip_cents) ?? 0, countedAt };
}

export async function fetchReceipt(orderId: string): Promise<ReceiptRead> {
  const uid = await ownerId();
  if (!uid) return { status: "error" };
  try {
    const { data, error } = await supabase
      .from("orders")
      .select("id, bag_count, amount_cents, tip_cents, paid, payment_status, counted_at, promo_code")
      .eq("id", orderId)
      .eq("user_id", uid)
      .setHeader(...keep)
      .maybeSingle();
    if (error) return { status: "error" };
    if (!data) return { status: "missing" };
    const fees = await fetchOrderFees(orderId);
    if (fees === undefined) return { status: "error" };
    const receipt = receiptFromRow(data as ReceiptRow, fees);
    return receipt ? { status: "ready", receipt } : { status: "error" };
  } catch {
    return { status: "error" };
  }
}
