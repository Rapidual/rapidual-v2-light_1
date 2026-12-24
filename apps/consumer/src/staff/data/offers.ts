import { supabase } from "@/lib/supabase";

export interface Offer {
  id: string;
  leg: "pickup" | "return";
  payCents: number;
  minutes: number;
  miles: number;
  awayMiles: number;
  bags: number;
  city: string | null;
  leaveAtDoor: boolean;
  /** Already on a route, so the minutes and miles are what this adds to it. */
  onRoute: boolean;
  /** From the server's clock, so a phone with the wrong time still counts down right. */
  secondsLeft: number;
}

export interface Trip {
  jobId: string;
  leg: "pickup" | "return";
  state: string;
  stopId: string;
  payCents: number;
  leaveAtDoor: boolean;
  /** Null until they've arrived. */
  waitSecondsLeft: number | null;
  waitFeeCents: number;
}

type Row = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v !== "" ? Number(v) : Number.NaN);
const rows = (data: unknown): Row[] => (Array.isArray(data) ? data.filter((r): r is Row => typeof r === "object" && r !== null) : []);
const legOf = (v: unknown): "pickup" | "return" => (v === "return" ? "return" : "pickup");

/** An offer with a missing number isn't shown. A driver decides on the pay and the time. */
export function readOffer(data: unknown): Offer | null {
  const r = rows(data)[0];
  if (!r || typeof r.id !== "string") return null;
  const offer: Offer = {
    id: r.id, leg: legOf(r.leg), payCents: num(r.pay_cents), minutes: num(r.trip_minutes), miles: num(r.trip_miles), awayMiles: num(r.away_miles),
    bags: num(r.bags), city: typeof r.city === "string" ? r.city : null, leaveAtDoor: r.leave_at_door === true, onRoute: r.on_route === true, secondsLeft: num(r.seconds_left),
  };
  const whole = [offer.payCents, offer.minutes, offer.miles, offer.awayMiles, offer.bags, offer.secondsLeft].every(Number.isFinite);
  return whole && offer.secondsLeft > 0 ? offer : null;
}

export function readTrips(data: unknown): Trip[] {
  return rows(data).flatMap((r) => (typeof r.job_id === "string" && typeof r.stop_id === "string" ? [{
    jobId: r.job_id, leg: legOf(r.leg), state: String(r.state), stopId: r.stop_id, payCents: num(r.pay_cents), leaveAtDoor: r.handoff === "leave_at_door",
    waitSecondsLeft: typeof r.wait_seconds_left === "number" ? r.wait_seconds_left : null,
    waitFeeCents: num(r.wait_fee_cents),
  }] : []));
}

const OFFLINE = "You're offline.";

/** False on any failure. A driver who can't be checked isn't offered trips, and their position isn't shared with the search. */
export async function canTakeOffers(): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("can_take_offers");
    return !error && data === true;
  } catch {
    return false;
  }
}

export async function loadOffer(): Promise<{ ok: true; offer: Offer | null; trips: Trip[] } | { ok: false }> {
  try {
    const [offer, trips] = await Promise.all([supabase.rpc("my_offer"), supabase.rpc("my_trips")]);
    if (offer.error || trips.error) return { ok: false };
    return { ok: true, offer: readOffer(offer.data), trips: readTrips(trips.data) };
  } catch {
    return { ok: false };
  }
}

/** "gone" means someone else has it, or time ran out. A lost signal is neither: the same tap can be sent again. */
export async function acceptOffer(id: string): Promise<{ result: "accepted"; jobId: string } | { result: "gone" } | { result: "failed"; message: string }> {
  try {
    const { data, error } = await supabase.rpc("accept_offer", { p_offer: id });
    // The database's own words are for us, not for someone driving.
    if (error) return { result: "failed", message: "That didn't go through. Tap Accept again." };
    const r = (data ?? {}) as Row;
    if (r.ok === true && typeof r.job_id === "string") return { result: "accepted", jobId: r.job_id };
    return r.reason === "offline" ? { result: "failed", message: "You're not online. Go online to take trips." } : { result: "gone" };
  } catch {
    return { result: "failed", message: "No signal. Tap Accept again." };
  }
}

const act = async (name: string, args: Row): Promise<{ message: string; hint: string } | null> => {
  try {
    const { error } = await supabase.rpc(name, args);
    if (!error) return null;
    // P0001 is a message we wrote for the driver. Anything else is a fault.
    return { message: error.code === "P0001" ? error.message : "That didn't go through. Try again.", hint: error.hint ?? "" };
  } catch {
    return { message: OFFLINE, hint: "" };
  }
};
export const declineOffer = (id: string) => act("decline_offer", { p_offer: id });
export const dropTrip = (jobId: string) => act("drop_job", { p_job: jobId, p_reason: null });
export const arriveAt = (jobId: string, reason: string | null) => act("arrive_at_job", { p_job: jobId, p_reason: reason });
export const noBags = (jobId: string) => act("no_bags_at_door", { p_job: jobId });

/** Where the driver is now, for the search. Null means it didn't send. False means the shift has ended. */
export async function heartbeat(at: { lat: number; lng: number }): Promise<boolean | null> {
  try {
    const { data, error } = await supabase.rpc("heartbeat", { p_lat: at.lat, p_lng: at.lng });
    return error ? null : data === true;
  } catch {
    return null;
  }
}
