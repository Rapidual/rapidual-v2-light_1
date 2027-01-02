/**
 * Bag custody, stop transitions, and who may see a row.
 *
 * Migration `supabase/migrations/0005_dispatch_bags.sql` enforces the same
 * edges and the same visibility rules. Change both together.
 */
import type { BagCustody, LaundryPreferences, OrderStage, StopException, StopKind } from "@rapidual/shared";

export const BAG_CUSTODY_ORDER: BagCustody[] = [
  "tagged",
  "picked_up",
  "at_washhq",
  "counted",
  "washing",
  "ready",
  "out_for_delivery",
  "delivered",
];

export const BAG_CUSTODY_LABEL: Record<BagCustody, string> = {
  tagged: "Tagged",
  picked_up: "Picked up",
  at_washhq: "At WashHQ",
  counted: "Counted",
  washing: "Washing",
  ready: "Ready",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
};

/** The only legal next status. Delivered is terminal. Same-status is a no-op. */
export const NEXT_BAG_CUSTODY: Record<BagCustody, BagCustody | null> = {
  tagged: "picked_up",
  picked_up: "at_washhq",
  at_washhq: "counted",
  counted: "washing",
  washing: "ready",
  ready: "out_for_delivery",
  out_for_delivery: "delivered",
  delivered: null,
};

const CUSTODY_RANK: Record<BagCustody, number> = {
  tagged: 0,
  picked_up: 1,
  at_washhq: 2,
  counted: 3,
  washing: 4,
  ready: 5,
  out_for_delivery: 6,
  delivered: 7,
};

/**
 * Customer timeline stage for one bag.
 * Counted is still at the plant. Ready means fold and quality check are done,
 * so those earlier timeline rows render as complete.
 */
export const STAGE_FOR_CUSTODY: Record<BagCustody, OrderStage> = {
  tagged: "scheduled",
  picked_up: "picked_up",
  at_washhq: "at_washhq",
  counted: "at_washhq",
  washing: "washing",
  ready: "quality_check",
  out_for_delivery: "driver_enroute_delivery",
  delivered: "delivered",
};

export const STOP_EXCEPTION_LABEL: Record<StopException, string> = {
  no_show: "No-show",
  wrong_bag_count: "Wrong bag count",
  damaged: "Damaged",
};

export type RouteStopStatus = "pending" | "enroute" | "completed" | "exception";

const STOP_EDGES: Record<RouteStopStatus, RouteStopStatus[]> = {
  pending: ["enroute", "completed", "exception"],
  enroute: ["completed", "exception"],
  completed: [],
  exception: [],
};

export interface Actor {
  userId: string;
  isDriver: boolean;
  isWashhq: boolean;
  isAdmin: boolean;
}

export interface VisibilityOrder {
  userId: string;
  /** Drivers assigned to any stop on this order. */
  assignedDriverIds: string[];
}

export type OpOk<T> = { ok: true; world: T };
export type OpErr = { ok: false; message: string };
export type OpResult = OpOk<DispatchWorld> | OpErr;

export interface BagRow {
  id: string;
  orderId: string;
  tagId: string;
  /** The code on the hamper it's in, as RPD4K7Q9M. Missing until one is scanned. */
  hamper?: string | null;
  seq: number;
  custody: BagCustody;
}

export interface StopRow {
  id: string;
  serviceDate: string;
  seq: number;
  kind: StopKind;
  status: RouteStopStatus;
  assignedDriverId: string | null;
  /** When the assigned driver accepted it. The server clears it on reassignment. */
  acceptedAt?: string | null;
  orderId: string | null;
  retailOrderId: string | null;
  /** An order from local stores (0067). It's in retailOrderId too, which keeps its stores before its door. */
  shopOrderId?: string | null;
  customerName: string;
  address: string;
  /** Null when the stop has no confirmed coordinates. */
  lat: number | null;
  lng: number | null;
  /** stops.coord_source. legacy_default is not a routable point. */
  coordSource?: string | null;
  expectedBagCount?: number;
  parcelCount?: number;
  partner?: string;
  notes?: string;
  proofPhotoPath?: string | null;
  exception: StopException | null;
  exceptionNote?: string | null;
  scannedTags: string[];
  /** Clean bags scanned into this driver's car for this stop. Missing when that check is off. */
  loadedTags?: string[];
  routeId?: string;
  /** "2–6 PM", for a laundry pickup the customer booked. */
  windowLabel?: string;
  windowStart?: string;
  windowEnd?: string;
  preferences?: LaundryPreferences;
}

export interface DispatchWorld {
  stops: StopRow[];
  bags: BagRow[];
}

export function custodyRank(status: BagCustody): number {
  return CUSTODY_RANK[status];
}

export function stopKindLabel(kind: StopKind): string {
  switch (kind) {
    case "pickup":
    case "laundry_pickup":
      return "Laundry pickup";
    case "redeliver":
    case "laundry_return":
      return "Laundry return";
    case "retail_store_pickup":
      return "Retail store pickup";
    case "parcel":
    case "retail_dropoff":
      return "Retail drop-off";
  }
}

export function isRetailKind(kind: StopKind): boolean {
  return kind === "parcel" || kind === "retail_store_pickup" || kind === "retail_dropoff";
}

export function isLaundryKind(kind: StopKind): boolean {
  return !isRetailKind(kind);
}

/** Van load: pickups add units. Retail parcels are not aboard until the store stop. */
export function stopAddsLoad(kind: StopKind): boolean {
  return kind === "pickup" || kind === "laundry_pickup" || kind === "retail_store_pickup";
}

/** Units already on the van when it leaves WashHQ. */
export function stopStartsLoaded(kind: StopKind): boolean {
  return kind === "redeliver" || kind === "parcel" || kind === "laundry_return";
}

export function canSeeLaundryOrder(actor: Actor, order: VisibilityOrder): boolean {
  if (actor.isAdmin || actor.isWashhq) return true;
  if (order.userId === actor.userId) return true;
  return actor.isDriver && order.assignedDriverIds.includes(actor.userId);
}

/** WashHQ does not see retail orders. Drivers see only orders on their stops. */
export function canSeeRetailOrder(actor: Actor, order: VisibilityOrder): boolean {
  if (actor.isAdmin) return true;
  if (order.userId === actor.userId) return true;
  return actor.isDriver && order.assignedDriverIds.includes(actor.userId);
}

export function canSeeBag(actor: Actor, order: VisibilityOrder): boolean {
  return canSeeLaundryOrder(actor, order);
}

export function canUpdateStop(actor: Actor, assignedDriverId: string | null): boolean {
  if (actor.isAdmin) return true;
  return actor.isDriver && assignedDriverId !== null && assignedDriverId === actor.userId;
}

export function canAssignStop(actor: Actor): boolean {
  return actor.isAdmin;
}

export function canRecordBagCount(actor: Actor): boolean {
  return actor.isAdmin || actor.isWashhq;
}

/** Role flags are granted in SQL, not by the signed-in user editing their profile. */
export function canChangeRoleFlags(actor: Actor): boolean {
  return actor.isAdmin;
}

export function canIssueBags(actor: Actor, orderUserId: string): boolean {
  return actor.isAdmin || actor.isWashhq || actor.userId === orderUserId;
}

export function canTransitionBag(input: {
  from: BagCustody;
  to: BagCustody;
  actor: Actor;
  assignedPickup: boolean;
  assignedReturn: boolean;
}): { ok: true } | { ok: false; reason: string } {
  if (input.from === input.to) return { ok: true };
  if (NEXT_BAG_CUSTODY[input.from] !== input.to) {
    return { ok: false, reason: `Cannot move a bag from ${input.from} to ${input.to}` };
  }
  if (input.actor.isAdmin) return { ok: true };

  const plant =
    (input.from === "picked_up" && input.to === "at_washhq") ||
    (input.from === "at_washhq" && input.to === "counted") ||
    (input.from === "counted" && input.to === "washing") ||
    (input.from === "washing" && input.to === "ready");
  if (plant) {
    return input.actor.isWashhq
      ? { ok: true }
      : { ok: false, reason: "Only WashHQ can move a bag through the plant" };
  }
  if (input.from === "tagged" && input.to === "picked_up") {
    return input.actor.isDriver && input.assignedPickup
      ? { ok: true }
      : { ok: false, reason: "Only the assigned pickup driver can scan this bag" };
  }
  return input.actor.isDriver && input.assignedReturn
    ? { ok: true }
    : { ok: false, reason: "Only the assigned return driver can scan this bag" };
}

/** Timeline stage is the slowest bag, so one unscanned bag holds the order back. */
export function stageForBags(
  bags: BagCustody[],
  opts?: { pickupEnroute?: boolean; returnEnroute?: boolean },
): OrderStage {
  if (bags.length === 0) return "scheduled";
  let slowest = bags[0]!;
  for (const bag of bags) {
    if (CUSTODY_RANK[bag] < CUSTODY_RANK[slowest]) slowest = bag;
  }
  if (slowest === "tagged" && opts?.pickupEnroute) return "driver_enroute_pickup";
  if (slowest === "ready" && opts?.returnEnroute) return "driver_enroute_delivery";
  return STAGE_FOR_CUSTODY[slowest];
}

export function canTransitionStop(
  from: RouteStopStatus,
  to: RouteStopStatus,
): { ok: true } | { ok: false; reason: string } {
  if (from === to) return { ok: true };
  if (!STOP_EDGES[from].includes(to)) {
    return { ok: false, reason: `Cannot move a stop from ${from} to ${to}` };
  }
  return { ok: true };
}

export function bagsBehind(kind: StopKind, bags: BagRow[], orderId: string | null): number {
  if (!orderId || !isLaundryKind(kind)) return 0;
  const mine = bags.filter((b) => b.orderId === orderId);
  const need = kind === "laundry_return" || kind === "redeliver" ? CUSTODY_RANK.out_for_delivery : CUSTODY_RANK.picked_up;
  return mine.filter((b) => CUSTODY_RANK[b.custody] < need).length;
}

export function canCompleteStop(input: {
  kind: StopKind;
  status: RouteStopStatus;
  actor: Actor;
  assignedDriverId: string | null;
  bagsBehind: number;
  bagCount: number;
}): { ok: true } | { ok: false; reason: string } {
  if (!canUpdateStop(input.actor, input.assignedDriverId)) {
    return { ok: false, reason: "This stop is not assigned to you" };
  }
  const move = canTransitionStop(input.status, "completed");
  if (!move.ok) return move;
  if (isLaundryKind(input.kind)) {
    if (input.bagCount < 1) return { ok: false, reason: "This order has no bag tags" };
    if (input.bagsBehind > 0) {
      return { ok: false, reason: "Scan every bag, or mark an exception if the count is wrong" };
    }
  }
  return { ok: true };
}

function cloneWorld(world: DispatchWorld): DispatchWorld {
  return {
    stops: world.stops.map((s) => ({ ...s, scannedTags: [...s.scannedTags] })),
    bags: world.bags.map((b) => ({ ...b })),
  };
}

function findBag(world: DispatchWorld, tagId: string): BagRow | undefined {
  const wanted = tagId.trim().toUpperCase();
  return world.bags.find((b) => b.tagId.toUpperCase() === wanted);
}

function driverAssigned(world: DispatchWorld, orderId: string, which: "pickup" | "return", driverId: string): boolean {
  const kinds: StopKind[] = which === "pickup" ? ["laundry_pickup", "pickup"] : ["laundry_return", "redeliver"];
  return world.stops.some((s) => s.orderId === orderId && kinds.includes(s.kind) && s.assignedDriverId === driverId);
}

export function applyBagMove(world: DispatchWorld, tagId: string, to: BagCustody, actor: Actor): OpResult {
  const bag = findBag(world, tagId);
  if (!bag) return { ok: false, message: "Unknown bag tag" };
  const decision = canTransitionBag({
    from: bag.custody,
    to,
    actor,
    assignedPickup: driverAssigned(world, bag.orderId, "pickup", actor.userId),
    assignedReturn: driverAssigned(world, bag.orderId, "return", actor.userId),
  });
  if (!decision.ok) return { ok: false, message: decision.reason };
  if (bag.custody === to) return { ok: true, world };
  const next = cloneWorld(world);
  const row = next.bags.find((b) => b.id === bag.id);
  if (!row) return { ok: false, message: "Unknown bag tag" };
  row.custody = to;
  return { ok: true, world: next };
}

function scanTarget(kind: StopKind, custody: BagCustody): BagCustody | null {
  if (kind === "laundry_pickup" || kind === "pickup") return custody === "tagged" ? "picked_up" : null;
  if (kind === "laundry_return" || kind === "redeliver") {
    if (custody === "ready" || custody === "out_for_delivery") return "out_for_delivery";
  }
  return null;
}

export function applyScan(world: DispatchWorld, stopId: string, tagId: string, actor: Actor): OpResult {
  const stop = world.stops.find((s) => s.id === stopId);
  if (!stop) return { ok: false, message: "Stop not found" };
  if (!canUpdateStop(actor, stop.assignedDriverId)) return { ok: false, message: "This stop is not assigned to you" };
  if (stop.status === "completed" || stop.status === "exception") return { ok: false, message: "This stop is already finished" };
  if (!isLaundryKind(stop.kind)) return { ok: false, message: "This stop has no laundry bags to scan" };
  const bag = findBag(world, tagId);
  if (!bag || !stop.orderId || bag.orderId !== stop.orderId) return { ok: false, message: "That bag is not on this order" };
  const to = scanTarget(stop.kind, bag.custody);
  if (!to) {
    return { ok: false, message: `Bag ${bag.tagId} is ${BAG_CUSTODY_LABEL[bag.custody].toLowerCase()} and cannot be scanned here` };
  }
  const moved = applyBagMove(world, bag.tagId, to, actor);
  if (!moved.ok) return moved;
  const next = cloneWorld(moved.world);
  const row = next.stops.find((s) => s.id === stopId);
  if (!row) return { ok: false, message: "Stop not found" };
  if (!row.scannedTags.some((t) => t.toUpperCase() === bag.tagId.toUpperCase())) {
    row.scannedTags = [...row.scannedTags, bag.tagId];
  }
  if (row.status === "pending") row.status = "enroute";
  return { ok: true, world: next };
}

export function applyEnroute(world: DispatchWorld, stopId: string, actor: Actor): OpResult {
  const stop = world.stops.find((s) => s.id === stopId);
  if (!stop) return { ok: false, message: "Stop not found" };
  if (!canUpdateStop(actor, stop.assignedDriverId)) return { ok: false, message: "This stop is not assigned to you" };
  if (stop.status === "enroute") return { ok: true, world };
  const move = canTransitionStop(stop.status, "enroute");
  if (!move.ok) return { ok: false, message: move.reason };
  const next = cloneWorld(world);
  const row = next.stops.find((s) => s.id === stopId);
  if (!row) return { ok: false, message: "Stop not found" };
  row.status = "enroute";
  return { ok: true, world: next };
}

export function applyComplete(world: DispatchWorld, stopId: string, actor: Actor): OpResult {
  const stop = world.stops.find((s) => s.id === stopId);
  if (!stop) return { ok: false, message: "Stop not found" };
  if (stop.kind === "retail_dropoff" && stop.retailOrderId) {
    const storeStillOpen = world.stops.some(
      (s) =>
        s.retailOrderId === stop.retailOrderId &&
        s.kind === "retail_store_pickup" &&
        s.status !== "completed" &&
        s.status !== "exception",
    );
    if (storeStillOpen) return { ok: false, message: "Pick up the store parcels before the drop-off" };
  }
  const onOrder = world.bags.filter((b) => b.orderId === stop.orderId);
  const gate = canCompleteStop({
    kind: stop.kind,
    status: stop.status,
    actor,
    assignedDriverId: stop.assignedDriverId,
    bagsBehind: bagsBehind(stop.kind, world.bags, stop.orderId),
    bagCount: onOrder.length,
  });
  if (!gate.ok) return { ok: false, message: gate.reason };

  let next = world;
  if (stop.kind === "laundry_return" || stop.kind === "redeliver") {
    for (const bag of onOrder) {
      if (bag.custody !== "out_for_delivery") continue;
      const moved = applyBagMove(next, bag.tagId, "delivered", actor);
      if (!moved.ok) return moved;
      next = moved.world;
    }
  }
  const cloned = cloneWorld(next);
  const row = cloned.stops.find((s) => s.id === stopId);
  if (!row) return { ok: false, message: "Stop not found" };
  row.status = "completed";
  row.exception = null;
  row.exceptionNote = null;
  return { ok: true, world: cloned };
}

export function applyException(
  world: DispatchWorld,
  stopId: string,
  exception: StopException,
  note: string | undefined,
  actor: Actor,
): OpResult {
  const stop = world.stops.find((s) => s.id === stopId);
  if (!stop) return { ok: false, message: "Stop not found" };
  if (stop.status === "completed" || stop.status === "exception") {
    return { ok: false, message: "This stop is already finished" };
  }
  if (!canUpdateStop(actor, stop.assignedDriverId)) return { ok: false, message: "This stop is not assigned to you" };
  const move = canTransitionStop(stop.status, "exception");
  if (!move.ok) return { ok: false, message: move.reason };
  const next = cloneWorld(world);
  const row = next.stops.find((s) => s.id === stopId);
  if (!row) return { ok: false, message: "Stop not found" };
  row.status = "exception";
  row.exception = exception;
  row.exceptionNote = note?.trim() ? note.trim() : null;
  return { ok: true, world: next };
}

export function nextSeqForDriver(stops: StopRow[], driverId: string, serviceDate: string): number {
  const seqs = stops.filter((s) => s.assignedDriverId === driverId && s.serviceDate === serviceDate).map((s) => s.seq);
  return seqs.length === 0 ? 1 : Math.max(...seqs) + 1;
}

export function applyAssign(
  world: DispatchWorld,
  stopId: string,
  driverId: string,
  serviceDate: string | undefined,
  actor: Actor,
): OpResult {
  if (!canAssignStop(actor)) return { ok: false, message: "Only an admin can assign stops" };
  const stop = world.stops.find((s) => s.id === stopId);
  if (!stop) return { ok: false, message: "Stop not found" };
  if (!driverId) return { ok: false, message: "Choose a driver" };
  const date = serviceDate ?? stop.serviceDate;
  const seq = nextSeqForDriver(world.stops, driverId, date);
  const next = cloneWorld(world);
  const row = next.stops.find((s) => s.id === stopId);
  if (!row) return { ok: false, message: "Stop not found" };
  row.assignedDriverId = driverId;
  row.serviceDate = date;
  row.seq = seq;
  return { ok: true, world: next };
}

export function applyAdvanceMatching(world: DispatchWorld, orderId: string, to: BagCustody, actor: Actor): OpResult {
  const targets = world.bags.filter((b) => b.orderId === orderId && NEXT_BAG_CUSTODY[b.custody] === to);
  if (targets.length === 0) return { ok: false, message: "No bags are ready for that stage" };
  let next = world;
  for (const bag of targets) {
    const moved = applyBagMove(next, bag.tagId, to, actor);
    if (!moved.ok) return moved;
    next = moved.world;
  }
  return { ok: true, world: next };
}

export function orderStageFromWorld(world: DispatchWorld, orderId: string): OrderStage {
  const bags = world.bags.filter((b) => b.orderId === orderId).map((b) => b.custody);
  const pickup = world.stops.find((s) => s.orderId === orderId && (s.kind === "laundry_pickup" || s.kind === "pickup"));
  const ret = world.stops.find((s) => s.orderId === orderId && (s.kind === "laundry_return" || s.kind === "redeliver"));
  return stageForBags(bags, {
    pickupEnroute: pickup?.status === "enroute",
    returnEnroute: ret?.status === "enroute",
  });
}

export function orderVisibility(world: DispatchWorld, orderId: string, userId: string): VisibilityOrder {
  const ids = new Set<string>();
  for (const stop of world.stops) {
    if (stop.orderId === orderId && stop.assignedDriverId) ids.add(stop.assignedDriverId);
  }
  return { userId, assignedDriverIds: [...ids] };
}
