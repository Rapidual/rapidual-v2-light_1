/**
 * fetch, for a phone in a parking garage. Every call gives up in the end instead of
 * spinning forever. A read that drops is asked again. A write never is: only the
 * screen that sent it knows whether sending it twice is safe.
 */
import { gotThrough, KEEP, ownerOf, recall, remember, useLastSeen } from "@/lib/lastSeen";
import { useOnline } from "@/store/online";

/** One try at a read, and every try together. A read is small, so ten seconds of silence is a dead connection. */
const READ_MS = 10_000;
const READ_ALL_MS = 20_000;
/** The front door answered, but nobody was home. A read can safely knock again. */
const NOBODY = new Set([502, 503, 504, 520]);
/** With an answer from last time to show, don't keep someone waiting this long for a new one. */
const SOON_MS = 8_000;
/** Payments wait on Stripe, and the server gives up first. */
const FUNCTION_MS = 45_000;
const UPLOAD_MS = 120_000;
const WAITS = [400, 1200];

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function limitFor(url: string): number {
  if (url.includes("/storage/v1/")) return UPLOAD_MS;
  return url.includes("/functions/v1/") ? FUNCTION_MS : READ_MS;
}

async function once(input: RequestInfo | URL, init: RequestInit | undefined, ms: number): Promise<Response> {
  const stop = new AbortController();
  const theirs = init?.signal;
  const pass = () => stop.abort();
  if (theirs?.aborted) stop.abort();
  theirs?.addEventListener("abort", pass);
  const timer = setTimeout(pass, ms);
  try {
    return await fetch(input, { ...init, signal: stop.signal });
  } catch (error) {
    if (stop.signal.aborted && !theirs?.aborted) throw new TypeError("Network request timed out");
    throw error;
  } finally {
    clearTimeout(timer);
    theirs?.removeEventListener("abort", pass);
  }
}

async function ask(input: RequestInfo | URL, init?: RequestInit, most = Number.POSITIVE_INFINITY): Promise<Response> {
  const request = typeof input === "object" && "url" in input ? input : null;
  const ms = Math.min(most, limitFor(request ? request.url : String(input)));
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const tries = method === "GET" || method === "HEAD" ? WAITS : [];
  const start = Date.now();
  const left = () => (tries.length ? Math.min(ms, Math.max(1, READ_ALL_MS - (Date.now() - start))) : ms);
  for (const pause of tries) {
    try {
      const res = await once(input, init, left());
      if (!NOBODY.has(res.status)) return res;
    } catch (error) {
      if (init?.signal?.aborted || Date.now() - start + pause >= READ_ALL_MS) throw error;
    }
    await wait(pause);
  }
  return once(input, init, left());
}

export async function steadyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has(KEEP)) return ask(input, init);
  // Ours alone. The server never sees it.
  headers.delete(KEEP);
  const sent = { ...init, headers }, url = String(input) + (typeof init?.body === "string" ? init.body : ""), owner = ownerOf(headers), accept = headers.get("accept") ?? "";
  const last = owner ? await recall(owner, url, accept) : null;
  if (last && !useOnline.getState().online) return shown(last);
  try {
    const res = await ask(input, sent, last ? SOON_MS : undefined);
    if (res.ok && owner) void remember(owner, url, accept, res.clone());
    gotThrough();
    return res;
  } catch (error) {
    if (init?.signal?.aborted || !last) throw error;
    return shown(last);
  }
}

/** The oldest thing on screen is the time we say. */
function shown(last: { res: Response; at: number }): Response {
  const was = useLastSeen.getState().at;
  useLastSeen.setState({ at: was === null ? last.at : Math.min(was, last.at) });
  return last.res;
}
