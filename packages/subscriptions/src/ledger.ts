import { err, ok, type EngineOutcome, type LedgerEntry, type PrepaidBundle } from "./types.ts";

export interface LedgerState {
  bundle: PrepaidBundle;
  entries: LedgerEntry[];
}

function remainingOf(state: LedgerState): number {
  return state.entries.reduce((sum, entry) => sum + entry.bagsDelta, 0);
}

function nextId(): string {
  return crypto.randomUUID();
}

/** Open a prepaid bag bundle and write the purchase credit. */
export function openBundle(input: {
  id: string;
  userId: string;
  bags: number;
  priceCents: number;
  expiresOn?: string | null;
  idempotencyKey: string;
}): EngineOutcome<LedgerState> {
  const bags = Math.floor(input.bags);
  if (bags < 1) return err("invalid_bags", "A prepaid bundle needs at least one bag.");
  if (input.priceCents < 0) return err("invalid_price", "Bundle price cannot be negative.");
  const bundle: PrepaidBundle = {
    id: input.id,
    userId: input.userId,
    bagsPurchased: bags,
    bagsRemaining: bags,
    priceCents: input.priceCents,
    expiresOn: input.expiresOn ?? null,
  };
  const entry: LedgerEntry = {
    id: nextId(),
    bundleId: bundle.id,
    userId: bundle.userId,
    kind: "purchase",
    bagsDelta: bags,
    remainingAfter: bags,
    idempotencyKey: input.idempotencyKey,
  };
  return ok({ bundle, entries: [entry] });
}

function applyDelta(
  state: LedgerState,
  kind: LedgerEntry["kind"],
  bagsDelta: number,
  idempotencyKey: string,
  occurrenceId?: string | null,
): EngineOutcome<LedgerState> {
  const existing = state.entries.find((entry) => entry.idempotencyKey === idempotencyKey);
  if (existing) return ok(state);
  const remaining = remainingOf(state);
  const next = remaining + bagsDelta;
  if (next < 0) return err("insufficient_bags", "Not enough prepaid bags remain.");
  if (kind === "redeem" && bagsDelta >= 0) return err("invalid_redeem", "A redeem must consume bags.");
  const entry: LedgerEntry = {
    id: nextId(),
    bundleId: state.bundle.id,
    userId: state.bundle.userId,
    kind,
    bagsDelta,
    remainingAfter: next,
    idempotencyKey,
    occurrenceId: occurrenceId ?? null,
  };
  return ok({
    bundle: { ...state.bundle, bagsRemaining: next },
    entries: [...state.entries, entry],
  });
}

/** Consume prepaid bags. The same idempotency key is a no-op. */
export function redeemBags(
  state: LedgerState,
  bags: number,
  idempotencyKey: string,
  occurrenceId?: string | null,
  today?: string,
): EngineOutcome<LedgerState> {
  const n = Math.floor(bags);
  if (n < 1) return err("invalid_bags", "Redeem at least one bag.");
  if (today && state.bundle.expiresOn && today > state.bundle.expiresOn) {
    return err("bundle_expired", "This prepaid bundle has expired.");
  }
  return applyDelta(state, "redeem", -n, idempotencyKey, occurrenceId);
}

export function refundBags(state: LedgerState, bags: number, idempotencyKey: string): EngineOutcome<LedgerState> {
  const n = Math.floor(bags);
  if (n < 1) return err("invalid_bags", "Refund at least one bag.");
  const purchased = state.bundle.bagsPurchased;
  if (remainingOf(state) + n > purchased) return err("refund_exceeds_purchase", "Cannot restore more bags than were purchased.");
  return applyDelta(state, "refund", n, idempotencyKey);
}

export function expireRemaining(state: LedgerState, idempotencyKey: string): EngineOutcome<LedgerState> {
  const remaining = remainingOf(state);
  if (remaining === 0) return ok(state);
  return applyDelta(state, "expire", -remaining, idempotencyKey);
}

/**
 * Two concurrent redeems against the same remaining balance. The first write
 * wins; the second sees the updated remainder and is refused when it would
 * overdraw. Used to prove ledger atomicity without a database.
 */
export function redeemConcurrent(
  state: LedgerState,
  firstBags: number,
  secondBags: number,
  firstKey: string,
  secondKey: string,
): { first: EngineOutcome<LedgerState>; second: EngineOutcome<LedgerState>; state: LedgerState } {
  const first = redeemBags(state, firstBags, firstKey);
  const afterFirst = first.ok ? first.value : state;
  const second = redeemBags(afterFirst, secondBags, secondKey);
  return { first, second, state: second.ok ? second.value : afterFirst };
}

export function ledgerBalance(state: LedgerState): number {
  return remainingOf(state);
}
