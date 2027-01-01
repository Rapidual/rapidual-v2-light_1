import { isLaundryCare, NO_LAUNDRY_CARE } from "@rapidual/shared";
/**
 * Canonical Rapidual SKU. Every adapter (Shopify, Square, CSV) lands here
 * before the diff engine writes a product. Store names are text only.
 */

export const BAG_FIT = ["envelope", "small", "medium", "large", "oversized"] as const;
export type BagFit = (typeof BAG_FIT)[number];

export const AVAILABILITY = ["available", "out_of_stock", "archived"] as const;
export type Availability = (typeof AVAILABILITY)[number];

export const PROVIDERS = ["shopify", "square", "csv"] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface CanonicalSku {
  externalId: string;
  title: string;
  description: string | null;
  priceCents: number;
  stockQuantity: number | null;
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  bagFit: BagFit;
  availability: Availability;
  /** Text-only store name. Never a logo, image URL, or markup. */
  storeName: string;
  imageUrl: string | null;
  barcode: string | null;
  /** Shopify inventory item id, used by inventory_levels/update webhooks. */
  inventoryItemId?: string | null;
}

export interface SkuProblem {
  externalId: string | null;
  line: number | null;
  message: string;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'", apos: "'" };

/** Words only. Markup, including any image or logo tag, is dropped. */
export function plainText(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#39|[a-z]+);/gi, (all, name: string) => NAMED[name.toLowerCase()] ?? all)
    .replace(/\s+/g, " ")
    .trim();
}

/** A store name a shopper can read. Logos, image URLs, and markup are refused. */
export function textStoreName(value: string | null | undefined): string | null {
  const text = plainText(value);
  if (text.length < 2 || text.length > 80) return null;
  if (/https?:\/\//i.test(text) || /\.(png|jpe?g|gif|svg|webp)(\?|$)/i.test(text)) return null;
  return text;
}

export function clip(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

export function asInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

/** Dollars or cents already. "$12.50" and "12.50" become 1250. */
export function priceToCents(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (Number.isInteger(value) && Math.abs(value) >= 1000) return value;
    return Math.round(value * 100);
  }
  if (typeof value !== "string") return null;
  const typed = value.trim();
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(typed);
  if (!m) return null;
  return Number(m[1]!.replace(/,/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export function clampStock(value: number | null): number | null {
  if (value == null) return null;
  return Math.min(100_000, Math.max(0, Math.trunc(value)));
}

export function availabilityOf(stock: number | null, archived: boolean): Availability {
  if (archived) return "archived";
  if (stock === 0) return "out_of_stock";
  return "available";
}

export function isHttpsUrl(value: string | null | undefined): value is string {
  return typeof value === "string" && /^https:\/\/\S+$/.test(value) && value.length >= 12 && value.length <= 500;
}

/** The message, when the Shop won't sell it, and null when it's fine. The name and the shelf only: a sweater's description can say "mild detergent." */
export const refusedInFeed = (title: string, shelf?: string | null): string | null =>
  isLaundryCare(title, null, shelf) ? `${title}: ${NO_LAUNDRY_CARE}` : null;

export function validateSku(sku: CanonicalSku, line: number | null = null): SkuProblem[] {
  const problems: SkuProblem[] = [];
  const say = (message: string) => problems.push({ externalId: sku.externalId || null, line, message });
  if (!sku.externalId || sku.externalId.length > 120) say("The product id is missing or longer than 120 letters.");
  if (sku.title.length < 2) say("The name is missing.");
  else if (sku.title.length > 120) say("The name is longer than 120 letters.");
  if (sku.priceCents < 1 || sku.priceCents > 1_000_000) say(`${sku.title || "This product"} needs a price from $0.01 to $10,000.`);
  if (sku.stockQuantity != null && (sku.stockQuantity < 0 || sku.stockQuantity > 100_000)) say("Stock must be a whole number from 0 to 100,000.");
  if (!textStoreName(sku.storeName)) say("The store name must be plain text, with no logo.");
  if (sku.imageUrl && !isHttpsUrl(sku.imageUrl)) say(`${sku.title}'s photo needs a link that starts with https://.`);
  return problems;
}
