import { supabase } from "@/lib/supabase";
import { saidWhy } from "@/lib/saidWhy";

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export type ShiftRead = { ok: true; startedAt: string | null } | { ok: false; message: string };

/** The signed-in driver's open shift, from the server. */
export async function readShift(driverId: string): Promise<ShiftRead> {
  try {
    const { data, error } = await supabase
      .from("driver_shifts").select("started_at").eq("driver_id", driverId).is("ended_at", null).limit(1);
    if (error) return { ok: false, message: saidWhy(error, "That didn't go through. Try again.") };
    return { ok: true, startedAt: text(data?.[0]?.started_at) };
  } catch {
    return { ok: false, message: "You're offline." };
  }
}

export async function startShift(): Promise<ShiftRead> {
  try {
    const { data, error } = await supabase.rpc("go_online");
    if (error) return { ok: false, message: saidWhy(error, "That didn't go through. Try again.") };
    const startedAt = text(data);
    return startedAt ? { ok: true, startedAt } : { ok: false, message: "The server didn't start a shift." };
  } catch {
    return { ok: false, message: "You're offline." };
  }
}

export async function endShift(): Promise<string | null> {
  try {
    const { error } = await supabase.rpc("go_offline");
    return error ? saidWhy(error, "That didn't go through. Try again.") : null;
  } catch {
    return "You're offline.";
  }
}

/** Drivers with an open shift. Empty when the read fails, so nobody is shown online by guess. */
export async function onlineDriverIds(): Promise<string[]> {
  const { data, error } = await supabase.from("driver_shifts").select("driver_id").is("ended_at", null);
  if (error || !data) return [];
  return data.flatMap((row) => (typeof row.driver_id === "string" ? [row.driver_id] : []));
}
