import { ask } from "@/staff/data/benefits";
import { isRow } from "@/staff/data/driverPay";

const STATES = ["measured", "estimated", "waiting", "partial", "failed", "no_address"] as const;
export interface ProofRow { day: string; driver: string; laundry: number; stores: number; stops: number; state: (typeof STATES)[number]; orders: string[]; error: string | null; measuredAt: string | null; combined: number | null; laundryMiles: number | null; storeMiles: number | null; saved: number | null }
export interface Proof { on: boolean; confirmed: boolean; washhq: string | null; addsUp: boolean; homes: number; needs: number; trips: number; miles: number | null; co2Kg: number | null; rows: ProofRow[] }
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
export function readProof(v: unknown): Proof | null {
  if (!isRow(v) || !isRow(v.total) || !Array.isArray(v.rows)) return null;
  const trips = num(v.total.dual_days);
  if (trips === null) return null;
  return {
    on: v.on === true, confirmed: v.total.depot_configured === true, washhq: text(v.washhq), addsUp: v.adds_up === true, homes: num(v.homes) ?? 0, needs: num(v.needs) ?? 5, trips, miles: num(v.total.miles_saved), co2Kg: num(v.total.co2_kg),
    rows: v.rows.filter(isRow).flatMap((r): ProofRow[] => {
      const day = text(r.day), state = STATES.find((s) => s === r.state);
      return day && state ? [{ day, state, driver: text(r.driver) ?? "Driver", laundry: num(r.laundry) ?? 0, stores: num(r.stores) ?? 0, stops: num(r.stops) ?? 0, orders: Array.isArray(r.orders) ? r.orders.flatMap((o) => text(o) ?? []) : [], error: text(r.error), measuredAt: text(r.measured_at), combined: num(r.combined_miles), laundryMiles: num(r.laundry_miles), storeMiles: num(r.store_miles), saved: num(r.saved_miles) }] : [];
    }),
  };
}
export const fetchProof = (from: string, to: string) => ask("impact_proof", readProof, { p_from: from, p_to: to });
export const proofRows = (p: Proof) => p.rows.map((r) => ({ day: r.day, driver: r.driver, laundry_stops: r.laundry, store_pickups: r.stores, stops: r.stops, state: r.state, together_miles: r.combined, laundry_alone_miles: r.laundryMiles, stores_alone_miles: r.storeMiles, saved_miles: r.saved, measured_at: r.measuredAt, error: r.error, orders: r.orders.join(" ") }));
