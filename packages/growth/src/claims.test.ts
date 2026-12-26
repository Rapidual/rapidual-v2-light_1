import { describe, expect, it } from "vitest";
import { careWindowOpen, evaluateClaim, founderEscalation } from "./claims.ts";

const deliveredAt = "2026-12-24T18:00:00.000Z";
const within = new Date("2026-12-25T18:00:00.000Z");
const after = new Date("2026-12-26T18:00:01.000Z");

const order = {
  id: "ord-1",
  userId: "user-1",
  stage: "delivered",
  paid: true,
  amountCents: 1800,
  deliveredAt,
};

const photo = {
  path: "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/bag.jpg",
  contentType: "image/jpeg" as const,
  byteLength: 1200,
  capturedAt: "2026-12-25T12:00:00.000Z",
};

describe("48-hour window", () => {
  it("is open for 48 hours after delivery and closed after", () => {
    expect(careWindowOpen(deliveredAt, within)).toBe(true);
    expect(careWindowOpen(deliveredAt, new Date("2026-12-26T18:00:00.000Z"))).toBe(false);
    expect(careWindowOpen(deliveredAt, after)).toBe(false);
  });
});

describe("rewash and refund", () => {
  it("accepts a rewash inside 48 hours with a photo", () => {
    const result = evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "rewash", details: "The shirts still smell.", photos: [photo] },
      existing: [],
      now: within,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe("founder_review");
    expect(result.amountCents).toBe(0);
  });

  it("accepts a full refund inside 48 hours for the paid amount", () => {
    const result = evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "refund", details: "Not clean enough to wear.", photos: [] },
      existing: [],
      now: within,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.amountCents).toBe(1800);
  });

  it("refuses a rewash or refund after 48 hours", () => {
    expect(evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "refund", details: "Still not right.", photos: [] },
      existing: [],
      now: after,
    })).toMatchObject({ ok: false, code: "window_closed" });
  });

  it("refuses a second rewash or refund on the same order", () => {
    expect(evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "rewash", details: "Still not right.", photos: [photo] },
      existing: [{ type: "rewash", status: "founder_review", amountCents: 0 }],
      now: within,
    })).toMatchObject({ ok: false, code: "already_asked" });
  });
});

describe("$100 lost or damaged", () => {
  it("accepts coverage up to $100 with a photo", () => {
    const result = evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "lost_damaged", amountCents: 10000, details: "A wool coat is torn.", photos: [photo] },
      existing: [],
      now: after,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.amountCents).toBe(10000);
  });

  it("refuses more than $100 on one order", () => {
    expect(evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "lost_damaged", amountCents: 10001, details: "A wool coat is torn.", photos: [photo] },
      existing: [],
      now: within,
    })).toMatchObject({ ok: false, code: "cap" });

    expect(evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "lost_damaged", amountCents: 4000, details: "A second item is torn.", photos: [photo] },
      existing: [{ type: "lost_damaged", status: "approved", amountCents: 7000 }],
      now: within,
    })).toMatchObject({ ok: false, code: "cap" });
  });

  it("requires a photo", () => {
    expect(evaluateClaim({
      userId: "user-1",
      order,
      request: { type: "lost_damaged", amountCents: 2500, details: "A wool coat is torn.", photos: [] },
      existing: [],
      now: within,
    })).toMatchObject({ ok: false, code: "photos" });
  });
});

describe("founder escalation", () => {
  it("addresses Thomas at the published support contacts", () => {
    const payload = founderEscalation({
      claimId: "claim-1",
      orderId: "ord-1",
      type: "lost_damaged",
      amountCents: 2500,
      details: "A wool coat is torn.",
      photoPaths: [photo.path],
      status: "founder_review",
    });
    expect(payload.toEmail).toBe("thomas@rapidual.com");
    expect(payload.toPhone).toBe("(714) 321-1421");
    expect(payload.subject).toContain("lost or damaged");
  });
});
