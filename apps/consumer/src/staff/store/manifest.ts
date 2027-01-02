import { create } from "zustand";
import type { BagCustody, DriverManifest, OrderStage, StopException } from "@rapidual/shared";
import { isLaundryKind, NEXT_BAG_CUSTODY, nextSeqForDriver, type DispatchWorld } from "@rapidual/utils";
import { dbError, loadLiveOps, submitBagCount, supabaseConfigured, type StaffProfile } from "@/staff/data/ops";
import { deviceOffline } from "@/staff/data/earnings";
import { sendAction, type Sent } from "@/staff/data/stopActions";
import { bagFor, findLoad, LOAD_FIRST, notOurs, refuseScan, unloaded, whoseBag, withPending, type StopAction } from "@/staff/lib/outbox";
import { dropPhoto, keepPhoto } from "@/staff/lib/photos";
import { forgetRoute, readRoute, saveRoute } from "@/staff/lib/savedRoute";
import { outboxReady, useOutbox } from "@/staff/store/outbox";
import { useRoutePlan } from "@/staff/store/routePlan";
import { ocToday } from "@/staff/lib/ocDate";
import { toManifest } from "@/staff/lib/project";
import { NO_ROLES, type Roles } from "@/lib/modes";
import { supabase } from "@/lib/supabase";
import { useSession } from "@/store/session";
import { OFFLINE, saidWhy } from "@/lib/saidWhy";
import { hamperCode, SUPPORT_PHONE } from "@rapidual/shared";
import { scanMissing } from "@/staff/store/missing";
import { isRewash, useRewashes } from "@/staff/store/rewashes";

/** Not "You're offline". To a driver that means the shift. */
const NOT_SAVED = "No signal, so that didn't save. Try again when you have some.";
const NO_TAG = `We don't know that bag. Check the code under the square and type it again. Still no? Call us at ${SUPPORT_PHONE}.`;

/** A hamper's code is on whichever order has it now. */
async function findBag(tag: string) {
  const code = hamperCode(tag), ask = supabase.from("bags").select("id, custody");
  const found = await (code ? ask.eq("hamper", code).neq("custody", "delivered") : ask.ilike("tag_id", tag.trim())).maybeSingle();
  // Before 0150 the server has no hampers, so it has none with this code.
  return found.error?.code === "42703" ? { data: null, error: null } : found;
}

/** With no signal a moment ago, don't make the driver wait for each bag to find that out again. */
export const RETRY_MS = 15_000;
let quietUntil = 0;

/**
 * Each action returns null when it's saved, or the message to show. What a driver does at
 * a stop is saved on the phone when there's no signal, and sent later in the same order.
 */
type Action = Promise<string | null>;

interface OpsState {
  /** What the server last said. */
  base: DispatchWorld;
  /** The same, with what this phone still has to send. */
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
  /** A clean bag into the car. `stopId` is where it goes. */
  loadBag: (tag: string) => Promise<{ problem: string | null; stopId: string | null }>;
  startStop: (stopId: string) => Action;
  completeStop: (stopId: string) => Action;
  markException: (stopId: string, exception: StopException, note?: string) => Action;
  savePhoto: (stopId: string, uri: string) => Action;
  /** Sends what is waiting on this phone. `now` is a tap or a fresh start, so it doesn't wait its turn and tries what was set aside. */
  sendPending: (now?: boolean) => Promise<void>;
  /** Null when it's in. `found` says what to do with one we were looking for. */
  intakeScan: (tag: string, orderId?: string) => Action;
  /** The last scan was a missing bag, and whether its order already went back. */
  found: { late: boolean } | null;
  /** The last scan put a hamper on a bag of the open order, or added one more bag. */
  took: { seq: number; added: boolean; bags: number } | null;
  /** One clean bag, scanned out. The order goes back once every bag has been. */
  packBag: (tag: string) => Action;
  recordCount: (orderId: string, count: number) => Promise<{ saved: boolean; message: string | null }>;
  advanceBags: (orderId: string, to: BagCustody) => Action;
  assignStop: (stopId: string, driverId: string, serviceDate?: string) => Action;
}

const pendingFor = (userId: string) => useOutbox.getState().items.filter((i) => i.userId === userId);

const withWorld = (who: { userId: string; driverName: string }, base: DispatchWorld): Pick<OpsState, "base" | "world" | "manifest"> => {
  const world = withPending(base, pendingFor(who.userId));
  return { base, world, manifest: toManifest(world, who.userId, who.driverName) };
};

const emptyWorld: DispatchWorld = { stops: [], bags: [] };

/** Nobody signed in. The next person must not see this one's route or role. */
const nobody = {
  live: false,
  hydrating: false,
  error: null as string | null,
  userId: "",
  driverName: "Driver",
  roles: NO_ROLES,
  drivers: [] as StaffProfile[],
  ...withWorld({ userId: "", driverName: "Driver" }, emptyWorld),
};
let hydrateTicket = 0;

export const useOps = create<OpsState>((set, get) => ({
  ...nobody,
  ready: false,
  found: null,
  took: null,

  hydrate: async () => {
    const ticket = ++hydrateTicket;
    if (!supabaseConfigured()) {
      set({ ...nobody, ready: true, error: "This build can't reach our server. Call us." });
      return;
    }
    set({ hydrating: true });
    await outboxReady();
    if (!get().live) {
      // The app was closed mid-route. Show what this phone had while the server answers.
      const saved = await readRoute(useSession.getState().user?.id ?? null);
      if (saved && ticket === hydrateTicket) {
        set({ live: true, ready: true, userId: saved.userId, driverName: saved.driverName, roles: saved.roles, ...withWorld(saved, saved.world) });
      }
    }
    const loaded = await loadLiveOps();
    if (ticket !== hydrateTicket) return;
    if (loaded.mode === "offline") {
      set({ ...nobody, ready: true });
      void forgetRoute();
      useRoutePlan.getState().forget();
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
    if (loaded.roles.driver) void saveRoute({ userId: loaded.userId, driverName: loaded.driverName, roles: loaded.roles, world: loaded.world });
    // The server just answered, so there's signal.
    if (pendingFor(loaded.userId).length > 0) void get().sendPending();
  },

  sendPending: async (now = false) => {
    const { userId, live } = get();
    if (now) { quietUntil = 0; useOutbox.getState().release(userId); }
    if (!live || pendingFor(userId).length === 0) return;
    const before = useOutbox.getState().refusals.length;
    const sent = await useOutbox.getState().flush(userId);
    if (get().userId !== userId) return;
    quietUntil = pendingFor(userId).length > 0 ? Date.now() + RETRY_MS : 0;
    // What went is the server's now, even before the next read says so.
    set(withWorld(get(), withPending(get().base, sent)));
    if (sent.length > 0 || useOutbox.getState().refusals.length > before) await get().hydrate();
  },

  acceptRoute: () =>
    save(get, async () => {
      const { error } = await supabase.rpc("accept_route", { p_date: ocToday() });
      return dbError(error);
    }),

  scanStop: async (stopId, tag) => {
    // Known before asking, and it says whose.
    const theirs = notOurs(tag) ?? whoseBag(get().world, stopId, tag);
    return theirs ?? (await perform(get, set, { type: "scan", stopId, tag }));
  },
  loadBag: async (tag) => {
    const no = notOurs(tag);
    if (no) return { problem: no, stopId: null };
    const found = findLoad(get().world, tag);
    if ("problem" in found) return { problem: found.problem, stopId: null };
    return { problem: await perform(get, set, { type: "load", stopId: found.stop.id, tag: found.bag.tagId }), stopId: found.stop.id };
  },
  startStop: (stopId) => perform(get, set, { type: "start", stopId }),
  completeStop: (stopId) => perform(get, set, { type: "complete", stopId }),
  markException: (stopId, exception, note) => perform(get, set, { type: "problem", stopId, exception, note: note?.trim() || null }),

  savePhoto: (stopId, uri) => {
    const { userId, manifest, world } = get();
    const row = world.stops.find((s) => s.id === stopId);
    // A laundry photo goes on the order's record. A retail stop has none.
    const orderId = row && isLaundryKind(row.kind) ? row.orderId ?? null : null;
    const stage: OrderStage | null = orderId ? manifest.stops.find((s) => s.id === stopId)?.stage ?? (row?.kind === "laundry_pickup" ? "picked_up" : "delivered") : null;
    const path = `${userId}/${orderId ?? stopId}/${stage ?? "proof"}-${Date.now()}.jpg`;
    return keepPhoto(uri).then(async (ref) => {
      const no = await perform(get, set, { type: "photo", stopId, uri: ref, path, orderId, stage });
      // Sent already, or turned down. Only one that's waiting still needs its copy.
      if (!pendingFor(userId).some((i) => i.type === "photo" && i.uri === ref)) dropPhoto(ref);
      return no;
    });
  },

  intakeScan: (tag, orderId) =>
    save(get, async () => {
      set({ found: null, took: null });
      const no = notOurs(tag);
      if (no) return no;
      const { data, error } = await findBag(tag);
      if (error) return saidWhy(error);
      if (!data) {
        const found = await scanMissing(tag.trim());
        if (!found && hamperCode(tag) && orderId) {
          const { data: took, error: refused } = await supabase.rpc("take_hamper", { p_order: orderId, p_code: tag });
          if (refused) return saidWhy(refused);
          const t = took as { seq?: unknown; added?: unknown; bags?: unknown } | null;
          set({ took: { seq: Number(t?.seq), added: t?.added === true, bags: Number(t?.bags) } });
          return null;
        }
        if (!found) return hamperCode(tag) ? `That bag isn't on an order yet. Open its order, then scan it there. Don't know whose it is? Call us at ${SUPPORT_PHONE}.` : NO_TAG;
        set({ found });
        return null;
      }
      // It's on the bench, so the driver has it. Their phone just hasn't had signal to say so.
      if (data.custody === "tagged") return "The driver's pickup hasn't reached us yet. Ask them to open Rapidual where there's signal, then scan this again.";
      if (data.custody === "out_for_delivery" || data.custody === "delivered") return "That bag already went back. Set it aside and call us.";
      if (data.custody !== "picked_up") return "That bag is already in.";
      const updated = await supabase.from("bags").update({ custody: "at_washhq" }).eq("id", data.id);
      return dbError(updated.error);
    }),

  packBag: (tag) =>
    save(get, async () => {
      const no = notOurs(tag);
      if (no) return no;
      const { data, error } = await findBag(tag);
      if (error) return saidWhy(error);
      if (!data) return NO_TAG;
      if (data.custody === "ready") return "That bag is already packed";
      if (data.custody === "counted") return "Start washing this order first";
      if (data.custody === "at_washhq" || data.custody === "picked_up" || data.custody === "tagged") return "That bag hasn't been counted yet";
      if (data.custody !== "washing") return "That bag already went back";
      const updated = await supabase.from("bags").update({ custody: "ready" }).eq("id", data.id);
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
      if (issued.error) return stop(saidWhy(issued.error));
    }
    // Ask fresh. Charging someone for a free rewash is the one mistake this can't make. If it can't be read, the server
    // still says no: a rewash is already paid, so its count never reaches Stripe.
    await useRewashes.getState().load();
    if (isRewash(orderId)) {
      const counted = await supabase.rpc("count_rewash", { p_order: orderId, p_count: count });
      if (counted.error) return stop(saidWhy(counted.error));
    }
    const charged = isRewash(orderId) ? { status: "charged" as const, message: "Counted. It's a free rewash, so nothing was charged." } : await submitBagCount(orderId, count);
    // Bags move on only after the server has the count. Otherwise they are washed and never billed.
    if (charged.status === "not_saved") return stop(charged.message);
    const fresh = await supabase.from("bags").select("id, custody").eq("order_id", orderId);
    let moved = fresh.error ? saidWhy(fresh.error) : null;
    for (const bag of fresh.data ?? []) {
      if (bag.custody !== "at_washhq") continue;
      const updated = await supabase.from("bags").update({ custody: "counted" }).eq("id", bag.id);
      moved = updated.error ? saidWhy(updated.error) : moved;
    }
    await get().hydrate();
    return { saved: true, message: moved ?? charged.message };
  },

  advanceBags: (orderId, to) =>
    save(get, async () => {
      const { data, error } = await supabase.from("bags").select("id, custody").eq("order_id", orderId);
      if (error) return saidWhy(error);
      const targets = (data ?? []).filter((bag) => NEXT_BAG_CUSTODY[bag.custody as BagCustody] === to);
      if (targets.length === 0) return "No bags are ready for that stage";
      for (const bag of targets) {
        const updated = await supabase.from("bags").update({ custody: to }).eq("id", bag.id);
        if (updated.error) return saidWhy(updated.error);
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
    if (message) return message === OFFLINE ? NOT_SAVED : message;
  } catch {
    return NOT_SAVED;
  }
  await get().hydrate();
  return null;
}

/** Sends it now, or keeps it on the phone when there's no signal. A clear no from the server is never kept. */
async function perform(get: () => OpsState, set: (state: Partial<OpsState>) => void, action: StopAction): Promise<string | null> {
  if (!get().live) return NOT_SAVED;
  await outboxReady();
  const { userId } = get();
  // Earlier work goes first. The server checks scans before it lets a stop finish.
  if (Date.now() >= quietUntil) await get().sendPending();
  if (pendingFor(userId).length === 0) {
    const answer: Sent = Date.now() < quietUntil || (await deviceOffline()) ? { result: "no_signal" } : await sendAction(userId, action);
    if (answer.result === "refused") return answer.message;
    if (answer.result === "sent") {
      quietUntil = 0;
      set(withWorld(get(), withPending(get().base, [action])));
      await get().hydrate();
      return null;
    }
    quietUntil = Date.now() + RETRY_MS;
  }
  const stop = get().world.stops.find((s) => s.id === action.stopId);
  const no = action.type === "scan" ? refuseScan(get().world, action.stopId, action.tag)
    : action.type === "start" && stop && unloaded(stop, get().world.bags.filter((b) => b.orderId === stop.orderId)).length > 0 ? LOAD_FIRST : null;
  if (no) return no;
  const name = get().world.stops.find((s) => s.id === action.stopId)?.customerName ?? "This stop";
  useOutbox.getState().add(userId, name, action);
  set(withWorld(get(), get().base));
  return null;
}

/** Existing screens read the projected manifest from this store. */
export const useManifest = useOps;
