import { createClient } from "npm:@supabase/supabase-js@2";
import { fetchShopifyCatalog, fetchSquareCatalog } from "../../../packages/retailer-sync/src/clients.ts";
import type { MappedProduct, SyncConnection, SyncStore, SyncRunSummary } from "../../../packages/retailer-sync/src/index.ts";
import type { CanonicalSku, Provider, SkuProblem } from "../../../packages/retailer-sync/src/schema.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;

export const adminClient = createClient(SUPABASE_URL, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

export function userClient(req: Request) {
  return createClient(SUPABASE_URL, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
}

type ConnectionRow = {
  id: string;
  store_id: string;
  provider: Provider;
  store_identifier: string;
  credential_ref: string | null;
  webhook_secret_ref: string | null;
  sync_cursor: string | null;
  status: string;
};

async function storeName(storeId: string): Promise<string> {
  const { data } = await adminClient.from("stores").select("name").eq("id", storeId).maybeSingle();
  return typeof data?.name === "string" ? data.name : "Store";
}

async function toConnection(row: ConnectionRow): Promise<SyncConnection> {
  return {
    id: row.id,
    storeId: row.store_id,
    storeName: await storeName(row.store_id),
    provider: row.provider,
    storeIdentifier: row.store_identifier,
    credentialRef: row.credential_ref,
    webhookSecretRef: row.webhook_secret_ref,
    cursor: row.sync_cursor,
    status: row.status,
  };
}

export async function retailerSyncStore(): Promise<SyncStore> {
  return {
    flagEnabled: async () => {
      const { data } = await adminClient.from("app_settings").select("value").eq("key", "retailer_catalog_sync").maybeSingle();
      return Boolean(data?.value && typeof data.value === "object" && (data.value as { enabled?: boolean }).enabled === true);
    },
    getConnection: async (id) => {
      const { data } = await adminClient.from("retailer_sync_connections").select("*").eq("id", id).maybeSingle();
      return data ? toConnection(data as ConnectionRow) : null;
    },
    listConnections: async (storeId) => {
      let query = adminClient.from("retailer_sync_connections").select("*");
      if (storeId) query = query.eq("store_id", storeId);
      const { data } = await query;
      const rows = (data ?? []) as ConnectionRow[];
      return Promise.all(rows.map(toConnection));
    },
    findConnectionByShop: async (provider, identifier) => {
      const { data } = await adminClient.from("retailer_sync_connections").select("*").eq("provider", provider).eq("store_identifier", identifier).maybeSingle();
      return data ? toConnection(data as ConnectionRow) : null;
    },
    readSecret: async (ref) => {
      const { data, error } = await adminClient.rpc("retailer_sync_vault_secret", { p_name: ref });
      if (error || typeof data !== "string" || data.length === 0) return null;
      return data;
    },
    loadMapped: async (storeId, provider) => {
      const { data: maps } = await adminClient.from("retailer_catalog_external_map").select("external_id, product_id, availability").eq("store_id", storeId).eq("provider", provider);
      const ids = (maps ?? []).map((row) => row.product_id).filter((id): id is string => typeof id === "string");
      const { data: products } = ids.length
        ? await adminClient.from("products").select("id, name, description, price_cents, stock, image_url, barcode, bag_fit, weight_grams, length_mm, width_mm, height_mm, status").in("id", ids)
        : { data: [] };
      const byId = new Map((products ?? []).map((row) => [row.id as string, row]));
      return (maps ?? []).map((row): MappedProduct => {
        const product = row.product_id ? byId.get(row.product_id as string) : undefined;
        return {
          externalId: row.external_id as string,
          productId: (row.product_id as string | null) ?? null,
          title: (product?.name as string) ?? "",
          description: (product?.description as string | null) ?? null,
          priceCents: (product?.price_cents as number) ?? 0,
          stockQuantity: (product?.stock as number | null) ?? null,
          availability: (row.availability as MappedProduct["availability"]) ?? "available",
          bagFit: (product?.bag_fit as MappedProduct["bagFit"]) ?? "medium",
          weightGrams: (product?.weight_grams as number | null) ?? null,
          lengthMm: (product?.length_mm as number | null) ?? null,
          widthMm: (product?.width_mm as number | null) ?? null,
          heightMm: (product?.height_mm as number | null) ?? null,
          imageUrl: (product?.image_url as string | null) ?? null,
          barcode: (product?.barcode as string | null) ?? null,
        };
      });
    },
    commitDiff: async (connection, skus, summary, trigger) => {
      const rows = skus.map((sku: CanonicalSku) => ({
        external_id: sku.externalId,
        title: sku.title,
        description: sku.description,
        price_cents: sku.priceCents,
        stock: sku.stockQuantity,
        image_url: sku.imageUrl,
        barcode: sku.barcode,
        weight_grams: sku.weightGrams,
        length_mm: sku.lengthMm,
        width_mm: sku.widthMm,
        height_mm: sku.heightMm,
        bag_fit: sku.bagFit,
        availability: sku.availability,
        inventory_item_id: sku.inventoryItemId ?? null,
      }));
      const { error } = await adminClient.rpc("apply_retailer_catalog_sync", {
        p_store: connection.storeId,
        p_provider: connection.provider,
        p_rows: rows,
        p_mode: summary.mode,
      });
      if (error) throw new Error(error.message);
      await adminClient.from("retailer_sync_runs").insert({
        connection_id: connection.id,
        store_id: connection.storeId,
        trigger,
        status: "succeeded",
        dry_run: false,
        created_count: summary.created,
        updated_count: summary.updated,
        unchanged_count: summary.unchanged,
        archived_count: summary.archived,
        out_of_stock_count: summary.outOfStock,
        error_count: summary.errors.length,
        errors: summary.errors,
        summary,
        finished_at: new Date().toISOString(),
      });
      await adminClient.from("retailer_sync_connections").update({ last_synced_at: new Date().toISOString(), status: "active", last_error: null, updated_at: new Date().toISOString() }).eq("id", connection.id);
    },
    recordRun: async (connection, summary: SyncRunSummary, trigger, errors: SkuProblem[]) => {
      await adminClient.from("retailer_sync_runs").insert({
        connection_id: connection.id,
        store_id: connection.storeId,
        trigger,
        status: summary.dryRun ? "preview" : summary.errors.length ? "failed" : "succeeded",
        dry_run: summary.dryRun,
        created_count: summary.created,
        updated_count: summary.updated,
        unchanged_count: summary.unchanged,
        archived_count: summary.archived,
        out_of_stock_count: summary.outOfStock,
        error_count: errors.length,
        errors,
        summary,
        finished_at: new Date().toISOString(),
      });
    },
    patchStock: async (connection, externalId, stock) => {
      const { data, error } = await adminClient.rpc("patch_retailer_catalog_stock", {
        p_store: connection.storeId,
        p_provider: connection.provider,
        p_external_id: externalId,
        p_stock: stock,
      });
      return !error && data === true;
    },
    patchStockByInventoryItem: async (connection, inventoryItemId, stock) => {
      const { data, error } = await adminClient.rpc("patch_retailer_catalog_stock_by_inventory_item", {
        p_store: connection.storeId,
        p_inventory_item_id: inventoryItemId,
        p_stock: stock,
      });
      return !error && data === true;
    },
    fetchShopify: async (connection, token) => fetchShopifyCatalog({ shopDomain: connection.storeIdentifier, accessToken: token }),
    fetchSquare: async (_connection, token) => fetchSquareCatalog({
      accessToken: token,
      environment: Deno.env.get("SQUARE_ENVIRONMENT") === "sandbox" ? "sandbox" : "production",
    }),
  };
}

export async function callerMaySync(req: Request, storeId: string): Promise<boolean> {
  const secret = Deno.env.get("RETAILER_SYNC_SECRET");
  const header = req.headers.get("x-retailer-sync-secret");
  if (secret && header && secret.length === header.length) {
    let mismatch = 0;
    for (let i = 0; i < secret.length; i += 1) mismatch |= secret.charCodeAt(i) ^ header.charCodeAt(i);
    if (mismatch === 0) return true;
  }
  const auth = req.headers.get("Authorization") ?? "";
  if (auth === `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`) return true;
  const { data: { user } } = await userClient(req).auth.getUser();
  if (!user) return false;
  const { data: store } = await adminClient.from("stores").select("partner_id").eq("id", storeId).maybeSingle();
  if (!store?.partner_id) return false;
  const { data: member } = await adminClient.from("partner_members").select("user_id").eq("partner_id", store.partner_id).eq("user_id", user.id).maybeSingle();
  if (member) return true;
  const { data: profile } = await adminClient.from("profiles").select("is_admin").eq("id", user.id).maybeSingle();
  return Boolean(profile?.is_admin);
}
