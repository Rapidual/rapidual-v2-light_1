import { describe, expect, it } from "vitest";
import { applyDiff, diffCatalog, mappedFromSku, summarizeDiff } from "./diff.ts";
import type { CanonicalSku } from "./schema.ts";

const sku = (over: Partial<CanonicalSku> & Pick<CanonicalSku, "externalId" | "title">): CanonicalSku => ({
  description: null,
  priceCents: 1200,
  stockQuantity: 4,
  weightGrams: 300,
  lengthMm: null,
  widthMm: null,
  heightMm: null,
  bagFit: "envelope",
  availability: "available",
  storeName: "Open House Gifts",
  imageUrl: null,
  barcode: null,
  inventoryItemId: null,
  ...over,
});

describe("idempotent catalog diff", () => {
  it("creates, updates, marks out of stock, and archives missing ids on a full sync", () => {
    const existing = [
      mappedFromSku(sku({ externalId: "A", title: "Candle" }), "p-a"),
      mappedFromSku(sku({ externalId: "B", title: "Card", priceCents: 600 }), "p-b"),
      mappedFromSku(sku({ externalId: "C", title: "Mug" }), "p-c"),
    ];
    const incoming = [
      sku({ externalId: "A", title: "Candle" }),
      sku({ externalId: "B", title: "Card", priceCents: 700 }),
      sku({ externalId: "D", title: "Bow" }),
      sku({ externalId: "C", title: "Mug", stockQuantity: 0, availability: "out_of_stock" }),
    ];
    const first = diffCatalog({ provider: "csv", existing, incoming, mode: "full" });
    expect(first.creates.map((e) => e.externalId)).toEqual(["D"]);
    expect(first.updates.map((e) => e.externalId)).toEqual(["B"]);
    expect(first.outOfStock.map((e) => e.externalId)).toEqual(["C"]);
    expect(first.unchanged.map((e) => e.externalId)).toEqual(["A"]);
    expect(first.archives).toEqual([]);

    const after = applyDiff(existing, first);
    const second = diffCatalog({ provider: "csv", existing: after, incoming, mode: "full" });
    expect(second.creates).toEqual([]);
    expect(second.updates).toEqual([]);
    expect(second.outOfStock).toEqual([]);
    expect(second.archives).toEqual([]);
    expect(second.unchanged).toHaveLength(4);
    expect(summarizeDiff(second).writes).toBe(0);
  });

  it("archives a mapped id the full feed omitted, and leaves it alone on a webhook", () => {
    const existing = [mappedFromSku(sku({ externalId: "A", title: "Candle" }), "p-a")];
    const full = diffCatalog({ provider: "shopify", existing, incoming: [], mode: "full" });
    expect(full.archives.map((e) => e.externalId)).toEqual(["A"]);
    const incremental = diffCatalog({ provider: "shopify", existing, incoming: [], mode: "incremental" });
    expect(incremental.archives).toEqual([]);
    const archived = applyDiff(existing, full);
    const again = diffCatalog({ provider: "shopify", existing: archived, incoming: [], mode: "full" });
    expect(again.archives).toEqual([]);
    expect(again.unchanged).toHaveLength(1);
  });
});
