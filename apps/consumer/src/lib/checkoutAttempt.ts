import { randomUUID } from "expo-crypto";

export interface CheckoutAttemptLine {
  productId: string;
  qty: number;
  unitPriceCents: number;
}

interface PendingCheckout {
  id: string;
  fingerprint: string;
}

let pending: PendingCheckout | null = null;

/**
 * One id until this cart changes or the attempt finishes (paid, canceled, or a
 * terminal failure). 503 and 500 checkout_restart keep it. A 409
 * checkout_conflict drops it so the single retry is a new id.
 */
export function cartFingerprint(items: readonly CheckoutAttemptLine[]): string {
  return items
    .map((line) => `${line.productId}:${line.qty}:${line.unitPriceCents}`)
    .sort()
    .join("|");
}

export function checkoutAttemptIdForCart(items: readonly CheckoutAttemptLine[]): string {
  const fingerprint = cartFingerprint(items);
  if (pending && pending.fingerprint === fingerprint) return pending.id;
  const id = randomUUID();
  pending = { id, fingerprint };
  return id;
}

export function retireCheckoutAttempt(): void {
  pending = null;
}

/** Paid, canceled, or a terminal failure. The next checkout must not reuse the id. */
export function finishCheckoutAttempt(): void {
  pending = null;
}

export function resetCheckoutAttemptForTests(): void {
  pending = null;
}

export function claimPayTap(held: { current: boolean }): boolean {
  if (held.current) return false;
  held.current = true;
  return true;
}

export function releasePayTap(held: { current: boolean }): void {
  held.current = false;
}
