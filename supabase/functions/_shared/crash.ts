import { scrubSentryEvent } from "../../../packages/utils/src/monitoring.ts";
import { sentryEnvelopeUrl } from "./alerts.ts";

/**
 * Crash reports from the server. Off until SENTRY_DSN is set, and on the moment it is: nothing to deploy again.
 * docs/observability.md says how. A report never changes what the caller gets, and never makes them wait.
 *
 * What goes: the function's name, the status, the error, and where in our code it was. Never the request, its headers, or who sent it.
 */
type Handler = (req: Request) => Response | Promise<Response>;
type Env = { get(name: string): string | undefined };

const SEND_MS = 2_000;
/** One broken thing can fail a thousand times a minute. The first one says it all. */
const QUIET_MS = 60_000;
const lastSent = new Map<string, number>();
const caughtBy = new WeakMap<Request, unknown>();

/** In a catch that answers politely: keeps the real error for the report. */
export function caught(req: Request, error: unknown): void {
  caughtBy.set(req, error);
}

export function framesOf(stack: string): { function: string; filename: string; lineno: number; colno: number; in_app: boolean }[] {
  return stack.split("\n").flatMap((line) => {
    const hit = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!hit) return [];
    const filename = hit[2].replace(/^.*\/functions\//, "functions/");
    return [{ function: hit[1] ?? "?", filename, lineno: Number(hit[3]), colno: Number(hit[4]), in_app: !/^(ext:|npm:|node:|https?:)|node_modules/.test(filename) }];
  }).reverse().slice(-40);
}

/** The whole report, with names, contact details, addresses, and card details already out of it. */
export function crashEvent(name: string, error: unknown, status: number, environment: string, now = Date.now()) {
  const real = error instanceof Error ? error : null;
  const said = real ? real.message : typeof error === "object" && error && "message" in error ? String(error.message) : String(error);
  return scrubSentryEvent({
    event_id: crypto.randomUUID().replaceAll("-", ""),
    timestamp: now / 1000,
    platform: "javascript",
    level: "error",
    environment,
    tags: { function: name, status: String(status) },
    exception: { values: [{ type: real?.name ?? "Error", value: said.slice(0, 500), ...(real?.stack ? { stacktrace: { frames: framesOf(real.stack) } } : {}) }] },
  });
}

/** Sends one report. Resolves either way. */
export async function reportCrash(name: string, error: unknown, status = 500, env: Env = Deno.env, send: typeof fetch = fetch): Promise<boolean> {
  try {
    const dsn = (env.get("SENTRY_DSN") ?? "").trim(), url = dsn ? sentryEnvelopeUrl(dsn) : null;
    if (!url) return false;
    const event = crashEvent(name, error, status, env.get("SENTRY_ENVIRONMENT")?.trim() || "production");
    const key = `${name} ${event.exception.values[0].value}`, now = Date.now();
    if (now - (lastSent.get(key) ?? 0) < QUIET_MS) return false;
    if (lastSent.size > 200) lastSent.clear();
    lastSent.set(key, now);
    const body = [{ event_id: event.event_id, dsn, sent_at: new Date(now).toISOString() }, { type: "event" }, event].map((part) => JSON.stringify(part)).join("\n");
    const answer = await send(url, { method: "POST", headers: { "Content-Type": "application/x-sentry-envelope" }, body, signal: AbortSignal.timeout(SEND_MS) });
    await answer.body?.cancel();
    return answer.ok;
  } catch {
    return false;
  }
}

/** Lets the answer go out first. Supabase keeps the function alive for this. */
function later(work: Promise<unknown>): void {
  (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(work);
}

/** The same answers as the handler gives, and a report when one is our fault: a throw, or a 500 and up. */
export function watched(name: string, handler: Handler, report: (name: string, error: unknown, status: number) => Promise<unknown> = reportCrash): Handler {
  return async (req) => {
    try {
      const answer = await handler(req);
      const error = caughtBy.get(req);
      // A plain 503 is how a function says it's switched off or Stripe is down. That's not a crash.
      if (answer.status >= 500 && (error !== undefined || answer.status !== 503)) later(report(name, error ?? new Error(`${name} answered ${answer.status}`), answer.status));
      return answer;
    } catch (error) {
      later(report(name, error, 500));
      throw error;
    }
  };
}

/** Use this in place of Deno.serve. */
export function serve(name: string, handler: Handler): void {
  Deno.serve(watched(name, handler));
}
