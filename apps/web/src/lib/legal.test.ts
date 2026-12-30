import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { BUNDLE_ID, COMPANY_ADDRESS, PILOT_ZIPS, SUPPORT_PHONE } from "./company";

const webRoot = join(__dirname, "../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === ".next") return [];
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const shipped = files(webRoot).filter((path) => !/\.test\.(ts|tsx)$/.test(path) && !path.endsWith("README.md"));

function textOf(path: string): string {
  return readFileSync(path, "utf8");
}

describe("public web legal and policy invariants", () => {
  it("never says 24/7 or around-the-clock service", () => {
    const hits = shipped.filter((path) => /24\s?\/\s?7|24 hours a day|around the clock|any time of day/i.test(textOf(path)));
    expect(hits.map((path) => relative(webRoot, path))).toEqual([]);
  });

  it("does not publish fake miles or CO2 figures", () => {
    const pages = ["src/app/page.tsx", "src/app/privacy/page.tsx", "src/app/terms/page.tsx", "src/app/support/page.tsx"].map((path) =>
      textOf(join(webRoot, path)),
    );
    for (const text of pages) {
      expect(text).not.toMatch(/\d+(\.\d+)?\s*(kg|kilograms?)\s*(of\s*)?CO/i);
      expect(text).not.toMatch(/\d+(\.\d+)?\s*miles saved/i);
    }
    expect(textOf(join(webRoot, "src/components/MilesPanel.tsx"))).toContain("Coming soon");
  });

  it("publishes the verified company, support, guarantee, and search-word facts", () => {
    const privacy = textOf(join(webRoot, "src/app/privacy/page.tsx"));
    const terms = textOf(join(webRoot, "src/app/terms/page.tsx"));
    const support = textOf(join(webRoot, "src/app/support/page.tsx"));
    for (const text of [privacy, terms, support]) {
      expect(text).toContain("COMPANY_ADDRESS");
      expect(text).toContain("SUPPORT_PHONE");
      expect(text).toContain("SUPPORT_EMAIL");
    }
    expect(privacy).toContain("SEARCH_WORD_RETENTION_DAYS");
    expect(privacy).toContain("anonymous search words");
    expect(terms).toContain("CARE_WINDOW_HOURS");
    expect(terms).toContain("DAMAGE_CAP_USD");
    expect(terms).toContain("PROHIBITED_ITEMS");
    expect(support).toContain("CLOSED_HOLIDAYS");
    expect(COMPANY_ADDRESS).toBe("715 S Vale Ave, Anaheim CA 92806");
    expect(SUPPORT_PHONE).toBe("(714) 321-1421");
    expect(PILOT_ZIPS).toHaveLength(21);
  });

  it("ships an Apple App Site Association file for store and track links", () => {
    const raw = textOf(join(webRoot, "public/.well-known/apple-app-site-association"));
    const json = JSON.parse(raw) as {
      applinks: { details: { appIDs: string[]; components: { "/": string }[] }[] };
    };
    const detail = json.applinks.details[0];
    expect(detail?.appIDs).toEqual([`TEAMID.${BUNDLE_ID}`]);
    expect(detail?.components.map((item) => item["/"])).toEqual(["/store/*", "/track/*"]);
    expect(raw).toContain("TEAMID");
  });
});
