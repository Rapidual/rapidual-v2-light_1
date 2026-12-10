/**
 * Pure Sentry setup shared by the apps and the edge functions.
 * No SDK import: callers no-op until a DSN is actually set.
 */

const SENSITIVE_KEYS = new Set([
  "email",
  "emailaddress",
  "ip",
  "ipaddress",
  "address",
  "street",
  "streetaddress",
  "line1",
  "line2",
  "addressline1",
  "addressline2",
  "postalcode",
  "zip",
  "zipcode",
  "token",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "apikey",
  "authorization",
  "password",
  "secret",
  "cookie",
  "cookies",
  "setcookie",
  "phone",
  "telephone",
  "phonenumber",
  "mobile",
  "lat",
  "lng",
  "lon",
  "latitude",
  "longitude",
  "coordinates",
  "coords",
  "clientsecret",
  "stripesignature",
  "xpushsecret",
  "xapikey",
]);

export interface SentryEventLike {
  message?: string;
  user?: Record<string, unknown> | null;
  request?: Record<string, unknown>;
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: unknown[];
  exception?: { values?: Array<{ type?: string; value?: string }> };
  [key: string]: unknown;
}

export interface SentryRelease {
  release: string;
  dist: string;
  environment: string;
}

export interface SentryClientOptions {
  dsn: string;
  environment: string;
  release: string;
  dist: string;
  sendDefaultPii: false;
  tracesSampleRate: 0;
  replaysSessionSampleRate: 0;
  replaysOnErrorSampleRate: 0;
  integrations: typeof withoutReplay;
  beforeSend: (event: SentryEventLike) => SentryEventLike;
}

export type NamedIntegration = { name: string };

/** True only when a non-blank DSN is configured. */
export function shouldInitSentry(dsn: string | null | undefined): dsn is string {
  return typeof dsn === "string" && dsn.trim().length > 0;
}

/**
 * Release and dist match the native SDK: `{appId}@{version}+{build}`, dist = build.
 * Environment comes from the EAS build profile baked into the app at build time.
 */
export function sentryRelease(input: {
  appId?: string | null;
  version?: string | null;
  build?: string | null;
  environment?: string | null;
}): SentryRelease {
  const version = input.version?.trim() || "0.0.0";
  const dist = input.build?.trim() || "0";
  const appId = input.appId?.trim();
  return {
    release: appId ? `${appId}@${version}+${dist}` : `${version}+${dist}`,
    dist,
    environment: input.environment?.trim() || "development",
  };
}

/** Session replay is not used. Drop it if a default integration list contains it. */
export function withoutReplay<T extends NamedIntegration>(integrations: readonly T[]): T[] {
  return integrations.filter((integration) => integration.name !== "MobileReplay" && integration.name !== "Replay");
}

/** Start Sentry only when a DSN is set. Returns false without calling `start`. */
export function initSentry(input: {
  dsn: string | null | undefined;
  environment: string;
  release: string;
  dist: string;
  start: (options: SentryClientOptions) => void;
}): boolean {
  if (!shouldInitSentry(input.dsn)) return false;
  input.start({
    dsn: input.dsn.trim(),
    environment: input.environment,
    release: input.release,
    dist: input.dist,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    integrations: withoutReplay,
    beforeSend: scrubSentryEvent,
  });
  return true;
}

/** Copy the event with emails, phones, addresses, coordinates, Stripe ids, and secrets removed. */
export function scrubSentryEvent<T>(event: T): T {
  if (event === null || typeof event !== "object") return event;
  return walk(event, 0, new WeakSet()) as T;
}

function walk(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 8) return "[max-depth]";
  if (seen.has(value)) return "[circular]";
  seen.add(value);

  if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1, seen));

  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(normalizeKey(key))) continue;
    out[key] = walk(child, depth + 1, seen);
  }
  return out;
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, "");
}

function redactString(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b[A-Za-z0-9]+_secret_[A-Za-z0-9]+\b/g, "[token]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[token]")
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+\b/g, "[token]")
    .replace(/\bwhsec_[A-Za-z0-9]+\b/g, "[token]")
    .replace(/\bBearer\s+\S+/gi, "[token]")
    .replace(/ExponentPushToken\[[^\]]+\]/g, "[token]")
    .replace(
      /([?&#\s]|^)((?:token|access_token|refresh_token|id_token|api_key|apikey|secret|password|authorization)=)[^&#\s]*/gi,
      "$1$2[token]",
    )
    .replace(
      /\b(?:seti|price|prod|card|acct|cus|src|tok|sub|txn|pmt|evt|pi|pm|ch|re|po|py|si|ii|dp|ba|bt|file|link|in)_[A-Za-z0-9]{8,}\b/g,
      "[token]",
    )
    .replace(/(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]\d{3}[\s.-]\d{4}\b/g, "[phone]")
    .replace(/\+\d{10,15}\b/g, "[phone]")
    .replace(/-?\d{1,3}\.\d{4,}\s*,\s*-?\d{1,3}\.\d{4,}/g, "[coordinates]")
    .replace(/\b(?:lat(?:itude)?|lng|lon|long(?:itude)?)\s*[:=]\s*-?\d{1,3}(?:\.\d+)?\b/gi, "[coordinates]")
    .replace(
      /\b\d{1,6}\s+(?:[A-Za-z0-9.'-]+\s+){0,5}(?:Street|St|Avenue|Ave|Boulevard|Blvd|Road|Rd|Drive|Dr|Lane|Ln|Way|Court|Ct|Place|Pl|Terrace|Ter)\b\.?/gi,
      "[address]",
    )
    .replace(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, "[ip]");
}
