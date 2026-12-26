import { csvDryRun, parseCatalogFile } from "./csv.ts";
import { applyDiff, diffCatalog, summarizeDiff, type MappedProduct, type SyncRunSummary } from "./diff.ts";
import { verifyShopifyHmac, verifySquareSignature } from "./hmac.ts";
import { normalizeShopifyCatalog, normalizeShopifyWebhook, shopifyInventoryPatch } from "./shopify.ts";
import { normalizeSquareCatalog, squareInventoryPatch } from "./square.ts";
import type { CanonicalSku, Provider, SkuProblem } from "./schema.ts";

export interface SyncConnection {
  id: string;
  storeId: string;
  storeName: string;
  provider: Provider;
  storeIdentifier: string;
  credentialRef: string | null;
  webhookSecretRef: string | null;
  cursor: string | null;
  status: string;
}

export interface SyncStore {
  flagEnabled: () => Promise<boolean>;
  getConnection: (id: string) => Promise<SyncConnection | null>;
  listConnections: (storeId?: string) => Promise<SyncConnection[]>;
  findConnectionByShop: (provider: Provider, identifier: string) => Promise<SyncConnection | null>;
  readSecret: (ref: string) => Promise<string | null>;
  loadMapped: (storeId: string, provider: Provider) => Promise<MappedProduct[]>;
  commitDiff: (connection: SyncConnection, diffSkus: CanonicalSku[], summary: SyncRunSummary, trigger: string) => Promise<void>;
  recordRun: (connection: SyncConnection, summary: SyncRunSummary, trigger: string, errors: SkuProblem[]) => Promise<void>;
  patchStock: (connection: SyncConnection, externalId: string, stock: number) => Promise<boolean>;
  patchStockByInventoryItem?: (connection: SyncConnection, inventoryItemId: string, stock: number) => Promise<boolean>;
  fetchShopify?: (connection: SyncConnection, token: string) => Promise<{ products: unknown[]; inventoryLevels: unknown[] }>;
  fetchSquare?: (connection: SyncConnection, token: string) => Promise<{ objects: unknown[]; inventoryCounts: unknown[] }>;
}

export interface HandlerResult {
  status: number;
  body: Record<string, unknown>;
}

const disabled = (): HandlerResult => ({ status: 409, body: { ok: false, code: "off", message: "Catalog sync isn't open yet." } });

export async function runCatalogSync(store: SyncStore, input: {
  connectionId: string;
  trigger: "manual" | "scheduled" | "webhook";
  dryRun?: boolean;
}): Promise<HandlerResult> {
  if (!(await store.flagEnabled())) return disabled();
  const connection = await store.getConnection(input.connectionId);
  if (!connection) return { status: 404, body: { ok: false, message: "That connection is gone." } };
  if (connection.provider === "csv") return { status: 400, body: { ok: false, message: "CSV uses the dry-run and commit actions." } };

  const token = connection.credentialRef ? await store.readSecret(connection.credentialRef) : null;
  if (!token) return { status: 400, body: { ok: false, message: "This connection has no vaulted credential." } };

  let incoming: CanonicalSku[] = [];
  let problems: SkuProblem[] = [];
  try {
    if (connection.provider === "shopify") {
      if (!store.fetchShopify) throw new Error("Shopify fetch is not configured");
      const catalog = await store.fetchShopify(connection, token);
      const normalized = normalizeShopifyCatalog({
        storeName: connection.storeName,
        products: catalog.products as never,
        inventoryLevels: catalog.inventoryLevels as never,
      });
      incoming = normalized.skus;
      problems = normalized.problems;
    } else {
      if (!store.fetchSquare) throw new Error("Square fetch is not configured");
      const catalog = await store.fetchSquare(connection, token);
      const normalized = normalizeSquareCatalog({
        storeName: connection.storeName,
        objects: catalog.objects as never,
        inventoryCounts: catalog.inventoryCounts as never,
      });
      incoming = normalized.skus;
      problems = normalized.problems;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "The shop system could not be read.";
    const summary = summarizeDiff(diffCatalog({ provider: connection.provider, existing: [], incoming: [], mode: "full" }), [{ externalId: null, message }], true);
    await store.recordRun(connection, summary, input.trigger, [{ externalId: null, line: null, message }]);
    return { status: 502, body: { ok: false, message } };
  }

  const existing = await store.loadMapped(connection.storeId, connection.provider);
  const diff = diffCatalog({ provider: connection.provider, existing, incoming, mode: "full" });
  const summary = summarizeDiff(diff, problems.map((p) => ({ externalId: p.externalId, message: p.message })), Boolean(input.dryRun));
  if (!input.dryRun) await store.commitDiff(connection, incoming, summary, input.trigger);
  else await store.recordRun(connection, summary, input.trigger, problems);
  return { status: 200, body: { ok: true, summary, preview: diff.entries.map((e) => ({ kind: e.kind, externalId: e.externalId, changed: e.changed })) } };
}

export async function runCsvAction(store: SyncStore, input: {
  connectionId: string;
  csv: string;
  commit: boolean;
}): Promise<HandlerResult> {
  if (!(await store.flagEnabled())) return disabled();
  const connection = await store.getConnection(input.connectionId);
  if (!connection) return { status: 404, body: { ok: false, message: "That connection is gone." } };
  const existing = await store.loadMapped(connection.storeId, "csv");
  const parsed = input.commit
    ? parseCatalogFile(input.csv, { storeName: connection.storeName, existingIds: new Set(existing.map((row) => row.externalId)) })
    : csvDryRun(input.csv, { storeName: connection.storeName, existingIds: new Set(existing.map((row) => row.externalId)) });
  const diff = diffCatalog({ provider: "csv", existing, incoming: parsed.rows, mode: "full" });
  const summary = summarizeDiff(diff, parsed.problems.map((p) => ({ externalId: p.externalId, message: p.message })), !input.commit);
  if (input.commit && parsed.problems.length === 0) await store.commitDiff(connection, parsed.rows, summary, "csv");
  else await store.recordRun(connection, summary, input.commit ? "csv" : "csv_preview", parsed.problems);
  return {
    status: parsed.problems.length && input.commit ? 400 : 200,
    body: {
      ok: parsed.problems.length === 0,
      dryRun: !input.commit,
      mapping: parsed.mapping,
      delimiter: parsed.delimiter === "\t" ? "tsv" : "csv",
      problems: parsed.problems,
      preview: parsed.preview,
      summary,
    },
  };
}

export async function handleShopifyWebhook(store: SyncStore, input: {
  rawBody: string;
  hmacHeader: string | null;
  topic: string | null;
  shopDomain: string | null;
}): Promise<HandlerResult> {
  if (!(await store.flagEnabled())) return { status: 200, body: { ok: true, ignored: true, reason: "off" } };
  const shop = (input.shopDomain ?? "").trim().toLowerCase();
  const connection = shop ? await store.findConnectionByShop("shopify", shop) : null;
  if (!connection) return { status: 200, body: { ok: true, ignored: true } };
  const secret = connection.webhookSecretRef ? await store.readSecret(connection.webhookSecretRef) : (connection.credentialRef ? await store.readSecret(connection.credentialRef) : null);
  if (!(await verifyShopifyHmac(input.rawBody, input.hmacHeader, secret))) {
    return { status: 401, body: { ok: false, code: "forbidden" } };
  }
  let payload: unknown = {};
  try { payload = JSON.parse(input.rawBody) as unknown; } catch {
    return { status: 400, body: { ok: false, message: "Bad request" } };
  }
  const topic = input.topic ?? "";
  if (topic === "inventory_levels/update") {
    const patch = shopifyInventoryPatch(payload);
    if (!patch) return { status: 400, body: { ok: false, message: "Bad request" } };
    const patched = store.patchStockByInventoryItem
      ? await store.patchStockByInventoryItem(connection, patch.inventoryItemId, patch.available)
      : false;
    return { status: 200, body: { ok: true, patched } };
  }
  const normalized = normalizeShopifyWebhook(connection.storeName, topic, payload);
  if (topic === "products/delete") {
    const id = normalized.skus[0]?.externalId;
    if (id) {
      const existing = await store.loadMapped(connection.storeId, "shopify");
      const current = existing.find((row) => row.externalId === id);
      if (current) {
        const archived: CanonicalSku = {
          externalId: current.externalId,
          title: current.title,
          description: current.description,
          priceCents: current.priceCents,
          stockQuantity: 0,
          weightGrams: current.weightGrams,
          lengthMm: current.lengthMm,
          widthMm: current.widthMm,
          heightMm: current.heightMm,
          bagFit: current.bagFit,
          availability: "archived",
          storeName: connection.storeName,
          imageUrl: current.imageUrl,
          barcode: current.barcode,
        };
        const diff = diffCatalog({ provider: "shopify", existing, incoming: [archived], mode: "incremental" });
        const summary = summarizeDiff(diff);
        await store.commitDiff(connection, [archived], summary, "webhook");
        return { status: 200, body: { ok: true, summary } };
      }
    }
    return { status: 200, body: { ok: true, ignored: true } };
  }
  const existing = await store.loadMapped(connection.storeId, "shopify");
  const diff = diffCatalog({ provider: "shopify", existing, incoming: normalized.skus, mode: "incremental" });
  const summary = summarizeDiff(diff, normalized.problems.map((p) => ({ externalId: p.externalId, message: p.message })));
  await store.commitDiff(connection, normalized.skus, summary, "webhook");
  return { status: 200, body: { ok: true, summary } };
}

export async function handleSquareWebhook(store: SyncStore, input: {
  rawBody: string;
  signatureHeader: string | null;
  notificationUrl: string;
}): Promise<HandlerResult> {
  if (!(await store.flagEnabled())) return { status: 200, body: { ok: true, ignored: true, reason: "off" } };
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(input.rawBody) as Record<string, unknown>; } catch {
    return { status: 400, body: { ok: false, message: "Bad request" } };
  }
  const merchant = String(payload.merchant_id ?? "");
  const connection = merchant ? await store.findConnectionByShop("square", merchant) : (await store.listConnections()).find((row) => row.provider === "square") ?? null;
  if (!connection) return { status: 200, body: { ok: true, ignored: true } };
  const secret = connection.webhookSecretRef ? await store.readSecret(connection.webhookSecretRef) : null;
  if (!(await verifySquareSignature(input.rawBody, input.signatureHeader, secret, input.notificationUrl))) {
    return { status: 401, body: { ok: false, code: "forbidden" } };
  }
  const type = String(payload.type ?? "");
  if (type.startsWith("inventory.")) {
    const patches = squareInventoryPatch(payload);
    let patched = 0;
    for (const patch of patches) {
      if (await store.patchStock(connection, patch.catalogObjectId, patch.quantity)) patched += 1;
    }
    return { status: 200, body: { ok: true, patched } };
  }
  if (type.startsWith("catalog.")) {
    const token = connection.credentialRef ? await store.readSecret(connection.credentialRef) : null;
    if (!token || !store.fetchSquare) return { status: 200, body: { ok: true, ignored: true } };
    const catalog = await store.fetchSquare(connection, token);
    const normalized = normalizeSquareCatalog({
      storeName: connection.storeName,
      objects: catalog.objects as never,
      inventoryCounts: catalog.inventoryCounts as never,
    });
    const existing = await store.loadMapped(connection.storeId, "square");
    const diff = diffCatalog({ provider: "square", existing, incoming: normalized.skus, mode: "full" });
    const summary = summarizeDiff(diff, normalized.problems.map((p) => ({ externalId: p.externalId, message: p.message })));
    await store.commitDiff(connection, normalized.skus, summary, "webhook");
    return { status: 200, body: { ok: true, summary } };
  }
  return { status: 200, body: { ok: true, ignored: true } };
}

export function memoryStore(seed?: {
  enabled?: boolean;
  connections?: SyncConnection[];
  mapped?: Record<string, MappedProduct[]>;
  secrets?: Record<string, string>;
}): SyncStore & { mapped: Record<string, MappedProduct[]>; runs: SyncRunSummary[] } {
  const connections = seed?.connections ?? [];
  const mapped = seed?.mapped ?? {};
  const secrets = seed?.secrets ?? {};
  const runs: SyncRunSummary[] = [];
  const key = (storeId: string, provider: Provider) => `${storeId}:${provider}`;
  return {
    mapped,
    runs,
    flagEnabled: async () => seed?.enabled !== false,
    getConnection: async (id) => connections.find((row) => row.id === id) ?? null,
    listConnections: async (storeId) => connections.filter((row) => !storeId || row.storeId === storeId),
    findConnectionByShop: async (provider, identifier) => connections.find((row) => row.provider === provider && row.storeIdentifier === identifier) ?? null,
    readSecret: async (ref) => secrets[ref] ?? null,
    loadMapped: async (storeId, provider) => mapped[key(storeId, provider)] ?? [],
    commitDiff: async (connection, skus, summary) => {
      const current = mapped[key(connection.storeId, connection.provider)] ?? [];
      const diff = diffCatalog({ provider: connection.provider, existing: current, incoming: skus, mode: summary.mode });
      mapped[key(connection.storeId, connection.provider)] = applyDiff(current, diff);
      runs.push(summary);
    },
    recordRun: async (_connection, summary) => { runs.push(summary); },
    patchStock: async (connection, externalId, stock) => {
      const rows = mapped[key(connection.storeId, connection.provider)] ?? [];
      const row = rows.find((item) => item.externalId === externalId);
      if (!row) return false;
      row.stockQuantity = stock;
      row.availability = stock === 0 ? "out_of_stock" : "available";
      return true;
    },
  };
}
