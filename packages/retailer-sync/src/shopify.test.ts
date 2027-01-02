import { describe, expect, it } from "vitest";
import { fetchShopifyCatalog } from "./clients.ts";
import { normalizeShopifyCatalog, normalizeShopifyWebhook, shopifyInventoryPatch } from "./shopify.ts";

const storeName = "Open House Gifts";

describe("Shopify catalog adapter", () => {
  it("refuses laundry care, and not a sweater that says how to wash it", () => {
    const product = (id: number, title: string, product_type: string, body_html = "") => ({ id, title, product_type, body_html, variants: [{ id: id * 10, title: "Default Title", price: "12.00" }] });
    const { skus, problems } = normalizeShopifyCatalog({ storeName, products: [product(1, "Wool sweater", "Apparel", "Wash with mild laundry detergent."), product(2, "Lavender laundry pods", "Home"), product(3, "Borax", "Laundry Care")] });
    expect(skus.map((s) => s.title)).toEqual(["Wool sweater"]);
    expect(problems.map((p) => p.externalId)).toEqual(["20", "30"]);
  });

  it("maps products, variants, inventory levels, and archived status", () => {
    const { skus, problems } = normalizeShopifyCatalog({
      storeName,
      products: [{
        id: 10,
        title: "Lavender Candle",
        body_html: "<p>Soy wax</p>",
        status: "active",
        image: { src: "https://cdn.shopify.com/candle.jpg" },
        variants: [
          { id: 101, title: "Small", sku: "C-S", price: "18.00", inventory_quantity: 4, inventory_item_id: 501, grams: 320, barcode: "12345678" },
          { id: 102, title: "Large", sku: "C-L", price: "28.50", inventory_quantity: 0, inventory_item_id: 502, grams: 640 },
        ],
      }, {
        id: 11,
        title: "Retired Mug",
        status: "archived",
        variants: [{ id: 201, title: "Default Title", price: "12.00", inventory_quantity: 2, inventory_item_id: 601, grams: 400 }],
      }],
      inventoryLevels: [
        { inventory_item_id: 501, available: 3 },
        { inventory_item_id: 502, available: 0 },
      ],
    });
    expect(problems).toEqual([]);
    expect(skus.map((s) => [s.externalId, s.title, s.priceCents, s.stockQuantity, s.availability, s.bagFit, s.storeName])).toEqual([
      ["101", "Lavender Candle, Small", 1800, 3, "available", "envelope", storeName],
      ["102", "Lavender Candle, Large", 2850, 0, "out_of_stock", "small", storeName],
      ["201", "Retired Mug", 1200, 2, "archived", "envelope", storeName],
    ]);
    expect(skus[0]?.description).toBe("Soy wax");
    expect(skus[0]?.imageUrl).toBe("https://cdn.shopify.com/candle.jpg");
  });

  it("refuses a logo in the store name and skips a variant with no price", () => {
    expect(normalizeShopifyCatalog({ storeName: "https://cdn.example/logo.png", products: [] }).problems[0]?.message).toMatch(/plain text/);
    const { skus, problems } = normalizeShopifyCatalog({
      storeName,
      products: [{ id: 1, title: "Card", variants: [{ id: 9, title: "Default Title", price: "" }] }],
    });
    expect(skus).toEqual([]);
    expect(problems[0]?.message).toMatch(/no price/);
  });

  it("reads an inventory webhook and a product delete", () => {
    expect(shopifyInventoryPatch({ inventory_item_id: 501, available: 7 })).toEqual({ inventoryItemId: "501", available: 7 });
    const deleted = normalizeShopifyWebhook(storeName, "products/delete", { id: 10 });
    expect(deleted.skus[0]?.availability).toBe("archived");
  });

  it("pages the Admin API through an injected fetch", async () => {
    const calls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls.push(url);
      if (url.includes("/products.json") && !url.includes("since_id")) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ products: Array.from({ length: 250 }, (_, i) => ({ id: i + 1, title: "P", variants: [{ id: i + 1, price: "1.00", inventory_item_id: i + 1 }] })) }) };
      }
      if (url.includes("since_id=250")) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ products: [{ id: 251, title: "Last", variants: [{ id: 251, price: "2.00", inventory_item_id: 251 }] }] }) };
      }
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ inventory_levels: [{ inventory_item_id: 1, available: 5 }] }) };
    };
    const catalog = await fetchShopifyCatalog({ shopDomain: "open-house.myshopify.com", accessToken: "token", fetchImpl });
    expect(catalog.products).toHaveLength(251);
    expect(calls.some((url) => url.includes("since_id=250"))).toBe(true);
    expect(catalog.inventoryLevels[0]?.available).toBe(5);
  });
});
