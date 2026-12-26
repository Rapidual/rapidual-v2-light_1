import { describe, expect, it } from "vitest";
import { inBatches, priceCents, readCatalog, readCsv } from "./catalogCsv.ts";

describe("reading a CSV", () => {
  it("handles commas, quotes, line breaks, Windows endings, and blank lines", () => {
    expect(readCsv('\uFEFFname,note\r\n"Mug, large","She said ""hi""\nthen left"\r\n\r\nCard,\r\n')).toEqual([
      { line: 1, cells: ["name", "note"] }, { line: 2, cells: ["Mug, large", 'She said "hi"\nthen left'] }, { line: 5, cells: ["Card", ""] },
    ]);
    expect(readCsv("")).toEqual([]);
  });
  it("reads prices to the cent, and refuses anything unclear", () => {
    expect(["12", "12.5", "$12.50", " $1,299.05 ", "0.10"].map(priceCents)).toEqual([1200, 1250, 1250, 129905, 10]);
    expect(["", "free", "12,50", "1.234", "-5", "12-15", "€5"].map(priceCents)).toEqual([null, null, null, null, null, null, null]);
  });
});

describe("a simple file", () => {
  it("reads each product, in any column order", () => {
    const { rows, problems } = readCatalog("Price,SKU,Name,Quantity\n24.00,C1,Lavender Candle,5\n6,C2,Birthday Card,-2\n18,C3,Ceramic Mug,");
    expect(problems).toEqual([]);
    expect(rows.map((r) => [r.external_id, r.name, r.price_cents, r.stock, r.barcode])).toEqual([["C1", "Lavender Candle", 2400, 5, null], ["C2", "Birthday Card", 600, 0, null], ["C3", "Ceramic Mug", 1800, null, null]]);
  });
  it("says which line is wrong and why, and keeps the good ones", () => {
    const { rows, problems } = readCatalog("name,price,sku,image\nCandle,24,C1,\nCard,ask,C2,\n,5,C3,\nMug,18,C1,\nWrap,5,C5,http://x.test/a.jpg\nBow,,C6,");
    expect(rows).toHaveLength(1);
    expect(problems).toEqual([
      { line: 3, message: '"ask" isn\'t a price. Use a number, like 12.50.' }, { line: 4, message: "The name is missing." },
      { line: 5, message: "Mug has the same id as line 2." }, { line: 6, message: "Wrap's photo needs a link that starts with https://." }, { line: 7, message: "Bow has no price." },
    ]);
  });
  it("says what's missing from the whole file", () => {
    expect(readCatalog("").problems[0]?.message).toBe("This file is empty.");
    expect(readCatalog("sku,color\n1,red").problems[0]?.message).toBe("Add a column called name and one called price.");
    expect(readCatalog("name,price\n").problems[0]?.message).toBe("There are no products in this file.");
  });
});

describe("a Shopify export", () => {
  const file = [
    "Handle,Title,Body (HTML),Option1 Value,Variant SKU,Variant Inventory Qty,Variant Price,Image Src",
    'tee,Beach Tee,"<p>Soft &amp; light</p><script>alert(1)</script>",Small,T-S,3,28.00,https://cdn.test/tee.jpg',
    "tee,,,Large,T-L,0,28.00,",
    "tee,,,,,,,https://cdn.test/back.jpg",
    "card,Card,,Default Title,,,5.00,",
  ].join("\n");
  it("makes one product for each size, skips extra photos, and drops the page's code", () => {
    const { rows, problems } = readCatalog(file);
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { external_id: "T-S", name: "Beach Tee, Small", description: "Soft & light", price_cents: 2800, image_url: "https://cdn.test/tee.jpg", stock: 3, barcode: null },
      { external_id: "T-L", name: "Beach Tee, Large", description: "Soft & light", price_cents: 2800, image_url: "https://cdn.test/tee.jpg", stock: 0, barcode: null },
      { external_id: "card", name: "Card", description: null, price_cents: 500, image_url: null, stock: null, barcode: null },
    ]);
  });
});

it("reads a barcode column beside the sku, and refuses a bad or repeated code", () => {
  const { rows, problems } = readCatalog("sku,name,price,barcode,qty\nC1,Candle,12,01234567,3\nC2,Card,4,xx,1\nC3,Mug,8,01234567,2\nC4,Bow,5,GOOD-1,");
  expect(rows).toEqual([{ external_id: "C1", name: "Candle", description: null, price_cents: 1200, image_url: null, stock: 3, barcode: "01234567" }, { external_id: "C4", name: "Bow", description: null, price_cents: 500, image_url: null, stock: null, barcode: "GOOD-1" }]);
  expect(problems).toEqual([
    { line: 3, message: "Card's barcode isn't valid." },
    { line: 4, message: "Mug has the same barcode as line 2." },
  ]);
});

it("splits a big catalog into what the server takes", () => {
  expect(inBatches(Array.from({ length: 1001 }, (_, i) => i)).map((b) => b.length)).toEqual([500, 500, 1]);
  expect(inBatches([])).toEqual([]);
});
