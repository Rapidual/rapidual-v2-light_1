/**
 * Stores the app names and links to. Display facts only: no ratings, delivery
 * times, minimums, or deals, because nothing in the backend supplies them.
 */
export interface RetailPartner {
  id: string;
  name: string;
  /** Initials for the small round-cornered tile beside the store's name. */
  short: string;
  accent: string;
  /** False shows the store as coming soon. */
  available: boolean;
  category: string;
}

export const RETAIL_PARTNERS: RetailPartner[] = [
  { id: "target", name: "Target", short: "T", accent: "#CC0000", available: true, category: "Essentials" },
  { id: "homedepot", name: "The Home Depot", short: "HD", accent: "#F96302", available: true, category: "Home" },
  { id: "lowes", name: "Lowe's", short: "L", accent: "#004990", available: true, category: "Home" },
  { id: "ulta", name: "Ulta Beauty", short: "U", accent: "#E4258C", available: true, category: "Beauty" },
  { id: "kohls", name: "Kohl's", short: "K", accent: "#7E5A3C", available: true, category: "Apparel" },
  { id: "walmart", name: "Walmart", short: "W", accent: "#0071CE", available: true, category: "Groceries" },
  { id: "costco", name: "Costco", short: "C", accent: "#E31837", available: false, category: "Groceries" },
  { id: "bestbuy", name: "Best Buy", short: "BB", accent: "#0046BE", available: false, category: "Electronics" },
  { id: "bedbathbeyond", name: "Bed Bath & Beyond", short: "BBB", accent: "#1B4F8F", available: false, category: "Home" },
];

export const PARTNER_CATEGORIES = [
  "All",
  ...Array.from(new Set(RETAIL_PARTNERS.filter((p) => p.available).map((p) => p.category))),
];

export const retailerName = (id: string): string | null => RETAIL_PARTNERS.find((p) => p.id === id)?.name ?? null;
