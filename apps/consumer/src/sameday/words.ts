import { dayLabel, pacificDate, timeLabel, weekdayLabel } from "@rapidual/shared";
import type { LaundryRun, Quote, Shop } from "./data";
import { money, short } from "./parts";

/** "Order by 4 PM, get it today", from the server's own clock and hours. */
export function hoursWords(shop: Shop): string {
  if (shop.dayOff) return "No deliveries today. Come back tomorrow.";
  if (shop.open) return `Order by ${timeLabel(shop.cutoff)}, get it today`;
  return `Orders open at ${timeLabel(shop.from)}. The last is at ${timeLabel(shop.cutoff)}.`;
}
/** "today", "tomorrow", or "Tuesday". */
export function dayWord(date: string, now = Date.now()): string {
  const today = pacificDate(new Date(now)), tomorrow = pacificDate(new Date(now + 86_400_000));
  return date === today ? "today" : date === tomorrow ? "tomorrow" : weekdayLabel(date);
}
export const runWords = (run: LaundryRun): string => `Your laundry ${run.pickup ? "pickup" : "delivery"} is ${dayWord(run.date)}. These stores are on the way, so delivery is ${short(run.feeCents)}, not ${short(run.usualCents)}.`;

const REASONS: Record<NonNullable<Quote["problem"]>, (q: Quote, shop: Shop | null) => string> = {
  off: () => "Same-day stores aren't open yet. We'll keep your cart.",
  address: () => "Check the pin on this address first.",
  area: () => "We don't deliver to this address yet.",
  closed: (q) => `We don't deliver ${dayWord(q.deliverOn)}. We'll keep your cart.`,
  early: (_q, s) => `Orders open at ${s ? timeLabel(s.from) : "8 AM"}. We'll keep your cart.`,
  cutoff: (_q, s) => `Today's last order was at ${s ? timeLabel(s.cutoff) : "4 PM"}. We'll keep your cart.`,
  run: () => "That laundry trip isn't coming up anymore. Choose delivery today instead.",
  gone: () => "Something here isn't for sale anymore.",
  qty: (q) => `That's more ${q.name ?? "of one item"} than we can buy at once.`,
  retailers: (_q, s) => (s && s.maxRetailers > 1 ? `One trip can be from ${s.maxRetailers} stores at most. Take one out.` : "One trip is one store. Take the others out."),
  cap: (q) => `The most in one order is ${short(q.capCents)}, before tax. Take something out.`,
  minimum: (q) => `Add ${money(q.minimumCents - q.itemsCents)} more. The smallest order is ${short(q.minimumCents)}.`,
  branch: () => "No store near you is open for this. We'll keep your cart.",
};
export const reasonFor = (q: Quote, shop: Shop | null): string | null => (q.problem ? REASONS[q.problem](q, shop) : null);
/** "Today", or "Tue, Dec 29, with your laundry". */
export const whenWords = (date: string, withLaundry: boolean, now = Date.now()): string => { const d = dayWord(date, now); return `${d === "today" || d === "tomorrow" ? d[0]!.toUpperCase() + d.slice(1) : dayLabel(date)}${withLaundry ? ", with your laundry" : ""}`; };
