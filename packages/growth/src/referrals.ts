import {
  REFERRAL_GET_CENTS,
  REFERRAL_GIVE_CENTS,
  REFERRAL_LINK_ORIGIN,
} from "./policy.ts";

/** Same unambiguous alphabet the existing friend codes use. */
export const REFERRAL_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const REFERRAL_CODE_LENGTH = 6;

const CODE = new RegExp(`^[${REFERRAL_ALPHABET}]{${REFERRAL_CODE_LENGTH}}$`);

export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const code = raw.trim().toUpperCase();
  return CODE.test(code) ? code : null;
}

export function referralShareUrl(code: string): string | null {
  const normalized = normalizeReferralCode(code);
  return normalized ? `${REFERRAL_LINK_ORIGIN}/${normalized}` : null;
}

export function generateReferralCode(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(REFERRAL_CODE_LENGTH);
  let out = "";
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i += 1) {
    out += REFERRAL_ALPHABET[bytes[i]! % REFERRAL_ALPHABET.length];
  }
  return out;
}

export interface ReferralCodeRow {
  userId: string;
  code: string;
}

export interface ReferralRedemptionRow {
  refereeId: string;
  referrerId: string;
  code: string;
  status: "pending" | "unlocked";
}

export type RedeemFailure =
  | "invalid"
  | "self"
  | "already_redeemed"
  | "not_new"
  | "unknown_code";

export type RedeemCheck =
  | { ok: true; referrerId: string; code: string; giveCents: number; getCents: number }
  | { ok: false; code: RedeemFailure; message: string };

/**
 * One redemption per new customer. No self-referrals. Credit stays locked
 * until the referee's first completed order.
 */
export function checkReferralRedemption(input: {
  refereeId: string;
  code: unknown;
  codes: readonly ReferralCodeRow[];
  existing: ReferralRedemptionRow | null;
  refereeCompletedOrders: number;
}): RedeemCheck {
  const code = normalizeReferralCode(input.code);
  if (!code) return { ok: false, code: "invalid", message: "That code isn't valid." };
  const owner = input.codes.find((row) => row.code === code);
  if (!owner) return { ok: false, code: "unknown_code", message: "That code isn't valid." };
  if (owner.userId === input.refereeId) {
    return { ok: false, code: "self", message: "That's your own code. Send it to a friend." };
  }
  if (input.existing) {
    return { ok: false, code: "already_redeemed", message: "You already used a friend's code." };
  }
  if (input.refereeCompletedOrders > 0) {
    return { ok: false, code: "not_new", message: "Friend codes are for a first pickup." };
  }
  return {
    ok: true,
    referrerId: owner.userId,
    code,
    giveCents: REFERRAL_GIVE_CENTS,
    getCents: REFERRAL_GET_CENTS,
  };
}

export interface CreditAward {
  userId: string;
  cents: number;
  reason: "referral_give" | "referral_get";
  idempotencyKey: string;
}

export type AwardCheck =
  | { ok: true; awards: CreditAward[]; alreadyUnlocked: boolean }
  | { ok: false; code: "no_redemption" | "not_completed" | "already_counted"; message: string };

/** Unlock $10 give and $10 get once, on the referee's first completed order. */
export function awardReferralCredits(input: {
  redemption: ReferralRedemptionRow | null;
  refereeId: string;
  orderId: string;
  orderCompleted: boolean;
  refereeCompletedOrdersIncludingThis: number;
}): AwardCheck {
  if (!input.redemption || input.redemption.refereeId !== input.refereeId) {
    return { ok: false, code: "no_redemption", message: "No referral is waiting on this order." };
  }
  if (!input.orderCompleted) {
    return { ok: false, code: "not_completed", message: "Credit unlocks when the first order is complete." };
  }
  if (input.redemption.status === "unlocked") {
    return { ok: true, awards: [], alreadyUnlocked: true };
  }
  if (input.refereeCompletedOrdersIncludingThis !== 1) {
    return { ok: false, code: "already_counted", message: "Referral credit is for the first completed order." };
  }
  return {
    ok: true,
    alreadyUnlocked: false,
    awards: [
      {
        userId: input.refereeId,
        cents: REFERRAL_GIVE_CENTS,
        reason: "referral_give",
        idempotencyKey: `referral_give:${input.redemption.refereeId}:${input.orderId}`,
      },
      {
        userId: input.redemption.referrerId,
        cents: REFERRAL_GET_CENTS,
        reason: "referral_get",
        idempotencyKey: `referral_get:${input.redemption.referrerId}:${input.orderId}`,
      },
    ],
  };
}

export function ledgerBalanceCents(entries: readonly { cents: number }[]): number {
  return entries.reduce((sum, row) => sum + row.cents, 0);
}
