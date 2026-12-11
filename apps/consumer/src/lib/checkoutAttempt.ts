import AsyncStorage from "@react-native-async-storage/async-storage";
import { randomUUID } from "expo-crypto";
import { useCart } from "@/store/cart";
import { useSession } from "@/store/session";

export interface CheckoutAttemptLine {
  productId: string;
  qty: number;
  unitPriceCents: number;
}

interface PendingCheckout {
  id: string;
  fingerprint: string;
}

const STORAGE_KEY = "rapidual.checkoutAttempt";

let pending: PendingCheckout | null = null;
let restorePromise: Promise<void> | null = null;
let generation = 0;
let boundUserId: string | null = null;

function signedInUserId(): string | null {
  const id = useSession.getState().user?.id;
  return typeof id === "string" && id.length > 0 ? id : null;
}

/** Unsigned checkouts keep the original key so a missing session still persists. */
export function checkoutStorageKey(): string {
  const userId = signedInUserId();
  return userId ? `${STORAGE_KEY}:${userId}` : STORAGE_KEY;
}

/** Drop an in-memory id that belongs to a different account before the next read. */
function syncSignedInUser(): void {
  const userId = signedInUserId();
  if (userId === boundUserId) return;
  boundUserId = userId;
  pending = null;
  restorePromise = null;
  generation += 1;
}

/**
 * One id until this cart changes or the attempt finishes (paid, or a
 * server-confirmed cancel). 503 and 500 checkout_restart keep it. A decline
 * or a dismissed sheet keeps it too: that PaymentIntent can still be confirmed.
 * A 409 checkout_conflict drops it so the single retry is a new id.
 */
export function cartFingerprint(items: readonly CheckoutAttemptLine[]): string {
  return items
    .map((line) => `${line.productId}:${line.qty}:${line.unitPriceCents}`)
    .sort()
    .join("|");
}

function writeStored(next: PendingCheckout | null): void {
  const key = checkoutStorageKey();
  if (next) void AsyncStorage.setItem(key, JSON.stringify({ id: next.id, fingerprint: next.fingerprint }));
  else void AsyncStorage.removeItem(key);
}

/** Load the id saved before the process was killed. Safe to call more than once. */
export function restoreCheckoutAttempt(): Promise<void> {
  syncSignedInUser();
  if (restorePromise) return restorePromise;
  const gen = generation;
  const key = checkoutStorageKey();
  restorePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(key);
      if (gen !== generation || pending) return;
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PendingCheckout>;
      if (typeof parsed.id === "string" && typeof parsed.fingerprint === "string" && parsed.id.length > 0 && parsed.fingerprint.length > 0) {
        pending = { id: parsed.id, fingerprint: parsed.fingerprint };
      }
    } catch {
      // A corrupt row must not block Pay. The next mint replaces it.
    }
  })();
  return restorePromise;
}

export async function flushCheckoutAttemptPersistence(): Promise<void> {
  const key = checkoutStorageKey();
  if (pending) await AsyncStorage.setItem(key, JSON.stringify(pending));
  else await AsyncStorage.removeItem(key);
}

/** Drop the in-memory id only. The AsyncStorage row stays so a restore can replay it. */
export function forgetCheckoutAttemptMemory(): void {
  pending = null;
  restorePromise = null;
}

export function checkoutAttemptIdForCart(items: readonly CheckoutAttemptLine[]): string {
  syncSignedInUser();
  const fingerprint = cartFingerprint(items);
  if (pending && pending.fingerprint === fingerprint) return pending.id;
  const id = randomUUID();
  pending = { id, fingerprint };
  writeStored(pending);
  return id;
}

export function retireCheckoutAttempt(): void {
  finishCheckoutAttempt();
}

/** Paid, or a server-confirmed cancel. The next checkout must not reuse the id. */
export function finishCheckoutAttempt(): void {
  pending = null;
  generation += 1;
  restorePromise = null;
  writeStored(null);
}

/**
 * Empty the cart on disk before the attempt id is removed.
 * A kill in between leaves an empty cart, which cannot be charged again.
 */
export async function commitPaidCheckout(): Promise<void> {
  const key = checkoutStorageKey();
  const persisted = useCart.setState({ items: {} });
  await Promise.resolve(persisted);
  pending = null;
  generation += 1;
  restorePromise = null;
  await AsyncStorage.removeItem(key);
}

/** Sign-out drops this account's pending id and cart so the next account cannot reuse them. */
export async function clearCheckoutOnSignOut(key: string = checkoutStorageKey()): Promise<void> {
  pending = null;
  boundUserId = null;
  generation += 1;
  restorePromise = null;
  const persisted = useCart.setState({ items: {} });
  await Promise.resolve(persisted);
  await AsyncStorage.removeItem(key);
}

export function resetCheckoutAttemptForTests(): void {
  pending = null;
  boundUserId = signedInUserId();
  generation += 1;
  restorePromise = null;
  void AsyncStorage.removeItem(checkoutStorageKey());
}

export function claimPayTap(held: { current: boolean }): boolean {
  if (held.current) return false;
  held.current = true;
  return true;
}

export function releasePayTap(held: { current: boolean }): void {
  held.current = false;
}
