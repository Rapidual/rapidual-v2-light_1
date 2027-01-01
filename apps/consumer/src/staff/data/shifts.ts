import { supabase } from "@/lib/supabase";
import { noAnswer, saidWhy } from "@/lib/saidWhy";

/** Not "You're offline". Right above a button that says Go online, that reads as the shift. */
export const NO_SIGNAL = "There's no signal here. Move to where there is, and try again.";
const why = (error: unknown): string => (noAnswer(error) ? NO_SIGNAL : saidWhy(error, "That didn't go through. Try again."));

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export type ShiftRead = { ok: true; startedAt: string | null } | { ok: false; message: string };

/** The signed-in driver's open shift, from the server. */
export async function readShift(driverId: string): Promise<ShiftRead> {
  try {
    const { data, error } = await supabase
      .from("driver_shifts").select("started_at").eq("driver_id", driverId).is("ended_at", null).limit(1);
    if (error) return { ok: false, message: why(error) };
    return { ok: true, startedAt: text(data?.[0]?.started_at) };
  } catch {
    return { ok: false, message: NO_SIGNAL };
  }
}

export async function startShift(): Promise<ShiftRead> {
  try {
    const { data, error } = await supabase.rpc("go_online");
    if (error) return { ok: false, message: why(error) };
    const startedAt = text(data);
    return startedAt ? { ok: true, startedAt } : { ok: false, message: "The server didn't start a shift." };
  } catch {
    return { ok: false, message: NO_SIGNAL };
  }
}

export async function endShift(): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("go_offline");
    return error ? why(error) : null;
  } catch {
    return NO_SIGNAL;
  }
}

/** Drivers with an open shift. Empty when the read fails, so nobody is shown online by guess. */
export async function onlineDriverIds(): Promise<string[]> {
  const { data, error } = await supabase.from("driver_shifts").select("driver_id").is("ended_at", null);
  if (error || !data) return [];
  return data.flatMap((row) => (typeof row.driver_id === "string" ? [row.driver_id] : []));
}
