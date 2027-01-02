import { bagFitOf, toMillimeters } from "./bagFit.ts";
import {
  asInt,
  availabilityOf,
  clampStock,
  clip,
  plainText,
  textStoreName,
  type CanonicalSku,
  refusedInFeed,
  type SkuProblem,
} from "./schema.ts";
import type { AdapterResult } from "./shopify.ts";

export interface SquareMoney {
  amount?: number | null;
  currency?: string | null;
}

export interface SquareCatalogObject {
  type?: string | null;
  id?: string | null;
  is_deleted?: boolean | null;
  item_data?: {
    name?: string | null;
    description?: string | null;
    is_archived?: boolean | null;
    variations?: SquareCatalogObject[] | null;
  } | null;
  item_variation_data?: {
    item_id?: string | null;
    name?: string | null;
    sku?: string | null;
    upc?: string | null;
    price_money?: SquareMoney | null;
    weight?: { amount?: number | string | null; unit?: string | null } | null;
    dimensions?: {
      length?: number | string | null;
      width?: number | string | null;
      height?: number | string | null;
      unit?: string | null;
    } | null;
  } | null;
}

export interface SquareInventoryCount {
  catalog_object_id?: string | null;
  quantity?: string | number | null;
  state?: string | null;
}

export interface SquareCatalogInput {
  storeName: string;
  objects: readonly SquareCatalogObject[];
  inventoryCounts?: readonly SquareInventoryCount[];
}

const idOf = (value: string | null | undefined): string | null => {
  const text = (value ?? "").trim();
  return text.length > 0 && text.length <= 120 ? text : null;
};

const squareGrams = (weight: { amount?: number | string | null; unit?: string | null } | null | undefined): number | null => {
  if (!weight) return null;
  const amount = typeof weight.amount === "number" ? weight.amount : typeof weight.amount === "string" ? Number(weight.amount) : NaN;
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = (weight.unit ?? "METRIC_GRAM").toUpperCase();
  if (unit.includes("KILO")) return Math.round(amount * 1000);
  if (unit.includes("POUND") || unit === "IMPERIAL_POUND") return Math.round(amount * 453.59237);
  if (unit.includes("OUNCE") || unit === "IMPERIAL_OZ" || unit === "IMPERIAL_OUNCE") return Math.round(amount * 28.349523125);
  return Math.round(amount);
};

const squareMm = (value: number | string | null | undefined, unit: string | null | undefined): number | null => {
  const u = (unit ?? "METRIC_CENTIMETER").toUpperCase();
  if (u.includes("INCH") || u.includes("IMPERIAL_INCH")) return toMillimeters(value, "in");
  if (u.includes("FOOT")) return toMillimeters(value, "ft");
  if (u.includes("MILLI")) return toMillimeters(value, "mm");
  if (u.includes("METER") && !u.includes("CENTI") && !u.includes("MILLI")) return toMillimeters(value, "m");
  return toMillimeters(value, "cm");
};

const onHand = (counts: ReadonlyMap<string, number>, id: string): number | null => {
  if (!counts.has(id)) return null;
  return clampStock(counts.get(id) ?? 0);
};

/** Turns Square Catalog objects and Inventory counts into Rapidual SKUs. */
export function normalizeSquareCatalog(input: SquareCatalogInput): AdapterResult {
  const storeName = textStoreName(input.storeName);
  const problems: SkuProblem[] = [];
  const skus: CanonicalSku[] = [];
  if (!storeName) {
    problems.push({ externalId: null, line: null, message: "The store name must be plain text, with no logo." });
    return { skus, problems };
  }
  const counts = new Map<string, number>();
  for (const row of input.inventoryCounts ?? []) {
    const id = idOf(row.catalog_object_id ?? null);
    if (!id) continue;
    if (row.state && row.state !== "IN_STOCK") continue;
    const qty = typeof row.quantity === "number" ? row.quantity : typeof row.quantity === "string" ? Number(row.quantity) : NaN;
    if (!Number.isFinite(qty)) continue;
    counts.set(id, (counts.get(id) ?? 0) + qty);
  }

  const items = new Map<string, SquareCatalogObject>();
  const variations: SquareCatalogObject[] = [];
  for (const object of input.objects) {
    if (object.type === "ITEM" && object.id) {
      items.set(object.id, object);
      for (const nested of object.item_data?.variations ?? []) variations.push(nested);
    } else if (object.type === "ITEM_VARIATION") {
      variations.push(object);
    }
  }

  const seen = new Set<string>();
  for (const variation of variations) {
    const externalId = idOf(variation.id ?? null);
    if (!externalId) {
      problems.push({ externalId: null, line: null, message: "A Square variation is missing its id." });
      continue;
    }
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    const parentId = variation.item_variation_data?.item_id ?? null;
    const parent = parentId ? items.get(parentId) : undefined;
    const archived = Boolean(variation.is_deleted || parent?.is_deleted || parent?.item_data?.is_archived);
    const itemName = plainText(parent?.item_data?.name) || "Untitled";
    const variationName = plainText(variation.item_variation_data?.name);
    const title = clip(variationName && variationName !== "Regular" ? `${itemName}, ${variationName}` : itemName, 120);
    const amount = variation.item_variation_data?.price_money?.amount;
    const priceCents = asInt(amount);
    const refused = refusedInFeed(title);
    if (refused) {
      problems.push({ externalId, line: null, message: refused });
      continue;
    }
    if (priceCents == null) {
      problems.push({ externalId, line: null, message: `${title} has no price.` });
      continue;
    }
    const stockQuantity = onHand(counts, externalId);
    const weightGrams = squareGrams(variation.item_variation_data?.weight);
    const dims = variation.item_variation_data?.dimensions;
    const lengthMm = squareMm(dims?.length, dims?.unit);
    const widthMm = squareMm(dims?.width, dims?.unit);
    const heightMm = squareMm(dims?.height, dims?.unit);
    const barcode = variation.item_variation_data?.upc ?? variation.item_variation_data?.sku ?? null;
    const sku: CanonicalSku = {
      externalId,
      title,
      description: clip(plainText(parent?.item_data?.description), 1000) || null,
      priceCents,
      stockQuantity,
      weightGrams,
      lengthMm,
      widthMm,
      heightMm,
      bagFit: bagFitOf({ weightGrams, lengthMm, widthMm, heightMm }),
      availability: availabilityOf(stockQuantity, archived),
      storeName,
      imageUrl: null,
      barcode: barcode && /^[0-9A-Za-z._-]{4,64}$/.test(barcode) ? barcode : null,
    };
    if (sku.title.length < 2) {
      problems.push({ externalId, line: null, message: "The name is missing." });
      continue;
    }
    if (sku.priceCents < 1 || sku.priceCents > 1_000_000) {
      problems.push({ externalId, line: null, message: `${sku.title} needs a price from $0.01 to $10,000.` });
      continue;
    }
    skus.push(sku);
  }
  return { skus, problems };
}

export function squareInventoryPatch(payload: unknown): { catalogObjectId: string; quantity: number }[] {
  const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const data = body.data && typeof body.data === "object" ? body.data as Record<string, unknown> : body;
  const object = data.object && typeof data.object === "object" ? data.object as Record<string, unknown> : data;
  const counts = Array.isArray(object.inventory_counts) ? object.inventory_counts as SquareInventoryCount[] : [];
  const patches: { catalogObjectId: string; quantity: number }[] = [];
  for (const row of counts) {
    const catalogObjectId = idOf(row.catalog_object_id ?? null);
    const qty = typeof row.quantity === "number" ? row.quantity : typeof row.quantity === "string" ? Number(row.quantity) : NaN;
    if (!catalogObjectId || !Number.isFinite(qty)) continue;
    if (row.state && row.state !== "IN_STOCK") continue;
    patches.push({ catalogObjectId, quantity: clampStock(qty) ?? 0 });
  }
  return patches;
}

export function readSquareCatalogPage(payload: unknown): { objects: SquareCatalogObject[]; cursor: string | null } {
  const body = payload && typeof payload === "object" ? payload as { objects?: SquareCatalogObject[]; cursor?: string } : {};
  return {
    objects: Array.isArray(body.objects) ? body.objects : [],
    cursor: typeof body.cursor === "string" && body.cursor ? body.cursor : null,
  };
}

export function readSquareInventoryPage(payload: unknown): { counts: SquareInventoryCount[]; cursor: string | null } {
  const body = payload && typeof payload === "object" ? payload as { counts?: SquareInventoryCount[]; cursor?: string } : {};
  return {
    counts: Array.isArray(body.counts) ? body.counts : [],
    cursor: typeof body.cursor === "string" && body.cursor ? body.cursor : null,
  };
}
