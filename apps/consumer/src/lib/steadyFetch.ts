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
/** Signing in is one try, and checking a password is slow on purpose. */
const AUTH_MS = 25_000;
const WAITS = [400, 1200];

const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function limitFor(url: string): number {
  if (url.includes("/storage/v1/")) return UPLOAD_MS;
  if (url.includes("/auth/v1/")) return AUTH_MS;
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

/** Questions that change nothing, though they're sent as a POST. The same one twice at once is one question. */
const ONLY_READS = /\/rpc\/(money_watch|buying_board|my_buildings|desk_day|building_report|admin_buildings|my_switches|my_loads|order_help|room_context|plant_names|on_demand_status|on_demand_rules|impact_for_user|live_stores|same_day_shop|saved_details|my_laundry_run|shop_today|shop_days|shop_finds|available_pickup_days|committed_bags|delight|shop_plus|big_stores|order_tracking|plant_board|my_add_on|driver_pay|my_autopilot|neighbor_link|neighbor_board|ops_room|my_papers|papers_board|my_health|benefits_board|my_incidents|incident_board|impact_story|impact_proof|order_updates|order_timeline|update_log|partner_report|money_board|money_export|driver_tax_year|account_closing|apple_pay)$/;
const asking = new Map<string, Promise<Response>>();
let writes = 0;

/** What this question is, if it only reads. Null means send it, whatever else is on its way. */
function readKey(input: RequestInfo | URL, init?: RequestInit): string | null {
  if (typeof input === "object" && "url" in input) return null;
  const url = String(input), method = (init?.method ?? "GET").toUpperCase();
  if (init?.signal || url.includes("/storage/v1/") || url.includes("/auth/v1/")) return null;
  if (method !== "GET" && !(method === "POST" && ONLY_READS.test(url.split("?")[0] ?? ""))) return null;
  const headers = [...new Headers(init?.headers)].filter(([k]) => !k.startsWith("x-client")).map((h) => h.join(":")).sort().join("|");
  return `${method} ${url} ${typeof init?.body === "string" ? init.body : ""} ${headers}`;
}

/**
 * Several parts of a screen often ask for the same thing in the same moment. They share one answer.
 * Only while it's on its way, and never across a change: a read that starts after a write is always a new one.
 */
export async function steadyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const key = readKey(input, init);
  if (key === null) {
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET" || method === "HEAD") return send(input, init);
    writes += 1;
    try { return await send(input, init); } finally { writes += 1; }
  }
  const mine = `${writes} ${key}`;
  let answer = asking.get(mine);
  if (!answer) {
    answer = send(input, init).finally(() => asking.delete(mine));
    asking.set(mine, answer);
  }
  return (await answer).clone();
}

async function send(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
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
