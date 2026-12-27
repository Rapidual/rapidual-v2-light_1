import {
  buildTrackingViewModel,
  canSubmitFeedback,
  hashTrackingToken,
  isTrackingTokenShape,
  readSigningSecret,
  sha256Hex,
  trackingTokenStatus,
  validateFeedback,
  verifyTrackingTokenMac,
  type TrackingKind,
  type TrackingSource,
  type TrackingViewModel,
} from "../../../packages/tracking-link/src/index.ts";
import { linkTipMessage, type LinkTip } from "../../../packages/tracking-link/src/tips.ts";
import { checkTip, payTip, type TipAnswer, type TipDeps } from "../_shared/linkTips.ts";
import { serviceAreaCity } from "../../../packages/shared/src/serviceArea.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export interface TokenRow {
  id: string;
  token_hash: string;
  order_id: string;
  order_kind: TrackingKind;
  address_scope: "neighborhood" | "full";
  expires_at: string;
  revoked_at: string | null;
}

export interface TrackingStore {
  flagEnabled(): Promise<boolean>;
  allow(tokenHash: string, ipHash: string, kind: "get" | "post"): Promise<boolean>;
  findToken(tokenHash: string): Promise<TokenRow | null>;
  markViewed(tokenId: string): Promise<void>;
  loadSource(row: TokenRow): Promise<TrackingSource | null>;
  existingFeedback(tokenId: string): Promise<boolean>;
  /** Off when it can't be read. */
  tipState(tokenId: string): Promise<LinkTip>;
  saveFeedback(input: {
    tokenId: string;
    orderId: string;
    rating: number;
    comment: string | null;
    supportRequested: boolean;
  }): Promise<void>;
}

export interface HandlerEnv {
  signingSecret: string | null;
  now?: Date;
  /** Null when Stripe isn't connected. Then nobody is offered a tip. */
  tips?: TipDeps | null;
}

function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("cf-connecting-ip") || "unknown";
}

async function resolveToken(req: Request, store: TrackingStore, env: HandlerEnv, kind: "get" | "post") {
  const secret = env.signingSecret;
  if (!secret) return { error: json({ ok: false, code: "unconfigured", message: "Tracking is not connected." }, 503) };

  const url = new URL(req.url);
  let token = url.searchParams.get("token")?.trim() ?? "";
  let body: Record<string, unknown> | null = null;
  if (kind === "post") {
    body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (typeof body?.token === "string") token = body.token.trim();
  }
  if (!token || !isTrackingTokenShape(token) || !(await verifyTrackingTokenMac(token, secret))) {
    return { error: json({ ok: false, code: "invalid", message: "That tracking link is not valid." }, 400) };
  }

  const tokenHash = await hashTrackingToken(token);
  const ipHash = await sha256Hex(clientIp(req));
  // Asking what happened to a tip is a look, not another try.
  if (!(await store.allow(tokenHash, ipHash, body?.action === "tip_check" ? "get" : kind))) {
    return { error: json({ ok: false, code: "rate_limited", message: "Too many tracking requests. Try again shortly." }, 429) };
  }
  if (!(await store.flagEnabled())) {
    return { error: json({ ok: false, code: "disabled", message: "Public tracking links are not open yet." }, 403) };
  }

  const row = await store.findToken(tokenHash);
  const status = trackingTokenStatus(
    row
      ? { tokenHash: row.token_hash, orderId: row.order_id, expiresAt: row.expires_at, revokedAt: row.revoked_at }
      : null,
    env.now ?? new Date(),
  );
  if (status === "expired") return { error: json({ ok: false, code: "expired", message: "This tracking link has expired." }, 410) };
  if (status !== "ok" || !row) return { error: json({ ok: false, code: "invalid", message: "That tracking link is not valid." }, 404) };
  return { row, body, tokenHash, ipHash };
}

export async function handlePublicTracking(req: Request, store: TrackingStore, env: HandlerEnv): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (req.method === "GET") {
    const resolved = await resolveToken(req, store, env, "get");
    if ("error" in resolved && resolved.error) return resolved.error;
    const row = resolved.row!;
    const source = await store.loadSource(row);
    if (!source) return json({ ok: false, code: "missing", message: "We could not find that order." }, 404);
    const alreadyRated = await store.existingFeedback(row.id);
    const view: TrackingViewModel = buildTrackingViewModel({
      ...source,
      addressAuthorized: row.address_scope === "full",
      alreadyRated,
    });
    await store.markViewed(row.id);
    const tip: LinkTip = await store.tipState(row.id);
    return json({ ok: true, tracking: view, tip: tip.state === "paid" || env.tips ? tip : { state: "off" } });
  }

  if (req.method === "POST") {
    const resolved = await resolveToken(req, store, env, "post");
    if ("error" in resolved && resolved.error) return resolved.error;
    const row = resolved.row!, action = resolved.body?.action;
    if (action === "tip" || action === "tip_check") {
      if (!env.tips) return json({ ok: false, code: "tips_off", message: linkTipMessage("tips_off") }, 503);
      const input = { tokenHash: resolved.tokenHash!, ipHash: resolved.ipHash!, body: resolved.body ?? null };
      let said: TipAnswer;
      try {
        said = await (action === "tip" ? payTip : checkTip)(env.tips, input);
      } catch {
        // Stripe may have taken it. Its own message to us will settle it, so nobody is told it failed.
        said = { status: 503, body: { ok: false, code: "unknown", message: linkTipMessage("unknown") } };
      }
      return json(said.body, said.status);
    }
    // It never charged anyone. Say so, instead of keeping a promise nobody paid for.
    if (Number(resolved.body?.tipCents ?? resolved.body?.tip_cents ?? 0) !== 0) return json({ ok: false, code: "invalid_feedback", message: "A tip is paid by itself, with a card." }, 400);
    const source = await store.loadSource(row);
    if (!source) return json({ ok: false, code: "missing", message: "We could not find that order." }, 404);
    const view = buildTrackingViewModel({
      ...source,
      addressAuthorized: row.address_scope === "full",
      alreadyRated: await store.existingFeedback(row.id),
    });
    if (!canSubmitFeedback(view.delivered, view.alreadyRated)) {
      return json({ ok: false, code: "not_ready", message: "Feedback opens after delivery, and only once." }, 409);
    }
    const checked = validateFeedback({
      rating: resolved.body?.rating,
      comment: resolved.body?.comment,
      supportRequested: resolved.body?.supportRequested ?? resolved.body?.support_requested,
    });
    if (!checked.ok) return json({ ok: false, code: "invalid_feedback", message: checked.message }, 400);
    await store.saveFeedback({
      tokenId: row.id,
      orderId: row.order_id,
      rating: checked.rating,
      comment: checked.comment,
      supportRequested: checked.supportRequested,
    });
    return json({ ok: true, saved: true });
  }

  return json({ ok: false, code: "method", message: "GET or POST only." }, 405);
}

export function neighborhoodForZip(zip: string | null | undefined, city: string | null | undefined): string | null {
  if (zip) {
    const mapped = serviceAreaCity(zip);
    if (mapped) return mapped;
  }
  return city?.trim() || null;
}

export { readSigningSecret };
