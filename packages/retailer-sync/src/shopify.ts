import { bagFitOf, gramsFromShopify } from "./bagFit.ts";
import {
  asInt,
  availabilityOf,
  clampStock,
  clip,
  isHttpsUrl,
  plainText,
  priceToCents,
  textStoreName,
  type CanonicalSku,
  refusedInFeed,
  type SkuProblem,
} from "./schema.ts";

export interface ShopifyVariant {
  id?: number | string;
  product_id?: number | string;
  title?: string | null;
  sku?: string | null;
  price?: string | number | null;
  inventory_quantity?: number | null;
  inventory_item_id?: number | string | null;
  grams?: number | null;
  weight?: number | string | null;
  weight_unit?: string | null;
  barcode?: string | null;
  option1?: string | null;
}

export interface ShopifyProduct {
  id?: number | string;
  title?: string | null;
  body_html?: string | null;
  status?: string | null;
  product_type?: string | null;
  variants?: ShopifyVariant[] | null;
  image?: { src?: string | null } | null;
  images?: { src?: string | null }[] | null;
}

export interface ShopifyInventoryLevel {
  inventory_item_id?: number | string | null;
  available?: number | null;
}

export interface ShopifyCatalogInput {
  storeName: string;
  products: readonly ShopifyProduct[];
  inventoryLevels?: readonly ShopifyInventoryLevel[];
}

export interface AdapterResult {
  skus: CanonicalSku[];
  problems: SkuProblem[];
}

const idOf = (value: number | string | null | undefined): string | null => {
  if (value == null) return null;
  const text = String(value).trim();
  return text.length > 0 && text.length <= 120 ? text : null;
};

const stockFrom = (variant: ShopifyVariant, levels: ReadonlyMap<string, number>): number | null => {
  const itemId = idOf(variant.inventory_item_id ?? null);
  if (itemId && levels.has(itemId)) return clampStock(levels.get(itemId) ?? 0);
  return clampStock(asInt(variant.inventory_quantity));
};

const imageOf = (product: ShopifyProduct): string | null => {
  const src = product.image?.src ?? product.images?.[0]?.src ?? null;
  return isHttpsUrl(src) ? src : null;
};

const titleOf = (product: ShopifyProduct, variant: ShopifyVariant): string => {
  const base = plainText(product.title) || "Untitled";
  const option = plainText(variant.title);
  if (!option || option === "Default Title") return clip(base, 120);
  return clip(`${base}, ${option}`, 120);
};

/** Turns Shopify Admin API products, variants, and inventory levels into Rapidual SKUs. */
export function normalizeShopifyCatalog(input: ShopifyCatalogInput): AdapterResult {
  const storeName = textStoreName(input.storeName);
  const problems: SkuProblem[] = [];
  const skus: CanonicalSku[] = [];
  if (!storeName) {
    problems.push({ externalId: null, line: null, message: "The store name must be plain text, with no logo." });
    return { skus, problems };
  }
  const levels = new Map<string, number>();
  for (const level of input.inventoryLevels ?? []) {
    const itemId = idOf(level.inventory_item_id ?? null);
    const available = asInt(level.available);
    if (itemId && available != null) levels.set(itemId, available);
  }
  const seen = new Set<string>();
  for (const product of input.products) {
    const archived = (product.status ?? "active").toLowerCase() === "archived";
    const variants = product.variants?.length ? product.variants : [{ id: product.id, title: "Default Title", price: null }];
    for (const variant of variants) {
      const externalId = idOf(variant.id ?? product.id ?? null);
      if (!externalId) {
        problems.push({ externalId: null, line: null, message: "A Shopify variant is missing its id." });
        continue;
      }
      if (seen.has(externalId)) {
        problems.push({ externalId, line: null, message: `${externalId} is listed twice.` });
        continue;
      }
      seen.add(externalId);
      const priceCents = priceToCents(variant.price);
      const stockQuantity = stockFrom(variant, levels);
      const weightGrams = gramsFromShopify(variant.grams, variant.weight, variant.weight_unit);
      const title = titleOf(product, variant);
      const refused = refusedInFeed(title, product.product_type);
      if (refused) {
        problems.push({ externalId, line: null, message: refused });
        continue;
      }
      if (priceCents == null) {
        problems.push({ externalId, line: null, message: `${title} has no price.` });
        continue;
      }
      const sku: CanonicalSku = {
        externalId,
        title,
        description: clip(plainText(product.body_html), 1000) || null,
        priceCents,
        stockQuantity,
        weightGrams,
        lengthMm: null,
        widthMm: null,
        heightMm: null,
        bagFit: bagFitOf({ weightGrams, lengthMm: null, widthMm: null, heightMm: null }),
        availability: availabilityOf(stockQuantity, archived),
        storeName,
        imageUrl: imageOf(product),
        barcode: variant.barcode && /^[0-9A-Za-z._-]{4,64}$/.test(variant.barcode) ? variant.barcode : null,
        inventoryItemId: idOf(variant.inventory_item_id ?? null),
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
  }
  return { skus, problems };
}

/** One Shopify product webhook, including products/delete which only carries an id. */
export function normalizeShopifyWebhook(storeName: string, topic: string, payload: unknown): AdapterResult {
  const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  if (topic === "products/delete") {
    const id = idOf((body.id as number | string | undefined) ?? null);
    const store = textStoreName(storeName);
    if (!id || !store) return { skus: [], problems: [{ externalId: id, line: null, message: "The deleted product id is missing." }] };
    return {
      skus: [{
        externalId: id,
        title: "Archived product",
        description: null,
        priceCents: 1,
        stockQuantity: 0,
        weightGrams: null,
        lengthMm: null,
        widthMm: null,
        heightMm: null,
        bagFit: "medium",
        availability: "archived",
        storeName: store,
        imageUrl: null,
        barcode: null,
      }],
      problems: [],
    };
  }
  if (topic === "inventory_levels/update") {
    const itemId = idOf((body.inventory_item_id as number | string | undefined) ?? null);
    const available = asInt(body.available);
    if (!itemId || available == null) {
      return { skus: [], problems: [{ externalId: itemId, line: null, message: "The inventory update is missing a count." }] };
    }
    return {
      skus: [],
      problems: [],
      // Inventory webhooks are applied by inventory item id, not as a full SKU.
    };
  }
  return normalizeShopifyCatalog({ storeName, products: [body as ShopifyProduct] });
}

export function shopifyInventoryPatch(payload: unknown): { inventoryItemId: string; available: number } | null {
  const body = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
  const inventoryItemId = idOf((body.inventory_item_id as number | string | undefined) ?? null);
  const available = asInt(body.available);
  if (!inventoryItemId || available == null) return null;
  return { inventoryItemId, available: clampStock(available) ?? 0 };
}

export interface ShopifyPage {
  products: ShopifyProduct[];
  nextSinceId: string | null;
}

/** Reads one Admin API products page. The caller follows `nextSinceId`. */
export function readShopifyProductsPage(payload: unknown): ShopifyPage {
  const body = payload && typeof payload === "object" ? payload as { products?: ShopifyProduct[] } : {};
  const products = Array.isArray(body.products) ? body.products : [];
  const last = products[products.length - 1];
  const nextSinceId = products.length >= 250 && last?.id != null ? String(last.id) : null;
  return { products, nextSinceId };
}
