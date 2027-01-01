/** A tip from a shared link: paid on its own card, once a delivery, and all of it the driver's. The database checks the same limits. */

export const LINK_TIP_PRESETS_CENTS = [200, 400, 600] as const;
export const LINK_TIP_MIN_CENTS = 100;
export const LINK_TIP_MAX_CENTS = 10_000;

/** What the page may show. `amountCents` only comes to the link that paid. */
export interface LinkTip {
  /** off: no tip section. busy: one is being paid right now. */
  state: "off" | "open" | "busy" | "paid";
  tipId?: string;
  amountCents?: number;
  paidAt?: string;
  ref?: string;
}

export function linkTipCents(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= LINK_TIP_MIN_CENTS && value <= LINK_TIP_MAX_CENTS ? value : null;
}
/** "7", "7.5", "$7.50". Null for anything else, and for less than a dollar or more than a hundred. */
export function parseTipDollars(typed: string): number | null {
  const m = /^\$?\s*(\d{1,3})(?:\.(\d{1,2}))?$/.exec(typed.trim());
  return m ? linkTipCents(Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0"))) : null;
}

export type LinkTipCode = "amount" | "declined" | "insufficient_funds" | "expired_card" | "incorrect_cvc" | "busy" | "limit" | "closed" | "unknown" | "tips_off" | "invalid";
/** What to tell them. Never why a bank said no, past what they can fix. */
export function linkTipMessage(code: LinkTipCode): string {
  switch (code) {
    case "amount": return "Tips can be $1 to $100.";
    case "insufficient_funds": return "That card doesn't have enough on it. Nothing was charged. Try another card.";
    case "expired_card": return "That card has expired. Nothing was charged. Try another card.";
    case "incorrect_cvc": return "The security code doesn't match. Nothing was charged. Check it and try again.";
    case "declined": return "The bank said no to that card. Nothing was charged. Try another card.";
    case "busy": return "A tip for this delivery is being paid right now. Give it a minute.";
    case "limit": return "That's too many tries for today. Nothing was charged. Call us and we'll help.";
    case "closed": return "Tips aren't open for this delivery.";
    case "tips_off": return "Tips aren't open right now. Nothing was charged.";
    case "invalid": return "That didn't come through. Nothing was charged. Reload the page and try again.";
    case "unknown": return "We lost the connection before the bank answered. Don't pay again yet. We're checking.";
  }
}
