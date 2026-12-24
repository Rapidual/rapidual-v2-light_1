/**
 * Paths a notification tap is allowed to open. Anything else is ignored,
 * including absolute URLs and paths the app does not have.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[A-Za-z0-9_-]{1,64}$/;

export interface PushRoute {
  pattern: string;
  /** Dynamic segments that must be uuids. Other segments must be a short slug. */
  uuidParams?: readonly string[];
  /** Query keys the route already reads. Values are uuids, except `bags` which is digits. */
  query?: readonly string[];
}

/** Customer app routes. Order pushes use `/orders/:orderId`. */
export const CONSUMER_PUSH_ROUTES: readonly PushRoute[] = [
  { pattern: "/orders/:orderId", uuidParams: ["orderId"] },
  { pattern: "/track", query: ["id"] },
  { pattern: "/receipt/:id", uuidParams: ["id"], query: ["bags"] },
  { pattern: "/bag-tags/:id", uuidParams: ["id"], query: ["bags"] },
  { pattern: "/rate/:id", uuidParams: ["id"] },
  { pattern: "/report/:id", uuidParams: ["id"] },
  { pattern: "/retailer/:id" },
  { pattern: "/notifications" },
  { pattern: "/schedule" },
  { pattern: "/rewards" },
  { pattern: "/refer" },
  { pattern: "/wardrobe" },
  { pattern: "/cart" },
  { pattern: "/chat" },
  { pattern: "/recurring" },
  { pattern: "/payment-methods" },
  { pattern: "/impact" },
  { pattern: "/link-accounts" },
  { pattern: "/delete-account" },
  { pattern: "/onboarding" },
  { pattern: "/welcome" },
  { pattern: "/login" },
  { pattern: "/signup" },
  { pattern: "/(auth)/welcome" },
  { pattern: "/(auth)/login" },
  { pattern: "/(auth)/signup" },
  { pattern: "/(tabs)" },
  { pattern: "/(tabs)/index" },
  { pattern: "/(tabs)/marketplace" },
  { pattern: "/(tabs)/activity" },
  { pattern: "/(tabs)/profile" },
];

/** Driver app routes. Assignment pushes use `/stop/:id`. */
export const DRIVER_PUSH_ROUTES: readonly PushRoute[] = [
  { pattern: "/stop/:id", uuidParams: ["id"] },
  { pattern: "/(app)/stop/:id", uuidParams: ["id"] },
  { pattern: "/stops/:stopId", uuidParams: ["stopId"] },
  { pattern: "/manifest" },
  { pattern: "/dispatch" },
  { pattern: "/earnings" },
  { pattern: "/(app)/manifest" },
  { pattern: "/(app)/dispatch" },
  { pattern: "/(app)/earnings" },
  { pattern: "/(app)/washhq" },
  { pattern: "/(app)/washhq/:orderId", uuidParams: ["orderId"] },
  { pattern: "/washhq" },
  { pattern: "/washhq/:orderId", uuidParams: ["orderId"] },
  { pattern: "/login" },
  { pattern: "/(auth)/login" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function matchPattern(path: string, pattern: string, uuidParams: readonly string[]): Record<string, string> | null {
  const pathParts = path.split("/").filter((part) => part.length > 0);
  const patternParts = pattern.split("/").filter((part) => part.length > 0);
  if (pathParts.length !== patternParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i += 1) {
    const expected = patternParts[i];
    const actual = pathParts[i];
    if (!expected || actual == null) return null;
    if (expected.startsWith(":")) {
      const name = expected.slice(1);
      if (uuidParams.includes(name)) {
        if (!UUID.test(actual)) return null;
      } else if (!SLUG.test(actual)) {
        return null;
      }
      params[name] = actual;
    } else if (expected !== actual) {
      return null;
    }
  }
  return params;
}

function queryValueOk(key: string, value: string): boolean {
  if (key === "bags") return /^[1-9][0-9]{0,2}$/.test(value);
  return UUID.test(value);
}

/**
 * Returns the path to open, or null when the value is not a known in-app route.
 * The result keeps a validated query string.
 */
export function resolveNotificationUrl(raw: unknown, routes: readonly PushRoute[]): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (trimmed.includes("\\") || trimmed.includes("..")) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://rapidual.local");
  } catch {
    return null;
  }
  if (parsed.origin !== "https://rapidual.local" || parsed.username || parsed.password || parsed.hash) return null;

  const path = parsed.pathname;
  for (const route of routes) {
    const params = matchPattern(path, route.pattern, route.uuidParams ?? []);
    if (!params) continue;
    const allowed = new Set(route.query ?? []);
    const search = new URLSearchParams();
    let queryOk = true;
    parsed.searchParams.forEach((value, key) => {
      if (!allowed.has(key) || !queryValueOk(key, value)) queryOk = false;
      else search.append(key, value);
    });
    if (!queryOk) return null;
    const query = search.toString();
    return query.length > 0 ? `${path}?${query}` : path;
  }
  return null;
}

/** Reads `data.url` from an Expo notification response. */
export function readNotificationUrl(response: unknown): unknown {
  if (!isRecord(response)) return null;
  const notification = response.notification;
  if (!isRecord(notification)) return null;
  const request = notification.request;
  if (!isRecord(request)) return null;
  const content = request.content;
  if (!isRecord(content)) return null;
  const data = content.data;
  if (!isRecord(data) || !("url" in data)) return null;
  return data.url;
}

/** Stable id so a cold start does not open the same tap twice. */
export function notificationResponseId(response: unknown): string | null {
  if (!isRecord(response)) return null;
  const notification = response.notification;
  if (!isRecord(notification)) return null;
  const request = notification.request;
  if (!isRecord(request)) return null;
  return typeof request.identifier === "string" && request.identifier.length > 0 ? request.identifier : null;
}
