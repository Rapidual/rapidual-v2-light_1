import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isLaundryCare as uploadRule } from "../../../scripts/same-day-upload-assets.mjs";
import { readCatalog } from "./catalogCsv.ts";
import { isLaundryCare, NO_LAUNDRY_CARE } from "./laundryCare.ts";

const REFUSED: [string, string, string][] = [
  ["Tide PODS Laundry Detergent Pacs, Spring Meadow", "81 ct", "Laundry Care"],
  ["Tide Original Liquid Laundry Detergent", "", "Household"],
  ["Tide Free & Gentle", "84 oz", "Popular"],
  ["Gain Flings", "76 ct", ""],
  ["Gain Dryer Sheets, Original", "240 ct", "Dryer Sheets"],
  ["Bounce Outdoor Fresh", "160 ct", "Dryer Sheets"],
  ["Downy Ultra Fabric Softener", "", "Household"],
  ["Downy Unstopables", "Fresh", "Popular"],
  ["Lenor Scent Booster Beads", "", "Popular"],
  ["OxiClean Versatile", "3 lb", "Cleaning"],
  ["Shout Triple-Acting Stain Remover", "22 oz", "Cleaning"],
  ["Tide To Go Pen", "", "Travel"],
  ["Arm & Hammer Clean Burst Detergent", "", "Household > Laundry & Dish"],
  ["Borax", "65 oz", "Household > Laundry Care"],
  ["Free & Clear Detergent Sheets", "", "Popular"],
  ["Wool dryer balls", "6 ct", "Home"],
  ["Clorox Laundry Sanitizer", "", "Cleaning"],
  ["Affresh Washing Machine Cleaner", "", "Laundry"],
];
const FINE: [string, string, string][] = [
  ["Dawn Ultra Dish Soap", "", "Cleaning"],
  ["Cascade Platinum Dishwasher Pacs", "", "Dishwasher Detergent"],
  ["Finish Quantum", "", "Dishwasher Detergent"],
  ["Gain Ultra Original Scent Dishwashing Liquid", "", "Kitchen"],
  ["Dishwasher detergent pods", "", "Kitchen"],
  ["Dove Body Wash", "", "Beauty"],
  ["Listerine Mouthwash", "", "Personal Care"],
  ["Band-Aid Flexible Fabric", "100 ct", "First Aid"],
  ["Crest 3D White Stain Eraser", "", "Oral Care"],
  ["Clorox Disinfecting Wipes, bleach free", "75 ct", "Cleaning"],
  ["Mrs. Meyer's Lavender Cleaner", "", "Cleaning"],
  ["Washcloths", "6 pack", "Bath"],
  ["Collapsible laundry basket", "", "Household > Laundry Care"],
  ["Mesh laundry bag", "", "Laundry"],
  ["Ironing board", "", "Laundry"],
  ["Carpet stain remover", "", "Cleaning"],
  ["Snuggle blanket", "", "Bedding"],
  ["Downy soft pillow", "", "Bedding"],
  ["Weight gain powder", "", "Nutrition"],
  ["Tide chart wall clock", "", "Decor"],
  ["Kitchen sponges", "6 ct", "Cleaning"],
  ["Hand soap", "", "Bath"],
  ["Bissell Little Green", "", "Floor Care"],
  ["Glad ForceFlex Tall Kitchen Trash Bags, Gain Original", "", "Household"],
];

describe("no laundry care in the Shop", () => {
  it.each(REFUSED)("refuses %s (%s, %s)", (...item) => { expect([isLaundryCare(...item), uploadRule(...item)]).toEqual([true, true]); });
  it.each(FINE)("takes %s (%s, %s)", (...item) => { expect([isLaundryCare(...item), uploadRule(...item)]).toEqual([false, false]); });

  it("has the same list in the database's tests", () => {
    const sql = readFileSync(new URL("../../../supabase/tests/0142_no_laundry_care.sql", import.meta.url), "utf8")
      + readFileSync(new URL("../../../supabase/tests/0149_trash_bags.sql", import.meta.url), "utf8");
    for (const [name] of [...REFUSED, ...FINE]) expect(sql).toContain(`('${name.replaceAll("'", "''")}'`);
  });

  it("stops a store's own file, by line", () => {
    const { rows, problems } = readCatalog("sku,name,price\nA,Soy candle,24\nB,Lavender laundry detergent,18\n");
    expect(rows.map((row) => row.name)).toEqual(["Soy candle"]);
    expect(problems).toEqual([{ line: 3, message: `Lavender laundry detergent: ${NO_LAUNDRY_CARE}` }]);
  });
});
