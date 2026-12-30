import { hand, toCsv } from "@/admin/sameday/export";
import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";
import { formatUsd } from "@/staff/lib/money";

export const KINDS = [{ key: "building", label: "Building" }, { key: "concierge", label: "Concierge" }, { key: "business", label: "Business" }, { key: "campaign", label: "Campaign" }] as const;
export type CodeKind = (typeof KINDS)[number]["key"];
export type CodeState = "on" | "stopped" | "ended" | "full";
export interface PartnerCode {
  code: string; partner: string; kind: CodeKind; percent: number | null; cents: number | null; firstOnly: boolean; max: number | null; ends: string | null; active: boolean; state: CodeState;
  uses: number; paid: number; newCustomers: number; cameBack: number; offCents: number; chargedCents: number; refundedCents: number; paidToThem: number;
  /** What each new customer cost. Null until there's one. */
  costEach: number | null;
  /** Paid orders where the card, the order, and the code don't agree. */
  unmatched: number;
}
export interface CodeBoard { on: boolean; codes: PartnerCode[] }

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
export function readCodes(v: unknown): CodeBoard | null {
  if (!isRow(v) || typeof v.on !== "boolean" || !Array.isArray(v.codes)) return null;
  const codes = v.codes.filter(isRow).flatMap((c): PartnerCode[] => {
    const code = text(c.code), partner = text(c.partner), kind = KINDS.find((k) => k.key === c.kind)?.key, state = (["on", "stopped", "ended", "full"] as const).find((s) => s === c.state);
    const n = [c.uses, c.paid, c.new_customers, c.came_back, c.off_cents, c.charged_cents, c.refunded_cents, c.paid_cents, c.unmatched].map(num);
    if (!code || !partner || !kind || !state || n.some((x) => x === null) || (num(c.percent) === null) === (num(c.cents) === null)) return [];
    const [uses, paid, newCustomers, cameBack, offCents, chargedCents, refundedCents, paidToThem, unmatched] = n as number[];
    return [{ code, partner, kind, state, percent: num(c.percent), cents: num(c.cents), firstOnly: c.first_only !== false, max: num(c.max_uses), ends: text(c.ends_on), active: c.active === true, uses: uses!, paid: paid!, newCustomers: newCustomers!, cameBack: cameBack!, offCents: offCents!, chargedCents: chargedCents!, refundedCents: refundedCents!, paidToThem: paidToThem!, unmatched: unmatched!, costEach: num(c.cost_each_cents) }];
  });
  // One we can't read would be missing from the totals, so nothing shows instead.
  return codes.length === v.codes.length ? { on: v.on, codes } : null;
}
export const fetchCodes = () => ask("partner_report", readCodes);

export interface NewCode { code: string; partner: string; kind: CodeKind; percent: number | null; cents: number | null; firstOnly: boolean; max: number | null; ends: string | null }
export const makeCode = (c: NewCode): Promise<string | null> => tell("make_partner_code", { p_code: c.code, p_partner: c.partner, p_kind: c.kind, p_percent: c.percent, p_cents: c.cents, p_first_only: c.firstOnly, p_max: c.max, p_ends: c.ends });
/** Everything but the amount. */
export const changeCode = (code: string, to: { active: boolean; max: number | null; ends: string | null; paidToThem: number }): Promise<string | null> => tell("change_partner_code", { p_code: code, p_active: to.active, p_max: to.max, p_ends: to.ends, p_paid_cents: to.paidToThem });

export const offWords = (c: { percent: number | null; cents: number | null }): string => (c.percent !== null ? `${c.percent}% off` : `${formatUsd(c.cents ?? 0)} off`);
/** Something a front desk can paste. Scheduled pickups only, because that's where a code goes. */
export const inviteWords = (c: PartnerCode): string => `Use ${c.code} for ${offWords(c)} your ${c.firstOnly ? "first " : ""}Rapidual laundry pickup. In the app, tap Add Promo Code on Home, then schedule a pickup.`;
/** "1,200" and "1200" are both fine. Blank is no limit. */
export const wholeTyped = (typed: string): number | null | "bad" => { const t = typed.trim().replace(/,/g, ""); return t === "" ? null : /^\d{1,6}$/.test(t) && Number(t) > 0 ? Number(t) : "bad"; };

/** Null when it was handed over. Otherwise, what to say. */
export async function exportCodes(codes: readonly PartnerCode[], day: string): Promise<string | null> {
  try {
    await hand(`partner-codes-${day}.csv`, toCsv(codes.map((c) => ({ code: c.code, partner: c.partner, kind: c.kind, takes_off: offWords(c), first_pickup_only: c.firstOnly, state: c.state, last_day: c.ends, limit: c.max, used: c.uses, paid_orders: c.paid, new_customers: c.newCustomers, came_back: c.cameBack, discount_cents: c.offCents, paid_to_partner_cents: c.paidToThem, charged_cents: c.chargedCents, refunded_cents: c.refundedCents, cost_per_new_customer_cents: c.costEach, orders_that_dont_match: c.unmatched }))));
    return null;
  } catch {
    return "The file didn't open. Try again.";
  }
}
