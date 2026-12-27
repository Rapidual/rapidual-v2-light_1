import {
  evaluateClaim,
  founderEscalation,
  type ClaimOrderSnapshot,
  type ExistingClaim,
  type PhotoEvidence,
} from "../../../packages/growth/src/index.ts";

export interface ClaimsUser {
  id: string;
}

export interface ClaimsStore {
  flagOn: () => Promise<boolean>;
  getOrder: (orderId: string) => Promise<ClaimOrderSnapshot | null>;
  existingClaims: (orderId: string) => Promise<ExistingClaim[]>;
  insertClaim: (row: {
    orderId: string;
    userId: string;
    type: string;
    amountCents: number;
    details: string;
    photoPaths: string[];
    photoMeta: PhotoEvidence[];
    deliveredAt: string;
    eligibleUntil: string;
    status: string;
  }) => Promise<{ id: string }>;
  now: () => Date;
}

export type Json = Record<string, unknown>;

const json = (body: Json, status = 200) => ({ status, body });

export async function handleClaimsTriage(
  user: ClaimsUser | null,
  body: Json | null,
  store: ClaimsStore,
): Promise<{ status: number; body: Json }> {
  if (!user) return json({ ok: false, code: "unauthorized", message: "Sign in to continue" }, 401);
  if (!body || typeof body.action !== "string") {
    return json({ ok: false, code: "bad_request", message: "action is required" }, 400);
  }
  if (!(await store.flagOn())) {
    return json({ ok: false, code: "off", message: "Claims aren't open in the app yet. Call us and we'll help." }, 403);
  }

  if (body.action === "eligibility") {
    const orderId = typeof body.orderId === "string" ? body.orderId : "";
    const order = orderId ? await store.getOrder(orderId) : null;
    if (!order || order.userId !== user.id) {
      return json({ ok: false, code: "not_found", message: "That order is gone." }, 404);
    }
    const existing = await store.existingClaims(order.id);
    return json({
      ok: true,
      deliveredAt: order.deliveredAt,
      existing,
    });
  }

  if (body.action !== "submit") {
    return json({ ok: false, code: "bad_request", message: "Unknown action" }, 400);
  }

  const orderId = typeof body.orderId === "string" ? body.orderId : "";
  const order = orderId ? await store.getOrder(orderId) : null;
  const existing = order ? await store.existingClaims(order.id) : [];
  const eligibility = evaluateClaim({
    userId: user.id,
    order,
    request: {
      type: body.type,
      amountCents: body.amountCents,
      details: body.details,
      photos: body.photos,
    },
    existing,
    now: store.now(),
  });
  if (!eligibility.ok) {
    const status = eligibility.code === "not_found" ? 404 : 409;
    return json({ ok: false, code: eligibility.code, message: eligibility.message }, status);
  }

  const saved = await store.insertClaim({
    orderId: order!.id,
    userId: user.id,
    type: eligibility.type,
    amountCents: eligibility.amountCents,
    details: eligibility.details,
    photoPaths: eligibility.photos.map((p) => p.path),
    photoMeta: eligibility.photos,
    deliveredAt: eligibility.deliveredAt,
    eligibleUntil: eligibility.eligibleUntil,
    status: eligibility.status,
  });

  const escalation = founderEscalation({
    claimId: saved.id,
    orderId: order!.id,
    type: eligibility.type,
    amountCents: eligibility.amountCents,
    details: eligibility.details,
    photoPaths: eligibility.photos.map((p) => p.path),
    status: eligibility.status,
  });

  return json({
    ok: true,
    claimId: saved.id,
    status: eligibility.status,
    escalation,
  });
}
