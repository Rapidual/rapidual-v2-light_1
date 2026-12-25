import { supabase } from "./supabase";

/** Display fields only. The full card number never comes back from Stripe. */
export interface StripeCard {
  id: string;
  brand: string;
  last4: string;
  exp: string;
  isDefault: boolean;
}

/** An empty list is success. A failure is never reported as "no cards". */
export type SavedCardsResult = { ok: true; cards: StripeCard[] } | { ok: false };

const LAST4_MAX = 4;
/** Stripe says "visa". A card says "Visa". */
const BRAND: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "Amex", discover: "Discover", diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay" };

function readCard(value: unknown): StripeCard | null {
  if (!value || typeof value !== "object") return null;
  const card = value as Record<string, unknown>;
  const { id, brand, last4, exp, isDefault } = card;
  if (typeof id !== "string" || id.length === 0) return null;
  if (typeof brand !== "string" || brand.length === 0) return null;
  if (typeof last4 !== "string" || last4.length === 0 || last4.length > LAST4_MAX) return null;
  if (typeof exp !== "string") return null;
  if (typeof isDefault !== "boolean") return null;
  return { id, brand: BRAND[brand.toLowerCase()] ?? brand, last4, exp, isDefault };
}

/** Keeps only brand, last4, and expiry. Drops any other field on the payload. */
export function savedCardsFromPayload(data: unknown): SavedCardsResult {
  if (!data || typeof data !== "object") return { ok: false };
  const body = data as { ok?: unknown; cards?: unknown };
  if (body.ok !== true) return { ok: false };
  if (body.cards == null) return { ok: true, cards: [] };
  if (!Array.isArray(body.cards)) return { ok: false };
  const cards: StripeCard[] = [];
  for (const item of body.cards) {
    const card = readCard(item);
    if (!card) return { ok: false };
    cards.push(card);
  }
  return { ok: true, cards };
}

/** A list that never answers becomes an error the screen can retry. */
const LIST_TIMEOUT_MS = 15_000;

async function invokeList(): Promise<SavedCardsResult> {
  const { data, error } = await supabase.functions.invoke("stripe-payment-methods", {
    body: { action: "list" },
  });
  if (error) return { ok: false };
  return savedCardsFromPayload(data);
}

let newest: Promise<SavedCardsResult> | null = null;

/**
 * Two screens can ask at once. The older question waits for the newer one's answer, which can only be fresher.
 * It used to be told "no answer", so booking could say a card didn't load while Payment methods showed it.
 */
export async function listSavedCards(): Promise<SavedCardsResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const mine = Promise.race<SavedCardsResult>([
    invokeList().catch(() => ({ ok: false })),
    new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false }), LIST_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
  newest = mine;
  let asked: Promise<SavedCardsResult> = mine;
  for (;;) {
    const answer = await asked;
    if (newest === asked || newest === null) return answer;
    asked = newest;
  }
}
