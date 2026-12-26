import { describe, expect, it } from "vitest";
import { handleShopifyWebhook, handleSquareWebhook, memoryStore, runCatalogSync, runCsvAction, type SyncConnection } from "./handlers.ts";
import { signShopifyBody, signSquareBody } from "./hmac.ts";
import { mappedFromSku } from "./diff.ts";
import type { CanonicalSku } from "./schema.ts";

const shopify: SyncConnection = {
  id: "conn-shopify",
  storeId: "store-1",
  storeName: "Open House Gifts",
  provider: "shopify",
  storeIdentifier: "open-house.myshopify.com",
  credentialRef: "shopify_token",
  webhookSecretRef: "shopify_webhook",
  cursor: null,
  status: "active",
};

const square: SyncConnection = {
  ...shopify,
  id: "conn-square",
  provider: "square",
  storeIdentifier: "MERCHANT1",
  credentialRef: "square_token",
  webhookSecretRef: "square_webhook",
};

const csv: SyncConnection = { ...shopify, id: "conn-csv", provider: "csv", storeIdentifier: "csv", credentialRef: null, webhookSecretRef: null };

const candle: CanonicalSku = {
  externalId: "101",
  title: "Lavender Candle",
  description: null,
  priceCents: 1800,
  stockQuantity: 3,
  weightGrams: 320,
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  bagFit: "envelope",
  availability: "available",
  storeName: "Open House Gifts",
  imageUrl: null,
  barcode: null,
  inventoryItemId: "501",
};

describe("sync handlers", () => {
  it("stays off while the flag is false", async () => {
    const store = memoryStore({ enabled: false, connections: [shopify] });
    expect((await runCatalogSync(store, { connectionId: shopify.id, trigger: "manual" })).status).toBe(409);
  });

  it("syncs Shopify once and is a no-op the second time", async () => {
    const store = memoryStore({
      connections: [shopify],
      secrets: { shopify_token: "tok" },
    });
    store.fetchShopify = async () => ({
      products: [{ id: 10, title: "Lavender Candle", variants: [{ id: 101, title: "Default Title", price: "18.00", inventory_quantity: 3, grams: 320 }] }],
      inventoryLevels: [],
    });
    const first = await runCatalogSync(store, { connectionId: shopify.id, trigger: "manual" });
    expect(first.status).toBe(200);
    expect((first.body.summary as { created: number }).created).toBe(1);
    const second = await runCatalogSync(store, { connectionId: shopify.id, trigger: "scheduled" });
    expect((second.body.summary as { unchanged: number; writes: number }).unchanged).toBe(1);
    expect((second.body.summary as { writes: number }).writes).toBe(0);
  });

  it("previews CSV without writing, then commits", async () => {
    const store = memoryStore({ connections: [csv] });
    const file = "name,price,sku,quantity\nLavender Candle,18.00,C1,4\n";
    const preview = await runCsvAction(store, { connectionId: csv.id, csv: file, commit: false });
    expect(preview.body.dryRun).toBe(true);
    expect(store.mapped["store-1:csv"] ?? []).toEqual([]);
    const commit = await runCsvAction(store, { connectionId: csv.id, csv: file, commit: true });
    expect(commit.status).toBe(200);
    expect(store.mapped["store-1:csv"]).toHaveLength(1);
  });

  it("rejects a forged Shopify webhook and applies a signed inventory or product update", async () => {
    const store = memoryStore({
      connections: [shopify],
      secrets: { shopify_webhook: "whsec" },
      mapped: { "store-1:shopify": [mappedFromSku(candle, "p1")] },
    });
    const body = JSON.stringify({ id: 10, title: "Lavender Candle", variants: [{ id: 101, title: "Default Title", price: "19.00", inventory_quantity: 3, grams: 320 }] });
    const forged = await handleShopifyWebhook(store, { rawBody: body, hmacHeader: "aaaa", topic: "products/update", shopDomain: shopify.storeIdentifier });
    expect(forged.status).toBe(401);
    const signed = await handleShopifyWebhook(store, {
      rawBody: body,
      hmacHeader: await signShopifyBody(body, "whsec"),
      topic: "products/update",
      shopDomain: shopify.storeIdentifier,
    });
    expect(signed.status).toBe(200);
    expect(store.mapped["store-1:shopify"]?.[0]?.priceCents).toBe(1900);
  });

  it("rejects a forged Square webhook and patches signed inventory", async () => {
    const url = "https://example.supabase.co/functions/v1/retailer-webhook-square";
    const store = memoryStore({
      connections: [square],
      secrets: { square_webhook: "sig" },
      mapped: { "store-1:square": [mappedFromSku({ ...candle, storeName: "Open House Gifts" }, "p1")] },
    });
    const body = JSON.stringify({
      merchant_id: "MERCHANT1",
      type: "inventory.count.updated",
      data: { object: { inventory_counts: [{ catalog_object_id: "101", quantity: "0", state: "IN_STOCK" }] } },
    });
    expect((await handleSquareWebhook(store, { rawBody: body, signatureHeader: "nope", notificationUrl: url })).status).toBe(401);
    const ok = await handleSquareWebhook(store, {
      rawBody: body,
      signatureHeader: await signSquareBody(body, "sig", url),
      notificationUrl: url,
    });
    expect(ok.status).toBe(200);
    expect(store.mapped["store-1:square"]?.[0]?.stockQuantity).toBe(0);
  });
});
