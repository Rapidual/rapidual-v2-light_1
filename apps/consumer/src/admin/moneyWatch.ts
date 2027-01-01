import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";
import { supabase } from "@/lib/supabase";

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const KINDS = ["hold_ending", "hold_gone", "hold_left", "charge", "charge_unknown", "receipt", "refund", "refunded"] as const;
export type MoneyKind = (typeof KINDS)[number];
export interface MoneyProblem {
  key: string; kind: MoneyKind; urgent: boolean; intentId: string | null; orderId: string | null; shopOrderId: string | null; code: string; name: string; phone: string | null;
  /** What we wrote down, and what Stripe or the receipt says. */
  ours: number | null; theirs: number | null; dueAt: string | null;
  refundId: string | null; failed: boolean; detail: string | null; requestId: string | null; reason: string | null; note: string | null;
}
export interface MoneyWatch { on: boolean; checkedAt: string | null; live: boolean; holds: number; waiting: number; problems: MoneyProblem[] }

export function readWatch(v: unknown): MoneyWatch | null {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  if (!v.on) return { on: false, checkedAt: null, live: false, holds: 0, waiting: 0, problems: [] };
  const holds = num(v.holds), waiting = num(v.waiting);
  if (holds === null || waiting === null || !Array.isArray(v.problems)) return null;
  const problems = v.problems.filter(isRow).flatMap((p): MoneyProblem[] => {
    const key = text(p.key), kind = KINDS.find((k) => k === p.kind), detail = text(p.detail);
    // "new" and "pending" are how far a slow refund got. Anything else is why it failed.
    const slow = detail === "new" || detail === "pending";
    return key && kind ? [{ key, kind, urgent: p.urgent === true, intentId: text(p.intent_id), orderId: text(p.order_id), shopOrderId: text(p.shop_order_id), code: text(p.code) ?? "", name: text(p.name) ?? "Customer", phone: text(p.phone), ours: num(p.ours), theirs: num(p.theirs), dueAt: text(p.due_at),
      refundId: text(p.refund_id), failed: kind === "refund" && !slow, detail: slow ? null : detail, requestId: text(p.request_id), reason: text(p.reason), note: text(p.note) }] : [];
  });
  // One we can't read is a problem nobody would see.
  return problems.length === v.problems.length ? { on: true, checkedAt: text(v.checked_at), live: v.live === true, holds, waiting, problems } : null;
}
export const fetchMoney = () => ask("money_watch", readWatch);
export const handleMoney = (key: string, note: string) => tell("handle_money", { p_key: key, p_note: note.trim() });
export const resendStoreRefund = (refundId: string) => tell("retry_shop_refund", { p_refund: refundId });

const LOST = "That didn't go through. Try again.";
/** Null when it worked. Otherwise, what to say. */
async function watch(body: Record<string, string>): Promise<string | null> {
  try {
    const { data, error } = await supabase.functions.invoke("stripe-watch", { body });
    if (!error) return !isRow(data) ? LOST : data.ok === true ? null : text(data.message) ?? "Stripe didn't answer about all of them. Try again.";
    const said = await (error as { context?: Response }).context?.json?.().catch(() => null);
    return (isRow(said) ? text(said.message) : null) ?? LOST;
  } catch {
    return "You're offline. Try again.";
  }
}
export const checkStripe = () => watch({ action: "check" });
export const releaseHold = (intentId: string) => watch({ action: "release", intentId });
export const stripeLink = (intentId: string, live: boolean) => `https://dashboard.stripe.com/${live ? "" : "test/"}payments/${intentId}`;
