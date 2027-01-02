import { describe, expect, it } from "vitest";
import { csvDryRun, detectDelimiter, parseCatalogFile } from "./csv.ts";

const storeName = "Olivia's";

describe("CSV/TSV catalog parser", () => {
  it("auto-maps columns, reads prices to the cent, and previews creates", () => {
    const result = parseCatalogFile("Price,SKU,Name,Quantity,Weight,Length,Width,Height,Dimension Unit\n24.00,C1,Lavender Candle,5,320,12,8,8,cm\n6,C2,Birthday Card,-2,40,,,,", { storeName });
    expect(result.problems).toEqual([]);
    expect(result.mapping.title).toBe("Name");
    expect(result.rows.map((r) => [r.externalId, r.title, r.priceCents, r.stockQuantity, r.bagFit])).toEqual([
      ["C1", "Lavender Candle", 2400, 5, "envelope"],
      ["C2", "Birthday Card", 600, 0, "envelope"],
    ]);
    expect(result.preview.every((row) => row.action === "create")).toBe(true);
  });

  it("refuses laundry care by name or by shelf, and keeps dish soap", () => {
    const result = parseCatalogFile("sku,name,price,category\nA,Dish soap,5,Cleaning\nB,Fabric softener,8,Cleaning\nC,Borax,7,Laundry Care", { storeName });
    expect(result.rows.map((r) => r.externalId)).toEqual(["A"]);
    expect(result.problems.map((p) => [p.line, p.message])).toEqual([[3, "Fabric softener: We do the laundry, so the Shop doesn't sell laundry care."], [4, "Borax: We do the laundry, so the Shop doesn't sell laundry care."]]);
  });

  it("reads a TSV and reports the line that is wrong", () => {
    expect(detectDelimiter("name\tprice\tsku")).toBe("\t");
    const result = parseCatalogFile("name\tprice\tsku\nCandle\t24\tC1\nCard\task\tC2\n\t5\tC3", { storeName });
    expect(result.delimiter).toBe("\t");
    expect(result.rows).toHaveLength(1);
    expect(result.problems.map((p) => p.message)).toEqual([
      '"ask" isn\'t a price. Use a number, like 12.50.',
      "The name is missing.",
    ]);
  });

  it("dry-run never invents a write and marks existing ids as updates", () => {
    const preview = csvDryRun("name,price,sku\nMug,18,C1", { storeName, existingIds: new Set(["C1"]) });
    expect(preview.preview[0]?.action).toBe("update");
    expect(preview.rows[0]?.storeName).toBe(storeName);
  });

  it("says what is missing from the whole file", () => {
    expect(parseCatalogFile("", { storeName }).problems[0]?.message).toBe("This file is empty.");
    expect(parseCatalogFile("sku,color\n1,red", { storeName }).problems[0]?.message).toBe("Add a column called title and one called price.");
  });
});
