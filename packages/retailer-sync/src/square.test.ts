import { describe, expect, it } from "vitest";
import { fetchSquareCatalog } from "./clients.ts";
import { normalizeSquareCatalog, squareInventoryPatch } from "./square.ts";

const storeName = "The Red Balloon";

describe("Square catalog adapter", () => {
  it("refuses laundry care", () => {
    const item = (id: string, name: string) => ({ type: "ITEM" as const, id, item_data: { name, variations: [{ type: "ITEM_VARIATION" as const, id: `${id}-1`, item_variation_data: { item_id: id, name: "Regular", price_money: { amount: 900, currency: "USD" } } }] } });
    const { skus, problems } = normalizeSquareCatalog({ storeName, objects: [item("A", "Dish soap"), item("B", "Dryer sheets")] });
    expect(skus.map((s) => s.title)).toEqual(["Dish soap"]);
    expect(problems[0]?.message).toMatch(/We do the laundry/);
  });

  it("maps items, variations, money in cents, dimensions, and inventory", () => {
    const { skus, problems } = normalizeSquareCatalog({
      storeName,
      objects: [
        {
          type: "ITEM",
          id: "ITEM1",
          item_data: {
            name: "Kids Tee",
            description: "<b>Cotton</b>",
            variations: [],
          },
        },
        {
          type: "ITEM_VARIATION",
          id: "VAR1",
          item_variation_data: {
            item_id: "ITEM1",
            name: "4T",
            sku: "TEE-4T",
            price_money: { amount: 2200, currency: "USD" },
            weight: { amount: 0.4, unit: "IMPERIAL_POUND" },
            dimensions: { length: 10, width: 8, height: 1, unit: "IMPERIAL_INCH" },
          },
        },
        {
          type: "ITEM",
          id: "ITEM2",
          is_deleted: true,
          item_data: { name: "Old Hat", variations: [{ type: "ITEM_VARIATION", id: "VAR2", item_variation_data: { item_id: "ITEM2", name: "Regular", price_money: { amount: 1500 } } }] },
        },
      ],
      inventoryCounts: [{ catalog_object_id: "VAR1", quantity: "6", state: "IN_STOCK" }],
    });
    expect(problems).toEqual([]);
    expect(skus).toHaveLength(2);
    expect(skus[0]).toMatchObject({
      externalId: "VAR1",
      title: "Kids Tee, 4T",
      description: "Cotton",
      priceCents: 2200,
      stockQuantity: 6,
      availability: "available",
      storeName,
    });
    expect(skus[0]?.weightGrams).toBe(181);
    expect(skus[0]?.lengthMm).toBe(254);
    expect(skus[1]?.availability).toBe("archived");
  });

  it("reads inventory webhook counts", () => {
    expect(squareInventoryPatch({
      type: "inventory.count.updated",
      data: { object: { inventory_counts: [{ catalog_object_id: "VAR1", quantity: "0", state: "IN_STOCK" }] } },
    })).toEqual([{ catalogObjectId: "VAR1", quantity: 0 }]);
  });

  it("pages Catalog and Inventory through an injected fetch", async () => {
    const fetchImpl = async (url: string, init?: { body?: string }) => {
      const body = init?.body ? JSON.parse(init.body) as { cursor?: string } : {};
      if (url.endsWith("/v2/catalog/search") && !body.cursor) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ objects: [{ type: "ITEM_VARIATION", id: "VAR1" }], cursor: "next" }) };
      }
      if (url.endsWith("/v2/catalog/search")) {
        return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ objects: [{ type: "ITEM", id: "ITEM1", item_data: { name: "Tee" } }] }) };
      }
      return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ counts: [{ catalog_object_id: "VAR1", quantity: "2", state: "IN_STOCK" }] }) };
    };
    const catalog = await fetchSquareCatalog({ accessToken: "token", environment: "sandbox", fetchImpl });
    expect(catalog.objects).toHaveLength(2);
    expect(catalog.inventoryCounts[0]?.quantity).toBe("2");
  });
});
