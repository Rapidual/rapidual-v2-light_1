import { readFileSync } from "node:fs";
import { createContext, runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { PILOT_ZIPS } from "@rapidual/shared";
import { checkDeliveryZip, deliveryWindowCopy, storeDeepLink, widgetStatusLine } from "./widget.ts";

describe("widget ZIP and window logic", () => {
  it("accepts the 21 pilot ZIPs, including ZIP+4, and rejects a PO-box ZIP", () => {
    expect(PILOT_ZIPS).toHaveLength(21);
    expect(checkDeliveryZip("92660").inArea).toBe(true);
    expect(checkDeliveryZip("92660-1234").city).toBe("Newport Beach");
    expect(checkDeliveryZip("92628").inArea).toBe(false);
    expect(checkDeliveryZip("92701").inArea).toBe(false);
    expect(widgetStatusLine(checkDeliveryZip("92701"))).toMatch(/does not deliver to 92701/);
  });

  it("uses 8 AM–8 PM copy, closes December 25 and January 1, and never says 24/7", () => {
    const noon = new Date("2026-12-26T20:00:00Z"); // 12:00 PT
    const early = new Date("2026-12-26T15:30:00Z"); // 7:30 PT
    const late = new Date("2026-12-27T05:00:00Z"); // 21:00 PT on Dec 26
    const christmas = new Date("2026-12-25T20:00:00Z");
    const newYear = new Date("2027-01-01T20:00:00Z");
    expect(deliveryWindowCopy(noon)).toMatch(/8 AM–8 PM/);
    expect(deliveryWindowCopy(early)).toMatch(/Drivers start at 8 AM/);
    expect(deliveryWindowCopy(late)).toMatch(/done for today/);
    expect(deliveryWindowCopy(christmas)).toMatch(/Christmas Day/);
    expect(deliveryWindowCopy(newYear)).toMatch(/New Year's Day/);
    for (const copy of [noon, early, late, christmas, newYear].map(deliveryWindowCopy)) {
      expect(copy.toLowerCase()).not.toMatch(/24\/7|24-7|around the clock/);
    }
  });

  it("deep-links to the store slug and keeps the store name as text", () => {
    expect(storeDeepLink("open-house-gifts")).toBe("https://rapidual.com/store/open-house-gifts");
    expect(storeDeepLink("Open House")).toBeNull();
    const check = checkDeliveryZip("92618", new Date("2026-12-26T20:00:00Z"), { slug: "olivias", name: "<b>Olivia's</b>" });
    expect(check.storeUrl).toBe("https://rapidual.com/store/olivias");
    expect(check.storeName).toBe("Olivia's");
  });
});

describe("drop-in badge script", () => {
  it("ships the same ZIP list and window rules with no logo markup", () => {
    const source = readFileSync(new URL("../widget/rapidual-delivery-badge.js", import.meta.url), "utf8");
    expect(source).not.toMatch(/<img|logo\.png|shopify\.com\/s\/files/i);
    expect(source).toMatch(/Same-Day Local Delivery by Rapidual/);
    const context = createContext({ console, Intl, Date });
    (context as { module: { exports: unknown }; exports: unknown }).module = { exports: {} };
    (context as { exports: unknown }).exports = (context as { module: { exports: unknown } }).module.exports;
    runInNewContext(source, context);
    const api = (context as { RapidualDeliveryBadge: {
      PILOT_ZIPS: string[];
      checkZip: (zip: string, now?: Date) => { inArea: boolean; city: string | null };
      windowCopy: (now?: Date) => string;
      storeUrl: (slug: string) => string | null;
    } }).RapidualDeliveryBadge;
    expect(api.PILOT_ZIPS).toEqual([...PILOT_ZIPS]);
    expect(api.checkZip("92626").city).toBe("Costa Mesa");
    expect(api.checkZip("92615").inArea).toBe(false);
    expect(api.windowCopy(new Date("2026-12-26T20:00:00Z"))).toMatch(/8 AM–8 PM/);
    expect(api.windowCopy(new Date("2026-12-25T20:00:00Z")).toLowerCase()).not.toContain("24/7");
    expect(api.storeUrl("red-balloon")).toBe("https://rapidual.com/store/red-balloon");
  });
});
