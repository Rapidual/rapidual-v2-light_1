import { describe, expect, it } from "vitest";
import { signShopifyBody, signSquareBody, verifyShopifyHmac, verifySquareSignature } from "./hmac.ts";

const BODY = '{"id":11,"title":"Lavender Candle"}';
const SHOPIFY_SECRET = "shpss_test_webhook_secret";
const SQUARE_KEY = "square_signature_key_test";
const SQUARE_URL = "https://example.supabase.co/functions/v1/retailer-webhook-square";

describe("Shopify HMAC-SHA256", () => {
  it("accepts a signature of the raw body and rejects a forgery", async () => {
    const header = await signShopifyBody(BODY, SHOPIFY_SECRET);
    expect(await verifyShopifyHmac(BODY, header, SHOPIFY_SECRET)).toBe(true);
    expect(await verifyShopifyHmac(BODY + " ", header, SHOPIFY_SECRET)).toBe(false);
    expect(await verifyShopifyHmac(BODY, header, "other-secret")).toBe(false);
    expect(await verifyShopifyHmac(BODY, "not-base64", SHOPIFY_SECRET)).toBe(false);
    expect(await verifyShopifyHmac(BODY, null, SHOPIFY_SECRET)).toBe(false);
    expect(await verifyShopifyHmac(BODY, header, null)).toBe(false);
  });
});

describe("Square webhook signature", () => {
  it("signs notification URL plus body and rejects a wrong URL or key", async () => {
    const header = await signSquareBody(BODY, SQUARE_KEY, SQUARE_URL);
    expect(await verifySquareSignature(BODY, header, SQUARE_KEY, SQUARE_URL)).toBe(true);
    expect(await verifySquareSignature(BODY, header, SQUARE_KEY, SQUARE_URL + "/")).toBe(false);
    expect(await verifySquareSignature(BODY, header, "wrong-key", SQUARE_URL)).toBe(false);
    expect(await verifySquareSignature(BODY, header, SQUARE_KEY, null)).toBe(false);
    expect(await verifySquareSignature(BODY + "x", header, SQUARE_KEY, SQUARE_URL)).toBe(false);
  });
});
