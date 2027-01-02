import { hamperCode, SUPPORT_PHONE, type BagCustody, type OrderStage, type StopException } from "@rapidual/shared";
import type { BagRow, DispatchWorld, StopRow } from "@rapidual/utils";

/** One thing a driver did at a stop. Sending the same one twice is safe. */
export type StopAction =
  | { type: "scan"; stopId: string; tag: string }
  /** A clean bag into the car at WashHQ, for the stop it goes to. */
  | { type: "load"; stopId: string; tag: string }
  | { type: "start"; stopId: string }
  | { type: "complete"; stopId: string }
  | { type: "problem"; stopId: string; exception: StopException; note: string | null }
  /** `path` is chosen when the photo is taken, so a second try lands on the same file. */
  | { type: "photo"; stopId: string; uri: string; path: string; orderId: string | null; stage: OrderStage | null };

export type QueuedAction = StopAction & {
  id: string; userId: string; name: string; tries: number;
  /** The server keeps failing on this one. It's set aside, not thrown away, so the rest of the route can go. */
  held?: boolean;
};

const same = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();
const has = (tags: readonly string[] | undefined, tag: string) => (tags ?? []).some((t) => same(t, tag));
/**
 * The bag a code is on. At a pickup, a hamper nobody has scanned becomes the next bag on the order, and the server does the same (0148).
 * A hamper that was delivered isn't on a bag anymore.
 */
export function bagFor(world: DispatchWorld, tag: string, at?: StopRow): BagRow | undefined {
  const code = hamperCode(tag);
  if (!code) return world.bags.find((b) => same(b.tagId, tag));
  const on = world.bags.find((b) => b.hamper === code && b.custody !== "delivered");
  if (on || at?.kind !== "laundry_pickup") return on;
  return world.bags.filter((b) => b.orderId === at.orderId && b.custody === "tagged" && !b.hamper).sort((a, b) => a.seq - b.seq)[0];
}
/** A menu, a poster, a shipping label. Anything but a code of ours. */
export const notOurs = (tag: string): string | null => (hamperCode(tag) || /^RPL-/i.test(tag.trim()) ? null : "That isn't a bag code. It looks like RPD 4K7Q 9M.");

const finished = (stop: StopRow) => stop.status === "completed" || stop.status === "exception";

function applyOne(world: DispatchWorld, action: StopAction): DispatchWorld {
  const stop = world.stops.find((s) => s.id === action.stopId);
  if (!stop || finished(stop)) return world;
  const patch = (change: Partial<StopRow>, bags = world.bags): DispatchWorld => ({
    stops: world.stops.map((s) => (s === stop ? { ...s, ...change } : s)),
    bags,
  });
  const move = (which: (bag: BagRow) => boolean, custody: BagCustody) =>
    world.bags.map((b) => (b.orderId === stop.orderId && which(b) ? { ...b, custody } : b));

  switch (action.type) {
    case "scan": {
      const tags = stop.scannedTags ?? [], hit = bagFor(world, action.tag, stop), tag = hit?.tagId ?? action.tag, code = hamperCode(action.tag);
      const bags = move((b) => b === hit, stop.kind === "laundry_pickup" ? "picked_up" : "out_for_delivery").map((b) => (code && b.id === hit?.id && b.orderId === stop.orderId ? { ...b, hamper: code } : b));
      return patch({ status: "enroute", scannedTags: tags.some((t) => same(t, tag)) ? tags : [...tags, tag] }, bags);
    }
    case "load": return patch({ loadedTags: has(stop.loadedTags, action.tag) ? stop.loadedTags : [...(stop.loadedTags ?? []), action.tag] });
    case "start": return patch({ status: "enroute" });
    case "complete":
      return patch({ status: "completed" }, stop.kind === "laundry_return" ? move((b) => b.custody === "out_for_delivery", "delivered") : world.bags);
    case "problem": {
      // Fewer bags than they booked: the tags nobody scanned were never on a bag. The server takes them off too.
      const mine = world.bags.filter((b) => b.orderId === stop.orderId);
      const short = stop.kind === "laundry_pickup" && action.exception === "wrong_bag_count" && mine.some((b) => b.custody !== "tagged");
      return patch({ status: "exception", exception: action.exception, exceptionNote: action.note }, short ? world.bags.filter((b) => b.orderId !== stop.orderId || b.custody !== "tagged") : world.bags);
    }
    case "photo": return world;
  }
}

/** The route as the driver left it: what the server has, plus what this phone still has to send. */
export const withPending = (world: DispatchWorld, actions: readonly StopAction[]): DispatchWorld => actions.reduce(applyOne, world);

const REACHED: readonly BagCustody[] = ["out_for_delivery", "delivered"];
/** Bags for this return that aren't in the car yet. Empty for any other stop, or when that check is off. */
export const unloaded = (stop: Pick<StopRow, "kind" | "loadedTags">, bags: readonly BagRow[]): BagRow[] =>
  (stop.kind !== "laundry_return" || !stop.loadedTags ? [] : bags.filter((b) => !REACHED.includes(b.custody) && !has(stop.loadedTags, b.tagId)));
export const LOAD_FIRST = "Scan every bag for this stop into your car first.";
/** The stop a clean bag goes to, or why it can't come along. The server makes the same checks. */
export function findLoad(world: DispatchWorld, tag: string): { stop: StopRow; bag: BagRow } | { problem: string } {
  const bag = bagFor(world, tag), stop = bag && world.stops.find((s) => s.orderId === bag.orderId && s.kind === "laundry_return" && !finished(s));
  if (!bag || !stop) return { problem: "That bag isn't on your route. Leave it at WashHQ." };
  return bag.custody === "ready" || bag.custody === "out_for_delivery" ? { stop, bag } : { problem: "That bag isn't clean yet. Ask WashHQ." };
}
/** A wrong bag at the door is someone's on this route. Say whose, so it goes to them. */
export function whoseBag(world: DispatchWorld, stopId: string, tag: string): string | null {
  const bag = bagFor(world, tag), here = world.stops.find((s) => s.id === stopId);
  if (!bag || !here || bag.orderId === here.orderId) return null;
  if (here.kind === "laundry_pickup" && hamperCode(tag)) {
    const on = world.stops.find((s) => s.orderId === bag.orderId);
    return `That bag is already in use${on ? ` for ${on.customerName}` : " on another order"}. Check the code, or call us at ${SUPPORT_PHONE}.`;
  }
  const theirs = world.stops.find((s) => s.orderId === bag.orderId && s.kind === here.kind);
  return theirs ? `Wrong bag. This one is ${theirs.customerName}'s, ${theirs.address}.` : "Wrong bag. This one isn't on your route.";
}

/**
 * The checks the server makes on a scan, for when it can't be asked. Without them a wrong
 * bag would go in the car, and the driver would hear about it streets later.
 */
export function refuseScan(world: DispatchWorld, stopId: string, tag: string): string | null {
  const stop = world.stops.find((s) => s.id === stopId);
  if (!stop) return "This stop isn't on your route anymore.";
  if (finished(stop)) return "This stop is already done. Nothing more to scan here.";
  const bag = bagFor(world, tag, stop);
  if (!bag && hamperCode(tag)) return stop.kind === "laundry_pickup" ? "Every bag on this order is already scanned. If they left one more, take it, and WashHQ adds it at the count." : "That bag isn't on this order. Check the code under the square.";
  if (!bag || bag.orderId !== stop.orderId) return "That bag isn't for this stop. Check the tag and try again.";
  if (stop.status === "pending" && unloaded(stop, world.bags.filter((b) => b.orderId === stop.orderId)).length > 0) return LOAD_FIRST;
  const from: BagCustody[] = stop.kind === "laundry_pickup" ? ["tagged", "picked_up"] : ["ready", "out_for_delivery"];
  if (from.includes(bag.custody)) return null;
  return stop.kind === "laundry_pickup" ? "That bag was already picked up." : "That bag isn't clean yet. Leave it with WashHQ, and call us.";
}

/** Why the server didn't take it. Anything but a clear no is worth trying again. */
export function isNoSignal(error: { message?: string; code?: string; status?: number | string; statusCode?: string } | null, status?: number): boolean {
  if (!error) return false;
  const code = Number(status || error.statusCode || error.status) || 0;
  // 401: the sign-in couldn't be refreshed without signal.
  return code === 0 ? !error.code : code === 401 || code === 408 || code === 429 || code >= 500;
}

/** The first one that can go. A stop with something set aside waits behind it, because its steps have to go in order. */
export function nextToSend(items: readonly QueuedAction[], userId: string): QueuedAction | undefined {
  const mine = items.filter((i) => i.userId === userId);
  const stuck = new Set(mine.filter((i) => i.held).map((i) => i.stopId));
  return mine.find((i) => !stuck.has(i.stopId));
}

const saved = (n: number) => `${n} ${n === 1 ? "change is" : "changes are"} saved on this phone.`;
export const waitingLabel = (n: number): string => `${saved(n)} ${n === 1 ? "It'll" : "They'll"} send when you have signal.`;
/** There's signal, and the server is the one having trouble. */
export const heldLabel = (n: number): string => `${saved(n)} Our side is having trouble, so we'll keep trying. Nothing is lost.`;
