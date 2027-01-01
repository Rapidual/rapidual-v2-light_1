import { mintTrackingToken } from "../../../packages/tracking-link/src/token.ts";
import { describe, expect, it } from "vitest";
import type { TipDeps } from "../_shared/linkTips.ts";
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
    tipState: async () => ({ state: "open" }),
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

  const live = (hash: string, more: Partial<TokenRow> = {}): TokenRow => ({ id: "tok", token_hash: hash, order_id: "order", order_kind: "laundry", address_scope: "neighborhood", expires_at: "2027-01-10T00:00:00Z", revoked_at: null, ...more });
  const refuse = () => { throw new Error("nothing should be asked of Stripe or the database"); };
  const never: TipDeps = { reserve: refuse, settle: refuse, toCheck: refuse, refunded: refuse, charge: refuse, retrieve: refuse, cancel: refuse, refund: refuse };
  const post = (body: unknown) => new Request("https://example.test/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const now = new Date("2026-12-26T00:00:00Z");

  it("offers a tip only when one can be charged", async () => {
    const t = await mintTrackingToken(SECRET), get = () => new Request(`https://example.test/?token=${t.token}`);
    const read = async (tips: TipDeps | null, store = memoryStore(live(t.tokenHash))) => ((await (await handlePublicTracking(get(), store, { signingSecret: SECRET, now, tips })).json()) as { tip: { state: string } }).tip.state;
    expect([await read(never), await read(null)]).toEqual(["open", "off"]);
    // A receipt still shows if Stripe is disconnected later.
    expect(await read(null, memoryStore(live(t.tokenHash), { tipState: async () => ({ state: "paid" }) }))).toBe("paid");
  });

  it("takes no tip on a link that's off, over, ended, or forged, and never reaches Stripe", async () => {
    const t = await mintTrackingToken(SECRET), forged = await mintTrackingToken("a-different-secret-here"), tip = { action: "tip", amountCents: 400, attemptId: crypto.randomUUID(), confirmationToken: "ctoken_local123456" };
    const said = async (store: TrackingStore, token = t.token) => { const r = await handlePublicTracking(post({ ...tip, token }), store, { signingSecret: SECRET, now, tips: never }); return [r.status, ((await r.json()) as { code: string }).code]; };
    expect(await said(memoryStore(live(t.tokenHash), { flagEnabled: async () => false }))).toEqual([403, "disabled"]);
    expect(await said(memoryStore(live(t.tokenHash, { expires_at: "2026-01-01T00:00:00Z" })))).toEqual([410, "expired"]);
    expect(await said(memoryStore(live(t.tokenHash, { revoked_at: "2026-12-25T00:00:00Z" })))).toEqual([404, "invalid"]);
    expect(await said(memoryStore(null))).toEqual([404, "invalid"]);
    expect(await said(memoryStore(live(t.tokenHash)), forged.token)).toEqual([400, "invalid"]);
    expect(await said(memoryStore(live(t.tokenHash), { allow: async () => false }))).toEqual([429, "rate_limited"]);
    expect((await handlePublicTracking(post({ ...tip, token: t.token }), memoryStore(live(t.tokenHash)), { signingSecret: SECRET, now, tips: null })).status).toBe(503);
  });

  it("says it doesn't know, and not that it failed, when something breaks partway", async () => {
    const t = await mintTrackingToken(SECRET), r = await handlePublicTracking(post({ token: t.token, action: "tip", amountCents: 400, attemptId: crypto.randomUUID(), confirmationToken: "ctoken_local123456" }), memoryStore(live(t.tokenHash)), { signingSecret: SECRET, now, tips: never });
    expect([r.status, ((await r.json()) as { code: string }).code]).toEqual([503, "unknown"]);
  });

  it("refuses a tip hidden in a rating, which nothing would charge", async () => {
    const t = await mintTrackingToken(SECRET); let kept = 0;
    const store = memoryStore(live(t.tokenHash), { loadSource: async () => ({ kind: "laundry", stage: "delivered", customerName: "Jane Smith" }), saveFeedback: async () => { kept += 1; } });
    expect((await handlePublicTracking(post({ token: t.token, rating: 5, tipCents: 400 }), store, { signingSecret: SECRET, now, tips: never })).status).toBe(400);
    expect(kept).toBe(0);
    expect((await handlePublicTracking(post({ token: t.token, rating: 5 }), store, { signingSecret: SECRET, now, tips: never })).status).toBe(200);
    expect(kept).toBe(1);
  });
});
