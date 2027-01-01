import {
  awardReferralCredits,
  checkReferralRedemption,
  generateReferralCode,
  ledgerBalanceCents,
  normalizeReferralCode,
  referralShareUrl,
  routePostDeliveryReview,
  type ReferralCodeRow,
  type ReferralRedemptionRow,
} from "../../../packages/growth/src/index.ts";

export interface GrowthUser {
  id: string;
}

export interface GrowthStore {
  flagOn: () => Promise<boolean>;
  getCode: (userId: string) => Promise<ReferralCodeRow | null>;
  insertCode: (userId: string, code: string) => Promise<ReferralCodeRow | null>;
  listCodes: () => Promise<ReferralCodeRow[]>;
  getRedemption: (refereeId: string) => Promise<ReferralRedemptionRow | null>;
  insertRedemption: (row: {
    refereeId: string;
    referrerId: string;
    code: string;
    idempotencyKey: string | null;
  }) => Promise<ReferralRedemptionRow>;
  completedOrderCount: (userId: string) => Promise<number>;
  getOrder: (orderId: string) => Promise<{
    id: string;
    userId: string;
    stage: string;
    paid: boolean;
  } | null>;
  unlockRedemption: (refereeId: string, orderId: string) => Promise<void>;
  insertLedger: (row: {
    userId: string;
    cents: number;
    reason: string;
    redemptionId: string | null;
    orderId: string | null;
    idempotencyKey: string;
  }) => Promise<"inserted" | "duplicate">;
  ledgerFor: (userId: string) => Promise<{ cents: number }[]>;
  saveReview: (row: {
    orderId: string;
    userId: string;
    stars: number;
    tipCents: number;
    issueReport: string | null;
    route: "app_store" | "support";
  }) => Promise<"inserted" | "duplicate">;
  randomBytes: (n: number) => Uint8Array;
}

export type Json = Record<string, unknown>;

const json = (body: Json, status = 200) => ({ status, body });

async function ensureCode(store: GrowthStore, userId: string): Promise<ReferralCodeRow> {
  const existing = await store.getCode(userId);
  if (existing) return existing;
  for (let i = 0; i < 8; i += 1) {
    const code = generateReferralCode(store.randomBytes);
    const inserted = await store.insertCode(userId, code);
    if (inserted) return inserted;
    const raced = await store.getCode(userId);
    if (raced) return raced;
  }
  throw new Error("code");
}

export async function handleGrowthReferrals(
  user: GrowthUser | null,
  body: Json | null,
  store: GrowthStore,
): Promise<{ status: number; body: Json }> {
  if (!user) return json({ ok: false, code: "unauthorized", message: "Sign in to continue" }, 401);
  if (!body || typeof body.action !== "string") {
    return json({ ok: false, code: "bad_request", message: "action is required" }, 400);
  }
  if (!(await store.flagOn())) {
    return json({ ok: false, code: "off", message: "Referrals aren't open yet." }, 403);
  }

  if (body.action === "code") {
    const row = await ensureCode(store, user.id);
    const ledger = await store.ledgerFor(user.id);
    const redemption = await store.getRedemption(user.id);
    return json({
      ok: true,
      code: row.code,
      url: referralShareUrl(row.code),
      giveCents: 1000,
      getCents: 1000,
      balanceCents: ledgerBalanceCents(ledger),
      redeemed: redemption != null,
      unlocked: redemption?.status === "unlocked",
    });
  }

  if (body.action === "redeem") {
    const codes = await store.listCodes();
    const existing = await store.getRedemption(user.id);
    const completed = await store.completedOrderCount(user.id);
    const check = checkReferralRedemption({
      refereeId: user.id,
      code: body.code,
      codes,
      existing,
      refereeCompletedOrders: completed,
    });
    if (!check.ok) return json({ ok: false, code: check.code, message: check.message }, 409);
    const key = typeof body.idempotencyKey === "string" && body.idempotencyKey.trim()
      ? body.idempotencyKey.trim().slice(0, 80)
      : `redeem:${user.id}:${check.code}`;
    const redemption = await store.insertRedemption({
      refereeId: user.id,
      referrerId: check.referrerId,
      code: check.code,
      idempotencyKey: key,
    });
    return json({
      ok: true,
      status: redemption.status,
      code: redemption.code,
      message: "Credit unlocks when your first order is complete.",
    });
  }

  if (body.action === "award") {
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    const order = orderId ? await store.getOrder(orderId) : null;
    if (!order || order.userId !== user.id) {
      return json({ ok: false, code: "not_found", message: "That order is gone." }, 404);
    }
    const redemption = await store.getRedemption(user.id);
    const completed = order.stage === "delivered" && order.paid;
    const count = await store.completedOrderCount(user.id);
    const award = awardReferralCredits({
      redemption,
      refereeId: user.id,
      orderId: order.id,
      orderCompleted: completed,
      refereeCompletedOrdersIncludingThis: count,
    });
    if (!award.ok) return json({ ok: false, code: award.code, message: award.message }, 409);
    if (!award.alreadyUnlocked) {
      for (const row of award.awards) {
        await store.insertLedger({
          userId: row.userId,
          cents: row.cents,
          reason: row.reason,
          redemptionId: null,
          orderId: order.id,
          idempotencyKey: row.idempotencyKey,
        });
      }
      await store.unlockRedemption(user.id, order.id);
    }
    return json({ ok: true, unlocked: true, alreadyUnlocked: award.alreadyUnlocked });
  }

  if (body.action === "review") {
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    const order = orderId ? await store.getOrder(orderId) : null;
    if (!order || order.userId !== user.id) {
      return json({ ok: false, code: "not_found", message: "That order is gone." }, 404);
    }
    if (order.stage !== "delivered") {
      return json({ ok: false, code: "not_delivered", message: "Rate the order after it's delivered." }, 409);
    }
    const routed = routePostDeliveryReview({
      stars: typeof body.stars === "number" ? body.stars : Number.NaN,
      issueReport: typeof body.issueReport === "string" ? body.issueReport : null,
      tipCents: typeof body.tipCents === "number" ? body.tipCents : 0,
    });
    if ("ok" in routed && routed.ok === false) {
      return json({ ok: false, code: "bad_rating", message: routed.message }, 400);
    }
    if (!("route" in routed)) {
      return json({ ok: false, code: "bad_rating", message: "Pick a rating from 1 to 5 stars." }, 400);
    }
    await store.saveReview({
      orderId: order.id,
      userId: user.id,
      stars: routed.stars,
      tipCents: routed.tipCents,
      issueReport: routed.issueReport,
      route: routed.route,
    });
    return json({
      ok: true,
      route: routed.route,
      promptAppStore: routed.promptAppStore,
      supportEmail: routed.supportEmail,
      supportPhone: routed.supportPhone,
    });
  }

  if (body.action === "validate") {
    const code = normalizeReferralCode(body.code);
    if (!code) return json({ ok: false, code: "invalid", message: "That code isn't valid." }, 400);
    const codes = await store.listCodes();
    const owner = codes.find((row) => row.code === code);
    if (!owner) return json({ ok: false, code: "unknown_code", message: "That code isn't valid." }, 404);
    if (owner.userId === user.id) {
      return json({ ok: false, code: "self", message: "That's your own code. Send it to a friend." }, 409);
    }
    return json({ ok: true, code, url: referralShareUrl(code) });
  }

  return json({ ok: false, code: "bad_request", message: "Unknown action" }, 400);
}
