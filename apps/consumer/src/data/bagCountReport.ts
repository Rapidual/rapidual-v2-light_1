import { supabase } from "@/lib/supabase";

/** What the customer said about WashHQ's count, and what we did. */
export interface BagCountReport {
  claimedBags: number;
  answered: boolean;
  /** Sent back to the card. Zero while we check, or when the count was right. */
  refundCents: number;
  toBags: number | null;
}

export function readBagCountReport(value: unknown): BagCountReport | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.claimed_bags !== "number") return null;
  return {
    claimedBags: row.claimed_bags,
    answered: row.answered === true,
    refundCents: typeof row.refund_cents === "number" ? row.refund_cents : 0,
    toBags: typeof row.to_bags === "number" ? row.to_bags : null,
  };
}

/** Null when they haven't reported it. Undefined when it couldn't be read. */
export async function fetchBagCountReport(orderId: string): Promise<BagCountReport | null | undefined> {
  try {
    const { data, error } = await supabase.rpc("my_bag_count_report", { p_order: orderId });
    return error ? undefined : readBagCountReport(data);
  } catch {
    return undefined;
  }
}

/** Everything sent back on this order, for any reason. Zero when it can't be read, or on an older server. */
export async function fetchRefundedCents(orderId: string): Promise<number> {
  try {
    const { data, error } = await supabase.rpc("my_order_refund_cents", { p_order: orderId });
    return !error && typeof data === "number" && data > 0 ? data : 0;
  } catch {
    return 0;
  }
}
