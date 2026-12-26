import { readShopifyProductsPage, type ShopifyInventoryLevel, type ShopifyProduct } from "./shopify.ts";
import { readSquareCatalogPage, readSquareInventoryPage, type SquareCatalogObject, type SquareInventoryCount } from "./square.ts";

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  headers: { get: (name: string) => string | null };
}>;

export interface ShopifyClientOptions {
  shopDomain: string;
  accessToken: string;
  apiVersion?: string;
  fetchImpl?: FetchLike;
}

const shopHost = (domain: string): string => domain.replace(/^https?:\/\//, "").replace(/\/$/, "");

async function shopifyGet(options: ShopifyClientOptions, path: string): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const version = options.apiVersion ?? "2024-10";
  const url = `https://${shopHost(options.shopDomain)}/admin/api/${version}${path}`;
  const response = await fetchImpl(url, {
    headers: { "X-Shopify-Access-Token": options.accessToken, Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Shopify request failed (${response.status})`);
  return response.json();
}

export async function fetchShopifyCatalog(options: ShopifyClientOptions): Promise<{ products: ShopifyProduct[]; inventoryLevels: ShopifyInventoryLevel[] }> {
  const products: ShopifyProduct[] = [];
  let sinceId: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const query = sinceId ? `?limit=250&since_id=${encodeURIComponent(sinceId)}` : "?limit=250";
    const payload = await shopifyGet(options, `/products.json${query}`);
    const parsed = readShopifyProductsPage(payload);
    products.push(...parsed.products);
    if (!parsed.nextSinceId) break;
    sinceId = parsed.nextSinceId;
  }
  const itemIds = products.flatMap((product) => (product.variants ?? []).map((variant) => variant.inventory_item_id).filter((id) => id != null).map(String));
  const inventoryLevels: ShopifyInventoryLevel[] = [];
  for (let i = 0; i < itemIds.length; i += 50) {
    const slice = itemIds.slice(i, i + 50);
    if (slice.length === 0) continue;
    const payload = await shopifyGet(options, `/inventory_levels.json?inventory_item_ids=${slice.join(",")}`);
    const levels = payload && typeof payload === "object" && Array.isArray((payload as { inventory_levels?: unknown }).inventory_levels)
      ? (payload as { inventory_levels: ShopifyInventoryLevel[] }).inventory_levels
      : [];
    inventoryLevels.push(...levels);
  }
  return { products, inventoryLevels };
}

export interface SquareClientOptions {
  accessToken: string;
  environment?: "sandbox" | "production";
  fetchImpl?: FetchLike;
}

const squareBase = (environment: "sandbox" | "production" | undefined): string =>
  environment === "sandbox" ? "https://connect.squareupsandbox.com" : "https://connect.squareup.com";

async function squarePost(options: SquareClientOptions, path: string, body: unknown): Promise<unknown> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(`${squareBase(options.environment)}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${options.accessToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "Square-Version": "2024-12-18",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Square request failed (${response.status})`);
  return response.json();
}

export async function fetchSquareCatalog(options: SquareClientOptions): Promise<{ objects: SquareCatalogObject[]; inventoryCounts: SquareInventoryCount[] }> {
  const objects: SquareCatalogObject[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const payload = await squarePost(options, "/v2/catalog/search", {
      object_types: ["ITEM", "ITEM_VARIATION"],
      include_deleted_objects: true,
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    const parsed = readSquareCatalogPage(payload);
    objects.push(...parsed.objects);
    if (!parsed.cursor) break;
    cursor = parsed.cursor;
  }
  const variationIds = objects.filter((object) => object.type === "ITEM_VARIATION" && object.id).map((object) => object.id!) ;
  const inventoryCounts: SquareInventoryCount[] = [];
  for (let i = 0; i < variationIds.length; i += 100) {
    const slice = variationIds.slice(i, i + 100);
    if (slice.length === 0) continue;
    let invCursor: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const payload = await squarePost(options, "/v2/inventory/counts/batch-retrieve", {
        catalog_object_ids: slice,
        ...(invCursor ? { cursor: invCursor } : {}),
      });
      const parsed = readSquareInventoryPage(payload);
      inventoryCounts.push(...parsed.counts);
      if (!parsed.cursor) break;
      invCursor = parsed.cursor;
    }
  }
  return { objects, inventoryCounts };
}
