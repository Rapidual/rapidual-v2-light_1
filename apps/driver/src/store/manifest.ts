import { create } from "zustand";
import type { DriverManifest, StopException } from "@rapidual/shared";
import type { BagCustody } from "@rapidual/shared";
import {
  NEXT_BAG_CUSTODY,
  applyAdvanceMatching,
  applyAssign,
  applyBagMove,
  applyComplete,
  applyEnroute,
  applyException,
  applyScan,
  bagTagId,
  nextSeqForDriver,
  type Actor,
  type DispatchWorld,
} from "@rapidual/utils";
import { dbError, loadLiveOps, submitBagCount, supabaseConfigured } from "@/data/ops";
import { ocToday } from "@/lib/ocDate";
import { manifestDriverId, toManifest } from "@/lib/project";
import { supabase } from "@/lib/supabase";
import { DEMO_DRIVER_ID, DEMO_DRIVERS, demoWorld } from "@/mock/route";

export type Desk = "driver" | "washhq" | "admin";

interface Roles {
  driver: boolean;
  washhq: boolean;
  admin: boolean;
}

interface OpsState {
  world: DispatchWorld;
  manifest: DriverManifest;
  live: boolean;
  /** On-device sample day. Never true once Supabase keys are set. */
  sample: boolean;
  ready: boolean;
  error: string | null;
  userId: string;
  driverName: string;
  roles: Roles;
  desk: Desk;
  drivers: { id: string; name: string }[];
  hydrate: () => Promise<void>;
  setDesk: (desk: Desk) => void;
  scanStop: (stopId: string, tag: string) => Promise<string | null>;
  startStop: (stopId: string) => Promise<string | null>;
  completeStop: (stopId: string) => Promise<string | null>;
  markException: (stopId: string, exception: StopException, note?: string) => Promise<string | null>;
  saveProof: (stopId: string, path: string) => Promise<void>;
  intakeScan: (tag: string) => Promise<string | null>;
  recordCount: (orderId: string, count: number) => Promise<string | null>;
  advanceBags: (orderId: string, to: BagCustody) => Promise<string | null>;
  assignStop: (stopId: string, driverId: string, serviceDate?: string) => Promise<string | null>;
}

function actorOf(state: Pick<OpsState, "live" | "desk" | "userId" | "roles">): Actor {
  if (!state.live) {
    if (state.desk === "admin") return { userId: "ops_demo", isAdmin: true, isDriver: false, isWashhq: false };
    if (state.desk === "washhq") return { userId: "plant_demo", isAdmin: false, isDriver: false, isWashhq: true };
    return { userId: DEMO_DRIVER_ID, isAdmin: false, isDriver: true, isWashhq: false };
  }
  return {
    userId: state.userId,
    isDriver: state.roles.driver,
    isWashhq: state.roles.washhq,
    isAdmin: state.roles.admin,
  };
}

function withWorld(
  state: Pick<OpsState, "live" | "userId" | "driverName">,
  world: DispatchWorld,
): Pick<OpsState, "world" | "manifest"> {
  return {
    world,
    manifest: toManifest(world, manifestDriverId(state.live, state.userId), state.driverName, state.live),
  };
}

const configured = supabaseConfigured();
const seed = configured ? { stops: [], bags: [] } : demoWorld();
let hydrateTicket = 0;

export const useOps = create<OpsState>((set, get) => ({
  world: seed,
  manifest: toManifest(seed, DEMO_DRIVER_ID, configured ? "Driver" : "Marisol R.", configured),
  live: false,
  sample: !configured,
  ready: false,
  error: null,
  userId: DEMO_DRIVER_ID,
  driverName: "Marisol R.",
  roles: { driver: true, washhq: true, admin: true },
  desk: "driver",
  drivers: DEMO_DRIVERS,

  hydrate: async () => {
    const ticket = ++hydrateTicket;
    const stale = () => ticket !== hydrateTicket;
    if (!supabaseConfigured()) {
      if (get().ready) return;
      const world = demoWorld();
      const base = {
        live: false,
        sample: true,
        ready: true,
        error: null,
        userId: DEMO_DRIVER_ID,
        driverName: "Marisol R.",
        roles: { driver: true, washhq: true, admin: true },
        drivers: DEMO_DRIVERS,
      };
      set({ ...base, ...withWorld({ ...get(), ...base }, world) });
      return;
    }
    const loaded = await loadLiveOps();
    if (stale()) return;
    if (loaded.mode === "offline") {
      const empty = { stops: [], bags: [] };
      const base = { ...get(), ready: true, live: false, sample: false, error: null };
      set({ ...base, ...withWorld(base, empty) });
      return;
    }
    if (loaded.mode === "error") {
      const world = { stops: [], bags: [] };
      const base = { ...get(), live: true, sample: false, ready: true, error: loaded.message, world };
      set({ ...base, ...withWorld(base, world) });
      return;
    }
    const desk: Desk = loaded.roles.driver ? "driver" : loaded.roles.washhq ? "washhq" : "admin";
    const base = {
      live: true,
      sample: false,
      ready: true,
      error: null,
      userId: loaded.userId,
      driverName: loaded.driverName,
      roles: loaded.roles,
      drivers: loaded.drivers,
      desk: get().ready ? get().desk : desk,
    };
    set({ ...base, ...withWorld({ ...get(), ...base }, loaded.world) });
  },

  setDesk: (desk) => set({ desk }),

  scanStop: (stopId, tag) =>
    run(get, set, (world, actor) => applyScan(world, stopId, tag, actor), async () => {
      const { error } = await supabase.from("stop_scans").insert({ stop_id: stopId, tag_id: tag.trim() });
      return dbError(error, true);
    }),

  startStop: (stopId) =>
    run(get, set, (world, actor) => applyEnroute(world, stopId, actor), async () => {
      const { error } = await supabase.from("stops").update({ status: "enroute" }).eq("id", stopId);
      return dbError(error);
    }),

  completeStop: (stopId) =>
    run(get, set, (world, actor) => applyComplete(world, stopId, actor), async () => {
      const { error } = await supabase.from("stops").update({ status: "completed" }).eq("id", stopId);
      return dbError(error);
    }),

  markException: (stopId, exception, note) =>
    run(get, set, (world, actor) => applyException(world, stopId, exception, note, actor), async () => {
      const { error } = await supabase.from("stops").update({
        status: "exception",
        exception,
        exception_note: note?.trim() || null,
      }).eq("id", stopId);
      return dbError(error);
    }),

  saveProof: async (stopId, path) => {
    const state = get();
    if (state.live) {
      await supabase.from("stops").update({ proof_photo_path: path }).eq("id", stopId);
    }
    const world = structuredClone(state.world);
    const stop = world.stops.find((s) => s.id === stopId);
    if (stop) stop.proofPhotoPath = path;
    set(withWorld(state, world));
  },

  intakeScan: (tag) =>
    run(get, set, (world, actor) => {
      const bag = world.bags.find((b) => b.tagId.toUpperCase() === tag.trim().toUpperCase());
      if (!bag) return { ok: false, message: "Unknown bag tag" };
      if (bag.custody !== "picked_up") {
        return { ok: false, message: `Bag ${bag.tagId} is already ${bag.custody.replaceAll("_", " ")}` };
      }
      return applyBagMove(world, bag.tagId, "at_washhq", actor);
    }, async () => {
      const { data, error } = await supabase.from("bags").select("id, custody").ilike("tag_id", tag.trim()).maybeSingle();
      if (error) return error.message;
      if (!data) return "Unknown bag tag";
      if (data.custody !== "picked_up") return `Bag is already ${String(data.custody).replaceAll("_", " ")}`;
      const updated = await supabase.from("bags").update({ custody: "at_washhq" }).eq("id", data.id);
      return dbError(updated.error);
    }),

  recordCount: async (orderId, count) => {
    if (!Number.isInteger(count) || count < 1 || count > 40) return "Enter a bag count from 1 to 40";
    const state = get();
    const actor = actorOf(state);
    if (!actor.isWashhq && !actor.isAdmin) return "Only WashHQ can record the bag count";
    const existing = state.world.bags.filter((b) => b.orderId === orderId);
    if (existing.some((b) => b.custody === "picked_up")) return "Scan every bag in before recording the count";
    if (!existing.some((b) => b.custody === "at_washhq" || b.custody === "counted")) {
      return "No bags are at WashHQ to count";
    }

    if (!state.live) {
      let world = structuredClone(state.world);
      if (count > existing.length) {
        for (let seq = existing.length + 1; seq <= count; seq++) {
          world.bags.push({
            id: `${orderId}-b${seq}`,
            orderId,
            tagId: bagTagId(orderId, seq),
            seq,
            custody: "at_washhq",
          });
        }
      }
      const moved = applyAdvanceMatching(world, orderId, "counted", actor);
      if (!moved.ok) return moved.message;
      set(withWorld(state, moved.world));
      return "Count saved on this device. Stripe is not configured, so the card was not charged.";
    }

    if (count > existing.length) {
      const issued = await supabase.rpc("ensure_bag_count", { p_order: orderId, p_count: count });
      if (issued.error) return issued.error.message;
    }
    const charged = await submitBagCount(orderId, count);
    if (!charged.ok && !charged.paymentNeeded) return charged.message;
    const fresh = await supabase.from("bags").select("id, custody").eq("order_id", orderId);
    if (fresh.error) return fresh.error.message;
    for (const bag of fresh.data ?? []) {
      if (bag.custody !== "at_washhq") continue;
      const updated = await supabase.from("bags").update({ custody: "counted" }).eq("id", bag.id);
      if (updated.error) return updated.error.message;
    }
    await get().hydrate();
    return charged.simulated ? charged.message : null;
  },

  advanceBags: (orderId, to) =>
    run(get, set, (world, actor) => applyAdvanceMatching(world, orderId, to, actor), async () => {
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
    run(get, set, (world, actor) => applyAssign(world, stopId, driverId, serviceDate, actor), async () => {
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

async function run(
  get: () => OpsState,
  set: (partial: Partial<OpsState>) => void,
  local: (world: DispatchWorld, actor: Actor) => { ok: true; world: DispatchWorld } | { ok: false; message: string },
  remote: () => Promise<string | null>,
): Promise<string | null> {
  const state = get();
  const actor = actorOf(state);
  if (!state.live) {
    const result = local(state.world, actor);
    if (!result.ok) return result.message;
    set(withWorld(state, result.world));
    return null;
  }
  const message = await remote();
  if (message) return message;
  await get().hydrate();
  return null;
}

/** Existing screens read the projected manifest from this store. */
export const useManifest = useOps;
