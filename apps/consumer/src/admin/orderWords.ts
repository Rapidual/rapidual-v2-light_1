import type { OrderDetail, OrderRefund, OrderRow } from "@/admin/data";
import { currency, stageLabel } from "@rapidual/utils";
import { REPORT_ISSUE_LABEL, isReportIssue, type OrderStage } from "@rapidual/shared";

export const money = (cents: number) => currency(cents / 100);

type Paid = Pick<OrderRow, "counted" | "amountCents" | "paid" | "paymentStatus">;
/** Where the money is, in a few words. `bad` needs someone to do something. */
export function payment(o: Paid): { text: string; bad: boolean } {
  if (o.paymentStatus === "canceled") return { text: "Canceled", bad: false };
  if (!o.counted) return { text: "Not counted yet", bad: false };
  if (o.paid) return { text: "Paid", bad: false };
  if (o.paymentStatus === "charging" || o.paymentStatus === "processing") return { text: "Charge in progress", bad: false };
  if (o.paymentStatus === "authentication_required") return { text: "Their bank wants them to approve it", bad: true };
  return { text: "Not paid", bad: true };
}
export const stageOf = (stage: string) => stageLabel(stage as OrderStage) ?? stage;
export const issueOf = (issue: string) => REPORT_ISSUE_LABEL[isReportIssue(issue) ? issue : "other"];

export const REASONS = [
  { id: "quality", title: "Not clean enough", detail: "Free rewash or a full refund, within 48 hours of delivery" },
  { id: "damage", title: "Something was damaged", detail: "Up to $100 an order" },
  { id: "late", title: "It came back late" },
  { id: "other", title: "Something else" },
] as const;
export const reasonOf = (r: string) => (r === "bag_count" ? "Bag count was too high" : REASONS.find((x) => x.id === r)?.title ?? "Something else");
export const REFUND_STATUS: Record<OrderRefund["status"], string> = { new: "Not confirmed by Stripe", pending: "On its way", succeeded: "Refunded", failed: "Didn't go through" };

/** "12.50" to 1250. Null for anything that isn't an amount of money. */
export function cents(typed: string): number | null {
  const t = typed.replace(/[$,\s]/g, "");
  return /^\d{1,5}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
}
/** The most this reason can give back. */
export function most(o: Pick<OrderDetail, "refundableCents" | "refunds">, reason: string | null): number {
  if (reason !== "damage") return o.refundableCents;
  const used = o.refunds.filter((r) => r.reason === "damage" && r.status !== "failed").reduce((n, r) => n + r.cents, 0);
  return Math.max(0, Math.min(o.refundableCents, 10_000 - used));
}
