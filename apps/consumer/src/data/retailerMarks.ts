/**
 * How the app names each store. Text only, in the app's own typeface.
 *
 * LOGO PERMISSION: none. No retailer has given written permission to use its
 * logo (founder decision, December 23, 2026), so no logo file ships with the
 * app. To add one: get that company's written permission, record it in
 * SOURCES.md, then add the file. Do not add a logo from the web.
 *
 *   Walmart            not granted
 *   Target             not granted
 *   Ulta Beauty        not granted
 *   Costco             not granted
 *   The Home Depot     not granted
 *   Lowe's             not granted
 *   Best Buy           not granted
 *   Kohl's             not granted
 *   Bed Bath & Beyond  not granted
 */
const WORDMARKS: Record<string, string> = {
  homedepot: "Home\nDepot",
  bestbuy: "Best\nBuy",
  bedbathbeyond: "Bed\nBath",
  ulta: "ULTA",
};

/** The name set inside a store's tile. A line break splits a name too long for one line. */
export const retailerWordmark = (partner: { id: string; name: string }): string => WORDMARKS[partner.id] ?? partner.name;

/** The original web app's tile order on Home. */
export const HOME_LINK_ORDER = ["walmart", "target", "ulta", "costco", "homedepot", "bestbuy", "kohls", "bedbathbeyond"] as const;
