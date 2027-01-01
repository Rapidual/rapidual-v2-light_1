import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { supabase } from "@/lib/supabase";

/** measured: on real roads. estimated: straight lines times 1.3, until it's measured. waiting: tonight. unmeasured: the map couldn't. no_address: WashHQ's isn't set. */
export type TripState = "measured" | "estimated" | "waiting" | "unmeasured" | "no_address";
export interface Trip { day: string; stores: number; state: TripState; miles: number | null }
export interface Everyone { trips: number; waiting: number; miles: number | null; co2Kg: number | null; since: string }
/** Trips the map service didn't answer for. Its own number, never added to what was measured. */
export interface Estimate { trips: number; miles: number; co2Kg: number | null }
export interface Story { on: boolean; ready: /** WashHQ's real address is set, so miles can be real. */ boolean; trips: number; waiting: number; miles: number | null; co2Kg: number | null; grams: number; source: string; sourceUrl: string; list: Trip[]; everyone: Everyone | null; estimate: Estimate | null; needs: number }
const OFF: Story = { on: false, ready: false, trips: 0, waiting: 0, miles: null, co2Kg: null, grams: 400, source: "", sourceUrl: "", list: [], everyone: null, estimate: null, needs: 5 };

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const STATES = ["measured", "estimated", "waiting", "unmeasured", "no_address"] as const;
/** Null when it isn't an answer we understand. A missing number is never read as zero. */
export function readStory(v: unknown): Story | null {
  if (!isRow(v) || typeof v.on !== "boolean") return null;
  if (!v.on) return OFF;
  const m = isRow(v.mine) ? v.mine : null, trips = num(m?.dual_days), waiting = num(m?.dual_days_pending_distance), f = isRow(m?.factor) ? m.factor : null;
  if (!m || trips === null || waiting === null) return null;
  const g = isRow(v.estimate) ? v.estimate : null, gTrips = num(g?.trips), gMiles = num(g?.miles);
  const e = isRow(v.everyone) ? v.everyone : null, eTrips = num(e?.trips), since = text(e?.since);
  // The server answers 0 miles when nothing was measured. That isn't a result.
  const some = (total: number, left: number, x: unknown) => (total - left > 0 ? num(x) : null);
  return {
    on: true, ready: m.depot_configured === true, trips, waiting, miles: some(trips, waiting, m.miles_saved), co2Kg: some(trips, waiting, m.co2_kg),
    grams: num(f?.value) ?? 400, source: text(f?.source) ?? "", sourceUrl: text(f?.source_url) ?? "", needs: num(v.needs) ?? 5,
    list: (Array.isArray(v.trips) ? v.trips.filter(isRow) : []).flatMap((t): Trip[] => { const day = text(t.day), state = STATES.find((s) => s === t.state); return day && state ? [{ day, state, stores: num(t.stores) ?? 0, miles: state === "measured" || state === "estimated" ? num(t.miles) : null }] : []; }),
    everyone: e && eTrips !== null && since ? { trips: eTrips, waiting: num(e.waiting) ?? 0, miles: some(eTrips, num(e.waiting) ?? 0, e.miles), co2Kg: some(eTrips, num(e.waiting) ?? 0, e.co2_kg), since } : null,
    estimate: g && gTrips && gMiles !== null ? { trips: gTrips, miles: gMiles, co2Kg: num(g.co2_kg) } : null,
  };
}
export const useStory = create<Story>()(persist((): Story => OFF, { name: "rapidual.impact-story", storage: createJSONStorage(() => AsyncStorage) }));
export const forgetStory = (): void => { useStory.setState(OFF); };
export async function refreshStory(): Promise<void> {
  try {
    const { data, error, status } = await supabase.rpc("impact_story");
    // An older server doesn't have it, and that's off. No answer changes nothing.
    const found = error ? (status === 404 ? OFF : null) : readStory(data);
    if (found) useStory.setState(found);
  } catch {
    // No signal. Keep what we had.
  }
}

const LB = 2.20462;
/** "3.8 miles", and "1 mile". */
export const milesOf = (n: number): string => { const x = n.toLocaleString("en-US", { maximumFractionDigits: 1 }); return `${x} ${x === "1" ? "mile" : "miles"}`; };
export const poundsOf = (kg: number): string => (kg * LB).toLocaleString("en-US", { maximumFractionDigits: 1 });
/** What the card says first. Only what happened, or plainly that nothing has yet. */
export function headline(s: Story): { title: string; body: string } {
  if (s.trips === 0) return { title: "One trip, not two", body: "When a store order rides along with your laundry, one van does both. That's less traffic and less CO₂ in Orange County. Your first one starts your count." };
  const n = `${s.trips} shared ${s.trips === 1 ? "trip" : "trips"}`;
  if (!s.ready) return { title: n, body: "Your laundry and a store order, on one route. We'll add the miles and CO₂ once we can measure them from WashHQ." };
  const e = s.estimate, guess = e && e.miles > 0 ? e : null;
  if (s.miles === null) {
    if (guess) return { title: `About ${milesOf(guess.miles)} not driven`, body: `An estimate, from ${guess.trips} shared ${guess.trips === 1 ? "trip" : "trips"}. We'll swap in the real road miles once we have them.` };
    // Only promise tomorrow for a route tonight's job will measure.
    return { title: n, body: s.list.some((t) => t.state === "waiting") ? "We measure each route the night after. Check back tomorrow." : "Your laundry and a store order, on one route. We couldn't measure the miles, so we don't show any." };
  }
  if (s.miles <= 0) return { title: n, body: "So far, sharing the route hasn't been shorter than two trips. We count it either way." };
  const measured = s.trips - s.waiting, rest = s.waiting;
  return { title: `${milesOf(s.miles)} not driven`, body: `From ${measured} shared ${measured === 1 ? "trip" : "trips"}, measured on real roads.${rest > 0 ? ` ${rest} more ${rest === 1 ? "isn't" : "aren't"} in this yet.` : ""}` };
}
