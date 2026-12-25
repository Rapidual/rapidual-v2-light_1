import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";

/**
 * The last good answer to a few reads: a customer's own orders, receipts, bag tags, and addresses. With no signal,
 * that's what shows, with the time it's from. A read asks for this by name (`keep`), so nothing that decides
 * something, like whether a booking went through, is ever answered from here.
 */
export const KEEP = "x-keep-last";
/** On a read whose last answer is worth showing: `.setHeader(...keep)`. */
export const keep = [KEEP, "1"] as const;

const PREFIX = "rapidual.last.";
const MOST = 40;
const BIGGEST = 200_000;
const OLDEST_MS = 14 * 86_400_000;

/** When what's on screen is from, or null when it's fresh. `back` goes up when the server answers again. */
export const useLastSeen = create<{ at: number | null; back: number }>(() => ({ at: null, back: 0 }));
/** One read can keep failing while the rest work. Refreshing everything each time would never end. */
const AGAIN_MS = 30_000;
let refreshed = 0;
/** A read got through after some were answered from here. What's on screen is due a refresh. */
export function gotThrough(now = Date.now()): void {
  const { at, back } = useLastSeen.getState();
  if (at === null) return;
  const due = now - refreshed >= AGAIN_MS;
  if (due) refreshed = now;
  useLastSeen.setState({ at: null, back: due ? back + 1 : back });
}

interface Kept { at: number; url: string; status: number; body: string; type: string }

/** Whose it is, from the token the read went out with. No one signed in means nothing is kept. */
export function ownerOf(headers: Headers): string | null {
  const part = headers.get("authorization")?.split(".")[1];
  if (!part) return null;
  try {
    const sub = (JSON.parse(globalThis.atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown }).sub;
    return typeof sub === "string" && sub ? sub : null;
  } catch {
    return null;
  }
}
/** The answer's shape counts too: one row and a list of one are different answers. */
const keyOf = (owner: string, url: string, accept: string) => `${PREFIX}${owner}.${accept.includes("object") ? "1" : "n"}.${url.replace(/^https?:\/\/[^/]+/, "")}`;

export async function remember(owner: string, url: string, accept: string, res: Response, now = Date.now()): Promise<void> {
  try {
    const body = await res.text();
    if (body.length > BIGGEST) return;
    const kept: Kept = { at: now, url, status: res.status, body, type: res.headers.get("content-type") ?? "application/json" };
    await AsyncStorage.setItem(keyOf(owner, url, accept), JSON.stringify(kept));
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
    if (keys.length <= MOST) return;
    const ages = (await AsyncStorage.multiGet(keys)).map(([k, v]) => ({ k, at: v ? (JSON.parse(v) as Kept).at : 0 })).sort((a, b) => a.at - b.at);
    await AsyncStorage.multiRemove(ages.slice(0, keys.length - MOST).map((a) => a.k));
  } catch {
    // Full, or unreadable. Next time it'll load from the server like always.
  }
}

export async function recall(owner: string, url: string, accept: string, now = Date.now()): Promise<{ res: Response; at: number } | null> {
  try {
    const raw = await AsyncStorage.getItem(keyOf(owner, url, accept));
    if (!raw) return null;
    const kept = JSON.parse(raw) as Kept;
    if (now - kept.at > OLDEST_MS) return null;
    return { at: kept.at, res: new Response(kept.body, { status: kept.status, headers: { "content-type": kept.type } }) };
  } catch {
    return null;
  }
}

/** Sign-out. The next person on this phone sees none of it. */
export async function forgetLastSeen(): Promise<void> {
  useLastSeen.setState({ at: null });
  try {
    await AsyncStorage.multiRemove((await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX)));
  } catch {
    // Nothing to remove.
  }
}
