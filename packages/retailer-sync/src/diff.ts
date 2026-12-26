import type { Availability, CanonicalSku, Provider } from "./schema.ts";

export interface MappedProduct {
  externalId: string;
  productId: string | null;
  title: string;
  description: string | null;
  priceCents: number;
  stockQuantity: number | null;
  availability: Availability;
  bagFit: CanonicalSku["bagFit"];
  weightGrams: number | null;
  lengthMm: number | null;
  widthMm: number | null;
  heightMm: number | null;
  imageUrl: string | null;
  barcode: string | null;
}

export type DiffKind = "create" | "update" | "unchanged" | "archive" | "out_of_stock";

export interface DiffEntry {
  kind: DiffKind;
  externalId: string;
  productId: string | null;
  incoming: CanonicalSku | null;
  existing: MappedProduct | null;
  changed: string[];
}

export interface CatalogDiff {
  provider: Provider;
  mode: "full" | "incremental";
  entries: DiffEntry[];
  creates: DiffEntry[];
  updates: DiffEntry[];
  unchanged: DiffEntry[];
  archives: DiffEntry[];
  outOfStock: DiffEntry[];
}

const FIELDS: (keyof MappedProduct)[] = [
  "title", "description", "priceCents", "stockQuantity", "availability", "bagFit",
  "weightGrams", "lengthMm", "widthMm", "heightMm", "imageUrl", "barcode",
];

export function mappedFromSku(sku: CanonicalSku, productId: string | null = null): MappedProduct {
  return {
    externalId: sku.externalId,
    productId,
    title: sku.title,
    description: sku.description,
    priceCents: sku.priceCents,
    stockQuantity: sku.stockQuantity,
    availability: sku.availability,
    bagFit: sku.bagFit,
    weightGrams: sku.weightGrams,
    lengthMm: sku.lengthMm,
    widthMm: sku.widthMm,
    heightMm: sku.heightMm,
    imageUrl: sku.imageUrl,
    barcode: sku.barcode,
  };
}

function changedFields(existing: MappedProduct, incoming: CanonicalSku): string[] {
  const next = mappedFromSku(incoming, existing.productId);
  return FIELDS.filter((field) => existing[field] !== next[field]).map(String);
}

function kindOf(existing: MappedProduct | undefined, incoming: CanonicalSku, changed: string[]): DiffKind {
  if (!existing) return "create";
  if (incoming.availability === "archived" && existing.availability !== "archived") return "archive";
  if (incoming.availability === "out_of_stock" && existing.availability !== "out_of_stock" && changed.every((f) => f === "stockQuantity" || f === "availability")) {
    return "out_of_stock";
  }
  if (changed.length === 0) return "unchanged";
  if (incoming.availability === "archived") return "archive";
  if (incoming.availability === "out_of_stock" && changed.includes("availability")) return "out_of_stock";
  return "update";
}

/**
 * Idempotent catalog diff. A second run with the same incoming SKUs reports
 * every row unchanged. Full sync archives mapped ids that the feed omitted.
 * Incremental webhook runs leave unseen ids alone.
 */
export function diffCatalog(input: {
  provider: Provider;
  existing: readonly MappedProduct[];
  incoming: readonly CanonicalSku[];
  mode?: "full" | "incremental";
}): CatalogDiff {
  const mode = input.mode ?? "full";
  const byId = new Map(input.existing.map((row) => [row.externalId, row]));
  const seen = new Set<string>();
  const entries: DiffEntry[] = [];

  for (const sku of input.incoming) {
    if (seen.has(sku.externalId)) continue;
    seen.add(sku.externalId);
    const existing = byId.get(sku.externalId);
    const changed = existing ? changedFields(existing, sku) : ["created"];
    const kind = kindOf(existing, sku, changed);
    entries.push({
      kind,
      externalId: sku.externalId,
      productId: existing?.productId ?? null,
      incoming: sku,
      existing: existing ?? null,
      changed: kind === "unchanged" ? [] : changed,
    });
  }

  if (mode === "full") {
    for (const existing of input.existing) {
      if (seen.has(existing.externalId)) continue;
      if (existing.availability === "archived") {
        entries.push({
          kind: "unchanged",
          externalId: existing.externalId,
          productId: existing.productId,
          incoming: null,
          existing,
          changed: [],
        });
        continue;
      }
      entries.push({
        kind: "archive",
        externalId: existing.externalId,
        productId: existing.productId,
        incoming: null,
        existing,
        changed: ["availability"],
      });
    }
  }

  return {
    provider: input.provider,
    mode,
    entries,
    creates: entries.filter((e) => e.kind === "create"),
    updates: entries.filter((e) => e.kind === "update"),
    unchanged: entries.filter((e) => e.kind === "unchanged"),
    archives: entries.filter((e) => e.kind === "archive"),
    outOfStock: entries.filter((e) => e.kind === "out_of_stock"),
  };
}

export interface SyncRunSummary {
  provider: Provider;
  mode: "full" | "incremental";
  dryRun: boolean;
  created: number;
  updated: number;
  unchanged: number;
  archived: number;
  outOfStock: number;
  errors: { externalId: string | null; message: string }[];
  writes: number;
}

export function summarizeDiff(diff: CatalogDiff, errors: SyncRunSummary["errors"] = [], dryRun = false): SyncRunSummary {
  const created = diff.creates.length;
  const updated = diff.updates.length;
  const archived = diff.archives.length;
  const outOfStock = diff.outOfStock.length;
  return {
    provider: diff.provider,
    mode: diff.mode,
    dryRun,
    created,
    updated,
    unchanged: diff.unchanged.length,
    archived,
    outOfStock,
    errors,
    writes: dryRun ? 0 : created + updated + archived + outOfStock,
  };
}

/** Applies a diff in memory. Used by tests and by the dry-run preview. */
export function applyDiff(existing: readonly MappedProduct[], diff: CatalogDiff): MappedProduct[] {
  const next = new Map(existing.map((row) => [row.externalId, { ...row }]));
  for (const entry of diff.entries) {
    if (entry.kind === "unchanged") continue;
    if (entry.kind === "archive") {
      const current = next.get(entry.externalId);
      if (current) next.set(entry.externalId, { ...current, availability: "archived", stockQuantity: 0 });
      continue;
    }
    if (!entry.incoming) continue;
    next.set(entry.externalId, mappedFromSku(entry.incoming, entry.productId ?? next.get(entry.externalId)?.productId ?? null));
  }
  return [...next.values()];
}
