import { dayLabel, clockLabel } from "@rapidual/shared";
import { ask, tell } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
/** What we'd look up before answering someone. */
export interface Context { topic: "laundry" | "concierge" | null; code: string; store: boolean; where: string | null; about: string[] }

const STAGE: Record<string, string> = { scheduled: "Booked", driver_enroute_pickup: "Driver on the way to pick up", picked_up: "Picked up", at_washhq: "At WashHQ", counted: "Counted", washing: "Washing", ready: "Clean", driver_enroute_delivery: "On the way back", delivered: "Delivered", placed: "Not bought yet", confirmed: "Bought", waiting: "Waiting for a driver", on_the_way: "On the way", problem: "Delivery problem", closed: "Closed", canceled: "Canceled", expired: "Expired" };
const LEG: Record<string, string> = { laundry_pickup: "Pickup", laundry_return: "Return", retail_store_pickup: "At the store", retail_dropoff: "Drop-off" };
function leg(v: Record<string, unknown>): string | null {
  const kind = LEG[String(v.kind)], date = text(v.date), at = text(v.at);
  if (!kind || !date) return null;
  const when = v.status === "completed" && at ? `done ${dayLabel(at)}, ${clockLabel(at)}` : v.status === "exception" ? "had a problem" : v.status === "enroute" ? "on the way now" : dayLabel(date);
  return `${kind}: ${when}, ${text(v.driver) ?? "no driver yet"}`;
}
export function readContext(v: unknown): ReadonlyMap<string, Context> | null {
  if (!Array.isArray(v)) return null;
  return new Map(v.filter(isRow).flatMap((c) => {
    const id = text(c.id), bags = num(c.bags), orders = num(c.orders), stage = text(c.stage);
    if (!id) return [];
    const legs = (Array.isArray(c.stops) ? c.stops : []).filter(isRow).map(leg).filter((x): x is string => x !== null);
    return [[id, { topic: c.topic === "laundry" || c.topic === "concierge" ? c.topic : null, code: text(c.code) ?? "", store: c.store === true, where: text(c.address),
      about: [[stage ? STAGE[stage] ?? null : null, bags ? `${bags} ${bags === 1 ? "bag" : "bags"}` : null, orders === null ? null : orders <= 1 ? "first order" : `${orders} orders with us`].filter(Boolean).join(", "), ...legs].filter(Boolean) }] as const];
  }));
}
export const fetchContext = () => ask("room_context", readContext);
export const answerHelp = (claim: string, words: string) => tell("answer_order_help", { p_claim: claim, p_text: words.trim() });
