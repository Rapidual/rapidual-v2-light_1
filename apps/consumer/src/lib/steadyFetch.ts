/**
 * fetch, for a phone in a parking garage. Every call gives up in the end instead of
 * spinning forever. A read that drops is asked again. A write never is: only the
 * screen that sent it knows whether sending it twice is safe.
 */
const READ_MS = 20_000;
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

export async function steadyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = typeof input === "object" && "url" in input ? input : null;
  const ms = limitFor(request ? request.url : String(input));
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const tries = method === "GET" || method === "HEAD" ? WAITS : [];
  for (const pause of tries) {
    try {
      return await once(input, init, ms);
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      await wait(pause);
    }
  }
  return once(input, init, ms);
}
