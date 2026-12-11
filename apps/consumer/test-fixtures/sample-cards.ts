import type { StripeCard } from "../src/lib/savedCards";

/**
 * B-249 sample rows. They used to be seeded into the wallet before Stripe
 * answered. Release code must not import this file.
 */
export const SAMPLE_CARDS: StripeCard[] = [
  { id: "c1", brand: "Visa", last4: "4242", exp: "08/27", isDefault: true },
  { id: "c2", brand: "Mastercard", last4: "5566", exp: "11/26", isDefault: false },
];
