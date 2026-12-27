import { describe, expect, it } from "vitest";
import { handleClaimsTriage, type ClaimsStore } from "./handler.ts";
import type { ClaimOrderSnapshot, ExistingClaim } from "../../../packages/growth/src/index.ts";

const photo = {
  path: "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/bag.jpg",
  contentType: "image/jpeg",
  byteLength: 1200,
  capturedAt: "2026-12-25T12:00:00.000Z",
};

function memoryStore(order: ClaimOrderSnapshot | null, now: Date, flag = true): ClaimsStore & { claims: ExistingClaim[] } {
  const claims: ExistingClaim[] = [];
  return {
    claims,
    flagOn: async () => flag,
    getOrder: async (orderId) => (order && order.id === orderId ? order : null),
    existingClaims: async () => claims,
    insertClaim: async (row) => {
      claims.push({ type: row.type as ExistingClaim["type"], status: row.status as ExistingClaim["status"], amountCents: row.amountCents });
      return { id: "claim-1" };
    },
    now: () => now,
  };
}

const order: ClaimOrderSnapshot = {
  id: "ord-1",
  userId: "user-1",
  stage: "delivered",
  paid: true,
  amountCents: 1800,
  deliveredAt: "2026-12-24T18:00:00.000Z",
};

describe("claims-triage handler", () => {
  it("refuses when the flag is off", async () => {
    const store = memoryStore(order, new Date("2026-12-25T18:00:00.000Z"), false);
    const result = await handleClaimsTriage({ id: "user-1" }, { action: "submit", orderId: "ord-1", type: "refund", details: "Not clean." }, store);
    expect(result.status).toBe(403);
  });

  it("records a refund inside 48 hours and returns the founder payload", async () => {
    const store = memoryStore(order, new Date("2026-12-25T18:00:00.000Z"));
    const result = await handleClaimsTriage({
      id: "user-1",
    }, { action: "submit", orderId: "ord-1", type: "refund", details: "Not clean enough." }, store);
    expect(result.body.ok).toBe(true);
    expect(result.body.escalation).toMatchObject({
      toEmail: "thomas@rapidual.com",
      toPhone: "(714) 321-1421",
      type: "refund",
    });
  });

  it("refuses a refund after 48 hours", async () => {
    const store = memoryStore(order, new Date("2026-12-26T18:00:01.000Z"));
    const result = await handleClaimsTriage({
      id: "user-1",
    }, { action: "submit", orderId: "ord-1", type: "refund", details: "Not clean enough." }, store);
    expect(result.body.code).toBe("window_closed");
  });

  it("refuses lost or damaged coverage over $100", async () => {
    const store = memoryStore(order, new Date("2026-12-25T18:00:00.000Z"));
    const result = await handleClaimsTriage({
      id: "user-1",
    }, {
      action: "submit",
      orderId: "ord-1",
      type: "lost_damaged",
      amountCents: 10001,
      details: "A coat is torn.",
      photos: [photo],
    }, store);
    expect(result.body.code).toBe("cap");
  });
});
