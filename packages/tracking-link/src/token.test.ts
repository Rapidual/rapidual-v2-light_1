import { describe, expect, it } from "vitest";
import {
  expiryAfterDelivery,
  hashTrackingToken,
  isTrackingTokenShape,
  mintTrackingToken,
  readSigningSecret,
  trackingTokenStatus,
  verifyTrackingTokenMac,
} from "./token.ts";

const SECRET = "test-tracking-link-secret";

describe("tracking tokens", () => {
  it("mints an HMAC-tagged opaque token and stores only the hash", async () => {
    const minted = await mintTrackingToken(SECRET);
    expect(isTrackingTokenShape(minted.token)).toBe(true);
    expect(minted.token.startsWith("rdl1.")).toBe(true);
    expect(minted.tokenHash).toHaveLength(64);
    expect(minted.tokenHash).toBe(await hashTrackingToken(minted.token));
    expect(minted.tokenHash).not.toContain(minted.token);
    await expect(verifyTrackingTokenMac(minted.token, SECRET)).resolves.toBe(true);
  });

  it("rejects a forged or truncated token", async () => {
    const minted = await mintTrackingToken(SECRET);
    await expect(verifyTrackingTokenMac(minted.token, "other-tracking-link-secret")).resolves.toBe(false);
    await expect(verifyTrackingTokenMac(`${minted.token}x`, SECRET)).resolves.toBe(false);
    await expect(verifyTrackingTokenMac("not-a-token", SECRET)).resolves.toBe(false);
    expect(isTrackingTokenShape("11111111-1111-4111-8111-111111111111")).toBe(false);
  });

  it("treats revoked and expired rows as closed", async () => {
    const minted = await mintTrackingToken(SECRET);
    const now = new Date("2026-12-26T12:00:00Z");
    expect(
      trackingTokenStatus(
        { tokenHash: minted.tokenHash, orderId: "order", expiresAt: "2027-01-02T12:00:00Z", revokedAt: null },
        now,
      ),
    ).toBe("ok");
    expect(
      trackingTokenStatus(
        { tokenHash: minted.tokenHash, orderId: "order", expiresAt: "2026-12-25T12:00:00Z", revokedAt: null },
        now,
      ),
    ).toBe("expired");
    expect(
      trackingTokenStatus(
        {
          tokenHash: minted.tokenHash,
          orderId: "order",
          expiresAt: "2027-01-02T12:00:00Z",
          revokedAt: "2026-12-26T11:00:00Z",
        },
        now,
      ),
    ).toBe("revoked");
    expect(trackingTokenStatus(null, now)).toBe("invalid");
  });

  it("defaults TTL to 7 days after delivery", () => {
    const delivered = new Date("2026-12-20T18:00:00Z");
    expect(expiryAfterDelivery(delivered).toISOString()).toBe("2026-12-27T18:00:00.000Z");
    const now = new Date("2026-12-26T00:00:00Z");
    expect(expiryAfterDelivery(null, now).toISOString()).toBe("2027-01-09T00:00:00.000Z");
  });

  it("reads the signing secret from env and refuses placeholders", () => {
    expect(readSigningSecret({ TRACKING_LINK_SECRET: SECRET })).toBe(SECRET);
    expect(readSigningSecret({ TRACKING_LINK_SECRET: "short" })).toBeNull();
    expect(readSigningSecret({ TRACKING_LINK_SECRET: "YOUR_SECRET_HERE_XXXX" })).toBeNull();
    expect(readSigningSecret({})).toBeNull();
  });
});
