import { isTrackingTokenShape, type LinkTip, type TrackingViewModel } from "@rapidual/tracking-link";

export type LiveTrackLookup =
  | { status: "unconfigured" }
  | { status: "invalid" }
  | { status: "expired" }
  | { status: "disabled" }
  | { status: "missing" }
  | { status: "rate_limited" }
  | { status: "error"; message: string }
  | { status: "ready"; tracking: TrackingViewModel; tip: LinkTip };

export function isLiveTrackToken(value: string): boolean {
  return isTrackingTokenShape(value.trim());
}

export function trackingFunctionUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!url || url.includes("YOUR_")) return null;
  return `${url.replace(/\/$/, "")}/functions/v1/public-tracking`;
}

function statusFromCode(code: unknown, http: number): LiveTrackLookup {
  if (code === "disabled" || http === 403) return { status: "disabled" };
  if (code === "expired" || http === 410) return { status: "expired" };
  if (code === "invalid" || http === 400) return { status: "invalid" };
  if (code === "missing" || http === 404) return { status: "missing" };
  if (code === "rate_limited" || http === 429) return { status: "rate_limited" };
  if (code === "unconfigured" || http === 503) return { status: "unconfigured" };
  return { status: "error", message: "Tracking is unavailable right now. Try again in a moment." };
}

export async function lookupLiveTrack(token: string, fetchImpl: typeof fetch = fetch): Promise<LiveTrackLookup> {
  if (!isLiveTrackToken(token)) return { status: "invalid" };
  const endpoint = trackingFunctionUrl();
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!endpoint || !anon || anon.includes("YOUR_")) return { status: "unconfigured" };
  try {
    const response = await fetchImpl(`${endpoint}?token=${encodeURIComponent(token)}`, {
      headers: { apikey: anon, Authorization: `Bearer ${anon}`, Accept: "application/json" },
      cache: "no-store",
    });
    const payload = (await response.json().catch(() => null)) as { ok?: boolean; code?: string; tracking?: TrackingViewModel; tip?: LinkTip } | null;
    if (payload?.ok && payload.tracking) return { status: "ready", tracking: payload.tracking, tip: payload.tip ?? { state: "off" } };
    return statusFromCode(payload?.code, response.status);
  } catch {
    return { status: "error", message: "Tracking is unavailable right now. Try again in a moment." };
  }
}

export async function submitLiveTrackFeedback(
  token: string,
  body: { rating: number; comment: string; supportRequested: boolean },
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const endpoint = trackingFunctionUrl();
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!endpoint || !anon) return { ok: false, message: "Tracking is not connected." };
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        apikey: anon,
        Authorization: `Bearer ${anon}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ token, ...body }),
    });
    const payload = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
    if (payload?.ok) return { ok: true };
    return { ok: false, message: payload?.message ?? "Could not save that just now." };
  } catch {
    return { ok: false, message: "Could not save that just now." };
  }
}
