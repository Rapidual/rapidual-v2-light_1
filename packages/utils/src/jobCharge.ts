/**
 * Collecting for an on-demand pickup. The database decides the next step and this
 * does it, one Stripe call at a time, until there's nothing left to do. Every call
 * has a fixed key, and every answer is written down before the next step, so it can
 * stop anywhere and be run again.
 */
export interface JobIntent {
  id: string;
  /** Stripe's own word: requires_payment_method, requires_confirmation, requires_action, processing, requires_capture, canceled, succeeded. */
  status: string;
  amount: number;
  amountReceived: number;
  errorCode: string | null;
}

export interface JobStripe {
  retrieve(id: string): Promise<JobIntent>;
  capture(id: string, cents: number, key: string): Promise<JobIntent>;
  cancel(id: string, key: string): Promise<JobIntent>;
  create(input: { cents: number; customerId: string; methodId: string; metadata: Record<string, string> }, key: string): Promise<JobIntent>;
  confirm(id: string, methodId: string, key: string): Promise<JobIntent>;
}

export type NextCharge =
  | { action: "not_on_demand" | "not_counted" }
  | { action: "done"; amount_cents: number; bag_count: number }
  | { action: "refund_first"; taken_cents: number; bag_count: number }
  | { action: "capture"; charge_id: string; intent_id: string; amount_cents: number; job_id: string }
  | { action: "cancel_first"; charge_id: string; intent_id: string }
  | { action: "charge"; charge_id: string; intent_id: string | null; amount_cents: number; job_id: string; user_id: string; method_id: string | null };

export interface JobLedger {
  next(count: { bags: number; bagCents: number; perBag: number } | null): Promise<NextCharge>;
  attach(chargeId: string, intentId: string): Promise<void>;
  captured(intentId: string, cents: number): Promise<void>;
  released(chargeId: string, reason: string): Promise<void>;
  failed(chargeId: string, reason: string): Promise<void>;
  customerId(userId: string): Promise<string | null>;
}

export type CollectResult =
  | { outcome: "not_on_demand" }
  | { outcome: "not_counted" }
  | { outcome: "paid"; amountCents: number; bagCount: number }
  | { outcome: "refund_first"; takenCents: number; bagCount: number }
  | { outcome: "pending" }
  /** The first charge stands. This much is still owed. */
  | { outcome: "payment_needed"; dueCents: number; reason: string };

const DEAD = new Set(["canceled"]);

export async function collectForJob(
  orderId: string,
  count: { bags: number; bagCents: number; perBag: number } | null,
  stripe: JobStripe,
  ledger: JobLedger,
): Promise<CollectResult> {
  // Hold, a wrong difference, and a new one is the longest real path. Eight leaves room.
  for (let step = 0; step < 8; step += 1) {
    const next = await ledger.next(count);
    switch (next.action) {
      case "not_on_demand":
      case "not_counted":
        return { outcome: next.action };
      case "done":
        return { outcome: "paid", amountCents: next.amount_cents, bagCount: next.bag_count };
      case "refund_first":
        return { outcome: "refund_first", takenCents: next.taken_cents, bagCount: next.bag_count };
      case "capture": {
        let intent = await stripe.retrieve(next.intent_id);
        if (intent.status === "requires_capture") {
          intent = await stripe.capture(next.intent_id, next.amount_cents, `capture:${next.job_id}`);
        }
        if (intent.status === "succeeded") await ledger.captured(intent.id, intent.amountReceived);
        // Stripe let the hold go. The whole amount is now due on the saved card.
        else if (DEAD.has(intent.status)) await ledger.released(next.charge_id, "the hold ran out");
        else return { outcome: "pending" };
        break;
      }
      case "cancel_first": {
        const before = await stripe.retrieve(next.intent_id);
        const after = before.status === "succeeded" || DEAD.has(before.status) ? before : await stripe.cancel(next.intent_id, `cancel:${next.charge_id}`);
        if (after.status === "succeeded") await ledger.captured(after.id, after.amountReceived);
        else if (DEAD.has(after.status)) await ledger.failed(next.charge_id, "recounted");
        else return { outcome: "pending" };
        break;
      }
      case "charge": {
        const result = await chargeDifference(orderId, next, stripe, ledger);
        if (result) return result;
        break;
      }
    }
  }
  return { outcome: "pending" };
}

async function chargeDifference(
  orderId: string,
  next: Extract<NextCharge, { action: "charge" }>,
  stripe: JobStripe,
  ledger: JobLedger,
): Promise<CollectResult | null> {
  const fail = async (reason: string): Promise<CollectResult> => {
    await ledger.failed(next.charge_id, reason);
    return { outcome: "payment_needed", dueCents: next.amount_cents, reason };
  };
  const customerId = await ledger.customerId(next.user_id);
  if (!customerId || !next.method_id) return fail("no saved card");

  let intent: JobIntent;
  if (next.intent_id) {
    intent = await stripe.retrieve(next.intent_id);
  } else {
    // Made first and confirmed second. An unconfirmed payment can't take money, so
    // losing the answer here costs nothing.
    intent = await stripe.create({
      cents: next.amount_cents,
      customerId,
      methodId: next.method_id,
      metadata: { kind: "job_difference", job_id: next.job_id, order_id: orderId, charge_id: next.charge_id },
    }, `difference:${next.charge_id}`);
    await ledger.attach(next.charge_id, intent.id);
  }
  if (intent.status === "requires_confirmation" || (intent.status === "requires_payment_method" && intent.errorCode === null)) {
    intent = await stripe.confirm(intent.id, next.method_id, `confirm:${next.charge_id}`);
  }
  if (intent.status === "succeeded") {
    await ledger.captured(intent.id, intent.amountReceived);
    return null;
  }
  if (intent.status === "processing") return { outcome: "pending" };
  const reason = intent.errorCode ?? (intent.status === "requires_action" ? "authentication_required" : intent.status);
  if (!DEAD.has(intent.status)) {
    const closed = await stripe.cancel(intent.id, `cancel:${next.charge_id}`);
    if (closed.status === "succeeded") {
      await ledger.captured(closed.id, closed.amountReceived);
      return null;
    }
    if (!DEAD.has(closed.status)) return { outcome: "pending" };
  }
  return fail(reason);
}

/** Gives back a hold on a pickup that ended, keeping only the fee the customer agreed to. */
export async function settleEndedHold(
  hold: { chargeId: string; jobId: string; intentId: string; feeCents: number },
  stripe: JobStripe,
  ledger: Pick<JobLedger, "captured" | "released">,
): Promise<"fee" | "released" | "pending"> {
  let intent = await stripe.retrieve(hold.intentId);
  if (hold.feeCents > 0 && intent.status === "requires_capture") {
    intent = await stripe.capture(hold.intentId, hold.feeCents, `cancel-fee:${hold.jobId}`);
  } else if (intent.status !== "succeeded" && !DEAD.has(intent.status)) {
    intent = await stripe.cancel(hold.intentId, `release:${hold.jobId}`);
  }
  if (intent.status === "succeeded") {
    await ledger.captured(intent.id, intent.amountReceived);
    return "fee";
  }
  if (DEAD.has(intent.status)) {
    await ledger.released(hold.chargeId, hold.feeCents > 0 ? "the hold ran out before the fee" : "canceled");
    return "released";
  }
  return "pending";
}
