import { create } from "zustand";
import type { BagCustody, DriverManifest, StopException } from "@rapidual/shared";
import { NEXT_BAG_CUSTODY, nextSeqForDriver, type DispatchWorld } from "@rapidual/utils";
import { dbError, loadLiveOps, submitBagCount, supabaseConfigured, type StaffProfile } from "@/data/ops";
import { ocToday } from "@/lib/ocDate";
import { toManifest } from "@/lib/project";
import type { Roles } from "@/lib/roles";
import { supabase } from "@/lib/supabase";

const NOT_SAVED = "You're offline. Nothing was saved. Try again.";

/** RLS refuses by matching no row, with no error. That is not a save. */
const gone = (rows: unknown[] | null) => (rows && rows.length > 0 ? null : "This stop isn't on your route anymore.");

/** Each action returns null when the server saved it, or the message to show. */
type Action = Promise<string | null>;

interface OpsState {
  world: DispatchWorld;
  manifest: DriverManifest;
  /** Signed in, and the server has answered at least once. */
  live: boolean;
  ready: boolean;
  /** A read is in flight. */
  hydrating: boolean;
  error: string | null;
  userId: string;
  driverName: string;
  roles: Roles;
  drivers: StaffProfile[];
  hydrate: () => Promise<void>;
  acceptRoute: () => Action;
  scanStop: (stopId: string, tag: string) => Action;
  startStop: (stopId: string) => Action;
  completeStop: (stopId: string) => Action;
  markException: (stopId: string, exception: StopException, note?: string) => Action;
  saveProof: (stopId: string, path: string) => Action;
  intakeScan: (tag: string) => Action;
  recordCount: (orderId: string, count: number) => Promise<{ saved: boolean; message: string | null }>;
  advanceBags: (orderId: string, to: BagCustody) => Action;
  assignStop: (stopId: string, driverId: string, serviceDate?: string) => Action;
}

const withWorld = (who: { userId: string; driverName: string }, world: DispatchWorld): Pick<OpsState, "world" | "manifest"> => ({
  world,
  manifest: toManifest(world, who.userId, who.driverName),
});

const emptyWorld: DispatchWorld = { stops: [], bags: [] };

/** Nobody signed in. The next person must not see this one's route or role. */
const nobody = {
  live: false,
  hydrating: false,
  error: null as string | null,
  userId: "",
  driverName: "Driver",
  roles: { driver: false, washhq: false, admin: false } as Roles,
  drivers: [] as StaffProfile[],
  ...withWorld({ userId: "", driverName: "Driver" }, emptyWorld),
};
let hydrateTicket = 0;

export const useOps = create<OpsState>((set, get) => ({
  ...nobody,
  ready: false,

  hydrate: async () => {
    const ticket = ++hydrateTicket;
    if (!supabaseConfigured()) {
      set({ ...nobody, ready: true, error: "Supabase isn't configured." });
      return;
    }
    set({ hydrating: true });
    const loaded = await loadLiveOps();
    if (ticket !== hydrateTicket) return;
    if (loaded.mode === "offline") {
      set({ ...nobody, ready: true });
      return;
    }
    if (loaded.mode === "error") {
      // Out of signal keeps the route that is already loaded.
      set({ ready: true, hydrating: false, error: loaded.message });
      return;
    }
    set({
      live: true,
      ready: true,
      hydrating: false,
      error: null,
      userId: loaded.userId,
      driverName: loaded.driverName,
      roles: loaded.roles,
      drivers: loaded.drivers,
      ...withWorld(loaded, loaded.world),
    });
  },

  acceptRoute: () =>
    save(get, async () => {
      const { error } = await supabase.rpc("accept_route", { p_date: ocToday() });
      return dbError(error);
    }),

  scanStop: (stopId, tag) =>
    save(get, async () => {
      const { error } = await supabase.from("stop_scans").insert({ stop_id: stopId, tag_id: tag.trim() });
      return dbError(error, true);
    }),

  startStop: (stopId) =>
    save(get, async () => {
      const { data, error } = await supabase.from("stops").update({ status: "enroute" }).eq("id", stopId).select("id");
      return error ? dbError(error) : gone(data);
    }),

  completeStop: (stopId) =>
    save(get, async () => {
      const { data, error } = await supabase.from("stops").update({ status: "completed" }).eq("id", stopId).select("id");
      return error ? dbError(error) : gone(data);
    }),

  markException: (stopId, exception, note) =>
    save(get, async () => {
      const { data, error } = await supabase.from("stops").update({
        status: "exception",
        exception,
        exception_note: note?.trim() || null,
      }).eq("id", stopId).select("id");
      return error ? dbError(error) : gone(data);
    }),

  saveProof: (stopId, path) =>
    save(get, async () => {
      const { error } = await supabase.from("stops").update({ proof_photo_path: path }).eq("id", stopId);
      return dbError(error);
    }),

  intakeScan: (tag) =>
    save(get, async () => {
      const { data, error } = await supabase.from("bags").select("id, custody").ilike("tag_id", tag.trim()).maybeSingle();
      if (error) return error.message;
      if (!data) return "Unknown bag tag";
      if (data.custody !== "picked_up") return `Bag is already ${String(data.custody).replaceAll("_", " ")}`;
      const updated = await supabase.from("bags").update({ custody: "at_washhq" }).eq("id", data.id);
      return dbError(updated.error);
    }),

  recordCount: async (orderId, count) => {
    const stop = (message: string) => ({ saved: false, message });
    if (!Number.isInteger(count) || count < 1 || count > 40) return stop("Enter a bag count from 1 to 40");
    const { live, roles, world } = get();
    if (!live) return stop(NOT_SAVED);
    if (!roles.washhq && !roles.admin) return stop("Only WashHQ can record the bag count");
    const existing = world.bags.filter((b) => b.orderId === orderId);
    if (existing.some((b) => b.custody === "picked_up")) return stop("Scan every bag in before recording the count");
    if (!existing.some((b) => b.custody === "at_washhq" || b.custody === "counted")) return stop("No bags are at WashHQ to count");

    if (count > existing.length) {
      const issued = await supabase.rpc("ensure_bag_count", { p_order: orderId, p_count: count });
      if (issued.error) return stop(issued.error.message);
    }
    const charged = await submitBagCount(orderId, count);
    // Bags move on only after the server has the count. Otherwise they are washed and never billed.
    if (charged.status === "not_saved") return stop(charged.message);
    const fresh = await supabase.from("bags").select("id, custody").eq("order_id", orderId);
    let moved = fresh.error?.message ?? null;
    for (const bag of fresh.data ?? []) {
      if (bag.custody !== "at_washhq") continue;
      const updated = await supabase.from("bags").update({ custody: "counted" }).eq("id", bag.id);
      moved = updated.error?.message ?? moved;
    }
    await get().hydrate();
    return { saved: true, message: moved ?? charged.message };
  },

  advanceBags: (orderId, to) =>
    save(get, async () => {
      const { data, error } = await supabase.from("bags").select("id, custody").eq("order_id", orderId);
      if (error) return error.message;
      const targets = (data ?? []).filter((bag) => NEXT_BAG_CUSTODY[bag.custody as BagCustody] === to);
      if (targets.length === 0) return "No bags are ready for that stage";
      for (const bag of targets) {
        const updated = await supabase.from("bags").update({ custody: to }).eq("id", bag.id);
        if (updated.error) return updated.error.message;
      }
      return null;
    }),

  assignStop: (stopId, driverId, serviceDate) =>
    save(get, async () => {
      const date = serviceDate ?? get().world.stops.find((s) => s.id === stopId)?.serviceDate ?? ocToday();
      const seq = nextSeqForDriver(get().world.stops, driverId, date);
      const { error } = await supabase.from("stops").update({
        assigned_driver_id: driverId,
        service_date: date,
        seq,
      }).eq("id", stopId);
      return dbError(error);
    }),
}));

/** Writes to the server, then reads the world back. Nothing is shown as done before the server has it. */
async function save(get: () => OpsState, write: () => Promise<string | null>): Promise<string | null> {
  if (!get().live) return NOT_SAVED;
  try {
    const message = await write();
    if (message) return message;
  } catch {
    return NOT_SAVED;
  }
  await get().hydrate();
  return null;
}

/** Existing screens read the projected manifest from this store. */
export const useManifest = useOps;
