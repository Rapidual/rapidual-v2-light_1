import fs from "node:fs";
import { SHOP } from "./shots.mjs";
import { describe, expect, it } from "vitest";
import { PAGE, listing, page } from "./metadata.mjs";
import { ORDER, SHOTS, SIZES, logoPath, parseArgs, pngFacts, problems, shelfOf } from "./shots.mjs";

/** The first 26 bytes of a PNG, which is all Apple's rules about size and see-through need. */
const png = (width, height, color = 2) => { const b = Buffer.alloc(26); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20); b[24] = 8; b[25] = color; return b; };

describe("the App Store pictures", () => {
  it("are the eight screens, at the sizes Apple takes", () => {
    expect(SHOTS.map((s) => s.id)).toEqual(["welcome", "home", "stores", "store", "book", "follow", "impact", "drive"]);
    expect(SIZES.map((s) => [s.id, s.width, s.height])).toEqual([["6.9", 1320, 2868], ["6.5", 1284, 2778], ["6.3", 1206, 2622]]);
    expect(SIZES.every((s) => s.width % 3 === 0 && s.height % 3 === 0)).toBe(true);
  });
  it("say what the app says, and nothing it can't back", () => {
    expect(SHOTS[0].title.replace("<br>", " ")).toBe("Laundry and Errands, One Trip.");
    const all = SHOTS.map((s) => `${s.title} ${s.says}`).join(" ");
    expect(all).toContain("$5 to $7 a bag");
    expect(all).toContain("$5.99 delivery. $3.99 with your laundry.");
    expect(all).not.toMatch(/24\s?\/\s?7|best|fastest|#1|guarantee/i);
    expect(SHOTS.filter((s) => s.needs).map((s) => s.needs)).toEqual(["impact_card", "same_day", "same_day", "impact_card"]);
    // No rates are saved, so a picture of what a stop pays would be an offer nobody made.
    expect(all).not.toMatch(/stop pays|earn|driver pay/i);
  });
  it("are checked the way Apple would", () => {
    expect(problems(png(1320, 2868), SIZES[0])).toEqual([]);
    expect(problems(png(1290, 2796), SIZES[0])[0]).toMatch(/1290 by 2796/);
    expect(problems(png(1320, 2868, 6), SIZES[0])).toEqual(["it has a see-through layer"]);
    expect(() => pngFacts(Buffer.from("not a picture, not at all a one"))).toThrow(/isn't a PNG/);
  });
  it("use real items and prices from our own catalog", () => {
    const shelf = shelfOf("target");
    expect(shelf).toHaveLength(6);
    expect(shelf.every((i) => i.price_cents >= 50 && i.product_url.startsWith("https://www.target.com/"))).toBe(true);
  });
  it("show Walmart and Costco first, and fit in Apple's ten", () => {
    expect(ORDER.slice(0, 2)).toEqual(["walmart", "costco"]);
    expect(SHOTS.length).toBeLessThanOrEqual(10);
  });
  it("reads a launch-pack logo, and the older short name if that's all there is", () => {
    const dir = fs.mkdtempSync("/tmp/shot-logos-");
    fs.writeFileSync(`${dir}/walmart-1.png`, "pack");
    fs.writeFileSync(`${dir}/target.png`, "old");
    expect(logoPath(dir, "walmart")).toBe(`${dir}/walmart-1.png`);
    expect(logoPath(dir, "target")).toBe(`${dir}/target.png`);
    expect(logoPath(dir, "costco")).toBeNull();
  });
  it("take the options they say", () => {
    expect(parseArgs(["--only", "welcome,drive"]).only).toEqual(["welcome", "drive"]);
    expect(parseArgs(["--no-shop"]).only).toEqual(["welcome", "home", "book", "follow", "impact", "drive"]);
    expect(SHOP.every((id) => SHOTS.some((s) => s.id === id))).toBe(true);
    expect(parseArgs([]).photos).toBe(false);
    expect(() => parseArgs(["--only", "cart"])).toThrow(/There's no "cart"/);
    expect(() => parseArgs(["--upload"])).toThrow(/isn't one of/);
  });
});

describe("the metadata page", () => {
  it("is what the listing and the guide say today", () => { expect(fs.readFileSync(PAGE, "utf8"), "Run node scripts/app-store/metadata.mjs").toBe(page()); });
  it("never holds a sign-in, whatever is in the shell", () => {
    process.env.APP_REVIEW_EMAIL = "someone@example.test"; process.env.APP_REVIEW_PASSWORD = "not-a-real-one";
    expect(listing().review.demoPassword).toBe("");
    expect(page()).not.toMatch(/someone@example|not-a-real-one/);
    expect(process.env.APP_REVIEW_EMAIL).toBe("someone@example.test");
    delete process.env.APP_REVIEW_EMAIL; delete process.env.APP_REVIEW_PASSWORD;
  });
});
