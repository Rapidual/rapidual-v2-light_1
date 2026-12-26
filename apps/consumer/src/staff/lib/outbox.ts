import type { BagCustody, OrderStage, StopException } from "@rapidual/shared";
import type { BagRow, DispatchWorld, StopRow } from "@rapidual/utils";

/** One thing a driver did at a stop. Sending the same one twice is safe. */
export type StopAction =
  | { type: "scan"; stopId: string; tag: string }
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
      const tags = stop.scannedTags ?? [];
      const bags = move((b) => same(b.tagId, action.tag), stop.kind === "laundry_pickup" ? "picked_up" : "out_for_delivery");
      return patch({ status: "enroute", scannedTags: tags.some((t) => same(t, action.tag)) ? tags : [...tags, action.tag] }, bags);
    }
    case "start": return patch({ status: "enroute" });
    case "complete":
      return patch({ status: "completed" }, stop.kind === "laundry_return" ? move((b) => b.custody === "out_for_delivery", "delivered") : world.bags);
    case "problem": return patch({ status: "exception", exception: action.exception, exceptionNote: action.note });
    case "photo": return world;
  }
}

/** The route as the driver left it: what the server has, plus what this phone still has to send. */
export const withPending = (world: DispatchWorld, actions: readonly StopAction[]): DispatchWorld => actions.reduce(applyOne, world);

/**
 * The checks the server makes on a scan, for when it can't be asked. Without them a wrong
 * bag would go in the car, and the driver would hear about it streets later.
 */
export function refuseScan(world: DispatchWorld, stopId: string, tag: string): string | null {
  const stop = world.stops.find((s) => s.id === stopId);
  if (!stop) return "This stop isn't on your route anymore.";
  if (finished(stop)) return "This stop is already finished";
  const bag = world.bags.find((b) => same(b.tagId, tag));
  if (!bag || bag.orderId !== stop.orderId) return "That bag is not on this order";
  const from: BagCustody[] = stop.kind === "laundry_pickup" ? ["tagged", "picked_up"] : ["ready", "out_for_delivery"];
  return from.includes(bag.custody) ? null : `Bag ${bag.tagId} can't be scanned here`;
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
