import { supabase } from "@/lib/supabase";

export interface BagCountCase {
  claimedBags: number;
  countedBags: number;
  bookedBags: number | null;
  scannedBags: number;
  promoCode: string | null;
  paid: boolean;
  photos: string[];
  refundCents: number;
  /** The count a refund already started with. It can only be finished, not changed. */
  startedWith: number | null;
  failure: string | null;
  /** What each lower count gives back, priced by the server. Empty when there's nothing to refund. */
  choices: { bags: number; cents: number }[];
}

const int = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);

export function readBagCountCase(value: unknown): BagCountCase | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const claimedBags = int(row.claimed_bags);
  const countedBags = int(row.counted_bags);
  if (claimedBags === null || countedBags === null) return null;
  const refunds = (Array.isArray(row.refunds) ? row.refunds : []) as { cents?: unknown; to_bags?: unknown; status?: unknown; failure?: unknown }[];
  return {
    claimedBags,
    countedBags,
    bookedBags: int(row.booked_bags),
    scannedBags: int(row.scanned_bags) ?? 0,
    promoCode: typeof row.promo_code === "string" ? row.promo_code : null,
    paid: row.paid === true,
    photos: Array.isArray(row.photos) ? row.photos.filter((p): p is string => typeof p === "string") : [],
    refundCents: refunds.reduce((sum, r) => sum + (r.status === "pending" || r.status === "succeeded" ? int(r.cents) ?? 0 : 0), 0),
    startedWith: refunds.length > 0 ? int(refunds[0]?.to_bags) : null,
    failure: refunds.map((r) => (r.status === "failed" && typeof r.failure === "string" ? r.failure : null)).find(Boolean) ?? null,
    choices: [],
  };
}

export async function fetchBagCountCase(claimId: string): Promise<BagCountCase | null> {
  try {
    const { data, error } = await supabase.rpc("bag_count_case", { p_claim: claimId });
    const found = error ? null : readBagCountCase(data);
    if (!found || !found.paid || found.countedBags < 2) return found;
    const quoted = await supabase.functions.invoke("resolve-bag-count", { body: { claimId, quote: true } });
    const choices = (quoted.data as { refunds?: BagCountCase["choices"] } | null)?.refunds;
    // Without prices there's nothing safe to offer, so the panel asks to try again.
    return Array.isArray(choices) ? { ...found, choices } : null;
  } catch {
    return null;
  }
}

/** `bags` null says the count was right. The message is null when it worked. */
export async function resolveBagCount(claimId: string, bags: number | null): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("resolve-bag-count", { body: { claimId, bags } });
    let body = (data ?? null) as { ok?: boolean; message?: string } | null;
    const context = (error as { context?: unknown } | null)?.context;
    if (!body && context instanceof Response) body = await (context.json() as Promise<typeof body>).catch(() => null);
    if (body?.ok === true) return null;
    return body?.message ?? "We couldn't confirm that. Try again. A refund can't be sent twice.";
  } catch {
    return "You're offline. Try again when you're back. A refund can't be sent twice.";
  }
}
