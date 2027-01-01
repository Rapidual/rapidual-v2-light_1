/**
 * What we copy down from Stripe about one payment, and when a hold may be let go. Pure, so Vitest covers it.
 * supabase/functions/stripe-watch is the shell.
 */
export interface StripeFacts { intent_id: string; status: string; amount_cents: number; received_cents: number; refunded_cents: number; fee_cents: number | null; live: boolean; capture_before: string | null }

type Row = Record<string, unknown>;
const row = (v: unknown): Row | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? v as Row : null);
const cents = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

/**
 * Null when it isn't an answer we understand, so nothing wrong is written down. The fee is only taken from a charge whose money has
 * moved: Stripe has no fee to tell us about a hold.
 */
export function factsOf(intent: unknown): StripeFacts | null {
  const pi = row(intent), id = pi?.id, amount = cents(pi?.amount);
  if (!pi || typeof id !== "string" || !/^pi_\w+$/.test(id) || typeof pi.status !== "string" || amount === null || typeof pi.livemode !== "boolean") return null;
  const charge = row(pi.latest_charge), moved = row(charge?.balance_transaction), card = row(row(charge?.payment_method_details)?.card), before = card?.capture_before;
  return {
    intent_id: id, status: pi.status, amount_cents: amount, received_cents: cents(pi.amount_received) ?? 0, refunded_cents: cents(charge?.amount_refunded) ?? 0,
    fee_cents: pi.status === "succeeded" && moved ? cents(moved.fee) : null, live: pi.livemode,
    capture_before: typeof before === "number" && Number.isFinite(before) ? new Date(before * 1000).toISOString() : null,
  };
}

export interface WatchDeps {
  retrieve: (id: string) => Promise<unknown>;
  cancel: (id: string, key: string) => Promise<unknown>;
  save: (facts: StripeFacts[]) => Promise<void>;
  /** The hold's own record, when the database says it may go. */
  mayRelease: (id: string) => Promise<{ row_id: string; what: "pickup" | "store"; state: string } | null>;
  released: (hold: { row_id: string; what: "pickup" | "store" }) => Promise<void>;
}

/** Asks about each, a few at a time. One that fails doesn't stop the rest, and is asked again next time. */
export async function lookAt(ids: readonly string[], deps: Pick<WatchDeps, "retrieve" | "save">, atOnce = 5): Promise<{ checked: number; failed: number }> {
  let checked = 0, failed = 0;
  for (let i = 0; i < ids.length; i += atOnce) {
    const found = await Promise.all(ids.slice(i, i + atOnce).map(async (id) => { try { return factsOf(await deps.retrieve(id)); } catch { return null; } }));
    const good = found.filter((f): f is StripeFacts => f !== null);
    failed += found.length - good.length;
    if (good.length === 0) continue;
    try { await deps.save(good); checked += good.length; } catch { failed += good.length; }
  }
  return { checked, failed };
}

export type Released = { ok: true } | { ok: false; code: "not_allowed" | "charged" | "failed" };
/** Lets a hold go, only when the order it was for is over. Asking twice is the same as asking once. */
export async function letGo(id: string, deps: WatchDeps): Promise<Released> {
  const hold = await deps.mayRelease(id);
  if (!hold) return { ok: false, code: "not_allowed" };
  let now = factsOf(await deps.retrieve(id));
  if (!now) return { ok: false, code: "failed" };
  // Money that moved is a refund's job, not this.
  if (now.status === "succeeded" || now.status === "processing") { await deps.save([now]); return { ok: false, code: "charged" }; }
  if (now.status !== "canceled") {
    try { now = factsOf(await deps.cancel(id, `watch-release:${id}`)) ?? now; } catch { now = factsOf(await deps.retrieve(id)) ?? now; }
  }
  await deps.save([now]);
  if (now.status !== "canceled") return { ok: false, code: now.status === "succeeded" ? "charged" : "failed" };
  if (hold.state === "held" || hold.state === "new") await deps.released(hold);
  return { ok: true };
}
