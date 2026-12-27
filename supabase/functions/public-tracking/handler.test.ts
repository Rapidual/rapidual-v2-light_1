import { mintTrackingToken } from "../../../packages/tracking-link/src/token.ts";
import { describe, expect, it } from "vitest";
import { handlePublicTracking, type TokenRow, type TrackingStore } from "./handler.ts";

const SECRET = "test-tracking-link-secret";

function memoryStore(row: TokenRow | null, extras?: Partial<TrackingStore>): TrackingStore {
  let viewed = 0;
  let saved = false;
  return {
    flagEnabled: async () => true,
    allow: async () => true,
    findToken: async () => row,
    markViewed: async () => {
      viewed += 1;
    },
    loadSource: async () => ({
      kind: "laundry",
      stage: "washing",
      customerName: "Jane Marie Smith",
      address: { line1: "123 Secret Street", city: "Irvine", zip: "92618" },
      bagCount: 2,
      bagCustody: "washing",
      driverName: "Alex Rivera",
    }),
    existingFeedback: async () => saved,
    saveFeedback: async () => {
      saved = true;
    },
    ...extras,
  };
}

describe("public-tracking handler", () => {
  it("returns a sanitized laundry view for a valid token", async () => {
    const minted = await mintTrackingToken(SECRET);
    const row: TokenRow = {
      id: "tok",
      token_hash: minted.tokenHash,
      order_id: "order",
      order_kind: "laundry",
      address_scope: "neighborhood",
      expires_at: "2027-01-10T00:00:00Z",
      revoked_at: null,
    };
    const response = await handlePublicTracking(
      new Request(`https://example.test/public-tracking?token=${encodeURIComponent(minted.token)}`),
      memoryStore(row),
      { signingSecret: SECRET, now: new Date("2026-12-26T00:00:00Z") },
    );
    expect(response.status).toBe(200);
    const payload = (await response.json()) as { ok: boolean; tracking: { recipientName: string; addressLabel: string; sustainability: { status: string } } };
    expect(payload.ok).toBe(true);
    expect(payload.tracking.recipientName).toBe("Jane S.");
    expect(payload.tracking.addressLabel).toBe("Irvine 92618");
    expect(JSON.stringify(payload)).not.toContain("Secret Street");
    expect(JSON.stringify(payload)).not.toContain("Rivera");
    expect(payload.tracking.sustainability.status).toBe("coming_soon");
  });

  it("refuses a disabled flag, an expired token, and a bad rating", async () => {
    const minted = await mintTrackingToken(SECRET);
    const live: TokenRow = {
      id: "tok",
      token_hash: minted.tokenHash,
      order_id: "order",
      order_kind: "laundry",
      address_scope: "neighborhood",
      expires_at: "2027-01-10T00:00:00Z",
      revoked_at: null,
    };
    const disabled = await handlePublicTracking(
      new Request(`https://example.test/?token=${minted.token}`),
      memoryStore(live, { flagEnabled: async () => false }),
      { signingSecret: SECRET },
    );
    expect(disabled.status).toBe(403);

    const expired = await handlePublicTracking(
      new Request(`https://example.test/?token=${minted.token}`),
      memoryStore({ ...live, expires_at: "2026-01-01T00:00:00Z" }),
      { signingSecret: SECRET, now: new Date("2026-12-26T00:00:00Z") },
    );
    expect(expired.status).toBe(410);

    const post = await handlePublicTracking(
      new Request("https://example.test/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: minted.token, rating: 9 }),
      }),
      memoryStore(live, {
        loadSource: async () => ({ kind: "laundry", stage: "delivered", customerName: "Jane Smith" }),
      }),
      { signingSecret: SECRET },
    );
    expect(post.status).toBe(400);
  });
});
