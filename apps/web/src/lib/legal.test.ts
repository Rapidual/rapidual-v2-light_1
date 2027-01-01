import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { APPLE_TEAM_ID, BUNDLE_ID, FREE_CANCEL_MINUTES, MAILING_ADDRESS, PILOT_ZIPS, SAME_DAY, SUPPORT_PHONE, formatUsdFromCents } from "./company";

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
      expect(text).toContain("<MailingAddress />");
      expect(text).toContain("SUPPORT_PHONE");
      expect(text).toContain("SUPPORT_EMAIL");
    }
    expect(privacy).toContain("SEARCH_WORD_RETENTION_DAYS");
    expect(privacy).toContain("anonymous search words");
    expect(terms).toContain("CARE_WINDOW_HOURS");
    expect(terms).toContain("DAMAGE_CAP_USD");
    expect(terms).toContain("PROHIBITED_ITEMS");
    expect(support).toContain("CLOSED_HOLIDAYS");
    expect(SUPPORT_PHONE).toBe("(714) 321-1421");
    expect(PILOT_ZIPS).toHaveLength(21);
  });

  it("marks a missing mailing address as TODO, and never makes one up", () => {
    expect(textOf(join(webRoot, "src/components/MailingAddress.tsx"))).toContain("TODO: mailing address");
    // A street, a city, and a California ZIP, once it's real.
    if (MAILING_ADDRESS !== null) expect(MAILING_ADDRESS).toMatch(/^\d+ .+, .+, CA 9\d{4}$/);
    for (const page of ["privacy", "terms", "support"]) expect(textOf(join(webRoot, `src/app/${page}/page.tsx`))).not.toMatch(/\d+ [A-Z][\w ]+ (Ave|St|Blvd|Rd|Dr|Way)\b/);
  });

  it("says what the server charges for a store order and a cancellation", () => {
    const stores = textOf(join(webRoot, "../../supabase/migrations/0120_same_day_stores.sql")), now = textOf(join(webRoot, "../../supabase/migrations/0055_on_demand_jobs.sql"));
    expect(stores).toContain(`'delivery_cents', ${SAME_DAY.deliveryCents}, 'bundle_cents', ${SAME_DAY.withLaundryCents}`);
    expect(stores).toContain(`'minimum_cents', ${SAME_DAY.minimumCents},`);
    expect(stores).toContain(`'answer_minutes', ${SAME_DAY.answerMinutes},`);
    expect(now).toContain(`'cancel_free_seconds', ${FREE_CANCEL_MINUTES * 60},`);
    expect([SAME_DAY.deliveryCents, SAME_DAY.withLaundryCents].map(formatUsdFromCents)).toEqual(["$5.99", "$3.99"]);
  });

  it("hands iOS only the pages the app can open, for the team that signs it", () => {
    const { applinks } = JSON.parse(textOf(join(webRoot, "public/.well-known/apple-app-site-association"))) as {
      applinks: { details: { appIDs: string[]; components: { "/": string; exclude?: boolean }[] }[] };
    };
    const detail = applinks.details[0]!;
    expect(detail.appIDs).toEqual([`${APPLE_TEAM_ID}.${BUNDLE_ID}`]);
    expect(textOf(join(webRoot, "../consumer/eas.json"))).toContain(`"appleTeamId": "${APPLE_TEAM_ID}"`);
    // The first one that matches wins, so what stays on the web comes first.
    expect(detail.components.map((c) => `${c.exclude ? "web" : "app"} ${c["/"]}`)).toEqual(["web /track/*", "web /store/*/qr", "app /r/*", "app /store/*"]);
  });
});
