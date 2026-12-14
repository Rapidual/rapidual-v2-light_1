import type { ImageSourcePropType } from "react-native";

/**
 * Official retailer logos, as used on the original web app's
 * "Link Your Retail Accounts" card. Each PNG is the company's own logo
 * rendered from its published vector file (sources in SOURCES.md), placed
 * on a white 256×256 tile. These are trademarks of their owners.
 * Retailer logo permission (Walmart, ULTA) is still pending.
 * ULTA has no file in that set, so its tile uses a text wordmark.
 */
export const RETAILER_LOGOS: Record<string, ImageSourcePropType> = {
  walmart: require("../../assets/retailers/walmart.png"),
  target: require("../../assets/retailers/target.png"),
  costco: require("../../assets/retailers/costco.png"),
  homedepot: require("../../assets/retailers/homedepot.png"),
  bestbuy: require("../../assets/retailers/bestbuy.png"),
  kohls: require("../../assets/retailers/kohls.png"),
  bedbathbeyond: require("../../assets/retailers/bedbathbeyond.png"),
};

/** The original web app's tile order on Home. */
export const HOME_LINK_ORDER = ["walmart", "target", "ulta", "costco", "homedepot", "bestbuy", "kohls", "bedbathbeyond"] as const;
