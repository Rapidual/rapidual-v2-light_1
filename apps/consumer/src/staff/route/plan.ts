import type { ManifestStop } from "@rapidual/shared";
import { clockLabel } from "@rapidual/shared";

/**
 * The driver's day as the routing engine planned it, and how the app shows it.
 * The contract is docs/routing-api.md (routing.v1). Times are minutes from midnight, Pacific.
 * A plan is only an order and times. What each stop is, and whether it's done, comes from the route.
 */
export const PLANNED_KINDS = ["laundry_pickup", "laundry_return", "retail_store_pickup", "retail_dropoff", "depot_unload"] as const;
export type PlannedKind = (typeof PLANNED_KINDS)[number];

export interface PlannedStop {
  /** Null for a drop at WashHQ. That isn't one of the driver's stops. */
  id: string | null;
  kind: PlannedKind;
  etaMin: number;
  lateMin: number;
}

export interface DrivePlan {
  date: string;
  /** When the engine worked it out. */
  at: string;
  stops: PlannedStop[];
}

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : Number.NaN);
const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/** Null when any stop can't be read. Half a route in the wrong order is worse than none. */
function readStops(value: unknown, eta: string, late: string, wait?: string): PlannedStop[] | null {
  if (!Array.isArray(value)) return null;
  const out: (PlannedStop & { seq: number })[] = [];
  for (const row of value) {
    if (!isRow(row)) return null;
    const kind = PLANNED_KINDS.find((k) => k === row.kind);
    // Getting there early means waiting for the window the customer picked. The stop starts after that.
    const waited = wait ? num(row[wait]) : 0;
    const etaMin = num(row[eta]) + (Number.isFinite(waited) ? Math.max(0, waited) : 0);
    const seq = num(row.seq);
    if (!kind || !Number.isFinite(etaMin) || !Number.isFinite(seq)) return null;
    const id = kind !== "depot_unload" && typeof row.id === "string" && UUID.test(row.id) ? row.id : null;
    // A stop since deleted. There's nothing to show for it.
    if (kind !== "depot_unload" && id === null) continue;
    const lateMin = num(row[late]);
    out.push({ id, kind, etaMin, lateMin: Number.isFinite(lateMin) ? Math.max(0, lateMin) : 0, seq });
  }
  return out.sort((a, b) => a.seq - b.seq).map(({ seq: _seq, ...stop }) => stop);
}

export interface SavedAnswer { enabled: boolean; offers: boolean; plan: DrivePlan | null }

/** From my_route_plan(). Anything unexpected reads as off. */
export function readSaved(data: unknown, date: string): SavedAnswer {
  if (!isRow(data) || data.enabled !== true) return { enabled: false, offers: false, plan: null };
  const offers = data.offers === true;
  const plan = isRow(data.plan) ? data.plan : null;
  const stops = plan ? readStops(plan.stops, "eta_min", "late_min") : null;
  return { enabled: true, offers, plan: stops && stops.length > 0 && typeof plan?.computed_at === "string" ? { date, at: plan.computed_at, stops } : null };
}

/** From reoptimize-driver-route. */
export function readAnswer(data: unknown, date: string, now = new Date()): DrivePlan | null {
  if (!isRow(data) || !isRow(data.plan)) return null;
  const stops = readStops(data.plan.sequence, "etaMin", "lateMin", "waitMin");
  return stops && stops.length > 0 ? { date, at: now.toISOString(), stops } : null;
}

export type RouteRow =
  | { key: string; type: "stop"; stop: ManifestStop; planned: PlannedStop | null }
  | { key: string; type: "washhq"; planned: PlannedStop | null };

const isOpen = (s: ManifestStop) => s.status !== "done" && s.stopStatus !== "completed" && s.stopStatus !== "exception";

/**
 * What's left of the day, in order. The stop under way stays first. Anything the plan doesn't
 * know about goes last, in dispatch's order, and a store's bags are always picked up before the door.
 * `aboard` is how many laundry bags are in the car, which is what a drop at WashHQ is for.
 */
export function arrange(stops: readonly ManifestStop[], plan: DrivePlan | null, aboard: number): RouteRow[] {
  const open = new Map(stops.filter(isOpen).map((s) => [s.id, s]));
  const rows: RouteRow[] = [];
  let carrying = aboard > 0;
  let depots = 0;
  for (const planned of plan?.stops ?? []) {
    if (planned.kind === "depot_unload") {
      if (!carrying) continue;
      rows.push({ key: `washhq-${depots++}`, type: "washhq", planned });
      carrying = false;
      continue;
    }
    const stop = planned.id ? open.get(planned.id) : undefined;
    if (!stop) continue;
    open.delete(stop.id);
    if (stop.kind === "laundry_pickup") carrying = true;
    rows.push({ key: stop.id, type: "stop", stop, planned });
  }
  for (const stop of open.values()) rows.push({ key: stop.id, type: "stop", stop, planned: null });

  // Picked-up laundry always ends up at WashHQ, whether or not the engine has said when.
  const lastPickup = rows.findLastIndex((r) => r.type === "stop" && r.stop.kind === "laundry_pickup");
  if ((aboard > 0 || lastPickup >= 0) && !rows.slice(lastPickup + 1).some((r) => r.type === "washhq")) rows.push({ key: `washhq-${depots}`, type: "washhq", planned: null });

  const under = rows.findIndex((r) => r.type === "stop" && r.stop.stopStatus === "enroute");
  if (under > 0) rows.unshift(...rows.splice(under, 1));
  return pickupsFirst(rows);
}

function pickupsFirst(rows: RouteRow[]): RouteRow[] {
  const out = [...rows];
  for (let i = 0; i < out.length; i++) {
    const row = out[i]!;
    if (row.type !== "stop" || row.stop.kind !== "retail_dropoff" || !row.stop.orderId) continue;
    let last = -1;
    for (let j = i + 1; j < out.length; j++) {
      const other = out[j]!;
      if (other.type === "stop" && other.stop.kind === "retail_store_pickup" && other.stop.orderId === row.stop.orderId) last = j;
    }
    if (last < 0) continue;
    out.splice(i, 1);
    out.splice(last, 0, row);
    i--;
  }
  return out;
}

/** Past this, the next arrival time has clearly come and gone, so none of them can be right. */
export const SLIP_MIN = 10;

/** Whether the times can still be true. A plan for another day, or one the driver has fallen behind, shows an order and no times. */
export function timesHold(plan: DrivePlan | null, rows: readonly RouteRow[], date: string, nowMin: number): boolean {
  if (!plan || plan.date !== date) return false;
  const first = rows.find((r) => r.planned);
  if (!first?.planned) return false;
  // At the first stop already, so its own time has passed. The one after it decides.
  const underWay = first.type === "stop" && first.stop.stopStatus === "enroute";
  const next = underWay ? rows.slice(rows.indexOf(first) + 1).find((r) => r.planned)?.planned ?? first.planned : first.planned;
  return next.etaMin >= nowMin - SLIP_MIN;
}

/** "9:05 AM" from 545. */
export function etaLabel(min: number): string {
  const whole = Math.round(min);
  // Any day works. Only the clock shows, and noon UTC on it is never near a clock change.
  const at = new Date(Date.UTC(2026, 0, 5, 8 + Math.floor(whole / 60), ((whole % 60) + 60) % 60));
  return clockLabel(at);
}

/** For a customer. A plan is minutes off by nature, so "about" comes in fives, the same as the message on their phone. */
export const aboutLabel = (min: number) => `About ${etaLabel(Math.round(min / 5) * 5)}`;

/** Whether two plans put what they share in a different order. */
export function reordered(before: readonly string[], after: readonly string[]): boolean {
  const kept = new Set(after);
  const had = new Set(before);
  const a = before.filter((id) => kept.has(id));
  const b = after.filter((id) => had.has(id));
  return a.some((id, i) => id !== b[i]);
}
