import { bagFitOf, toMillimeters } from "./bagFit.ts";
import {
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

export interface ColumnMap {
  id: number;
  title: number;
  price: number;
  description: number;
  stock: number;
  image: number;
  barcode: number;
  weight: number;
  weightUnit: number;
  length: number;
  width: number;
  height: number;
  dimUnit: number;
  bagFit: number;
  category: number;
}

export interface CsvPreviewRow {
  line: number;
  sku: CanonicalSku | null;
  action: "create" | "update" | "skip";
}

export interface CsvParseResult {
  delimiter: "," | "\t";
  columns: ColumnMap;
  mapping: Record<string, string | null>;
  rows: CanonicalSku[];
  problems: SkuProblem[];
  preview: CsvPreviewRow[];
}

const ALIASES: Record<keyof ColumnMap, readonly string[]> = {
  id: ["id", "sku", "variant sku", "product id", "item id", "external id", "external_id", "barcode"],
  title: ["name", "title", "product", "product name", "item", "item name"],
  price: ["price", "variant price", "unit price", "retail price", "price cents", "price_cents"],
  description: ["description", "body html", "body (html)", "details", "desc"],
  stock: ["stock", "quantity", "qty", "variant inventory qty", "inventory", "on hand", "stock quantity"],
  image: ["image", "image src", "image url", "photo", "picture"],
  barcode: ["barcode", "upc", "ean", "gtin"],
  weight: ["weight", "weight grams", "grams", "weight_grams"],
  weightUnit: ["weight unit", "weight_unit", "unit"],
  length: ["length", "length mm", "depth"],
  width: ["width"],
  height: ["height"],
  dimUnit: ["dimension unit", "dim unit", "size unit", "dimensions unit"],
  bagFit: ["bag fit", "bag_fit", "bagfit", "size category"],
  category: ["category", "product type", "type", "department", "product category"],
};

const normalizeHeader = (value: string): string => value.toLowerCase().replace(/[_-]+/g, " ").replace(/[^a-z0-9 ()]/g, "").replace(/\s+/g, " ").trim();

export function detectDelimiter(headerLine: string): "," | "\t" {
  const tabs = (headerLine.match(/\t/g) ?? []).length;
  const commas = (headerLine.match(/,/g) ?? []).length;
  return tabs > commas ? "\t" : ",";
}

/** Splits CSV or TSV. Quoted cells can hold the delimiter, quotes, and line breaks. */
export function readDelimited(text: string, delimiter: "," | "\t"): { line: number; cells: string[] }[] {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, start = 1;
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells: cells.map((c) => c.trim()) });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i]!;
    if (c === "\n") line += 1;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false;
    } else if (c === '"' && cell.trim() === "") { cell = ""; quoted = true; }
    else if (c === delimiter) { cells.push(cell); cell = ""; }
    else if (c === "\n") { endRow(); start = line; }
    else cell += c;
  }
  endRow();
  return rows;
}

export function mapColumns(headers: readonly string[]): { columns: ColumnMap; mapping: Record<string, string | null> } {
  const normalized = headers.map(normalizeHeader);
  const columns = {} as ColumnMap;
  const mapping: Record<string, string | null> = {};
  for (const key of Object.keys(ALIASES) as (keyof ColumnMap)[]) {
    const found = ALIASES[key].map((alias) => normalized.findIndex((h) => h === alias)).find((i) => i >= 0);
    columns[key] = found ?? -1;
    mapping[key] = found != null && found >= 0 ? headers[found] ?? null : null;
  }
  return { columns, mapping };
}

const cell = (cells: readonly string[], index: number): string => (index >= 0 ? cells[index] ?? "" : "");

const BAGS = new Set(["envelope", "small", "medium", "large", "oversized"]);

function weightGramsOf(raw: string, unit: string): number | null {
  if (!raw) return null;
  const n = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  const u = (unit || "g").toLowerCase();
  if (u === "kg" || u.startsWith("kilo")) return Math.round(n * 1000);
  if (u === "lb" || u === "lbs" || u.startsWith("pound")) return Math.round(n * 453.59237);
  if (u === "oz" || u.startsWith("ounce")) return Math.round(n * 28.349523125);
  return Math.round(n);
}

export interface ParseCatalogOptions {
  storeName: string;
  existingIds?: ReadonlySet<string>;
}

/**
 * Tolerant CSV/TSV reader with column auto-mapping, a validation report, and
 * a dry-run preview. Nothing is written here.
 */
export function parseCatalogFile(text: string, options: ParseCatalogOptions): CsvParseResult {
  const emptyMap = mapColumns([]);
  const storeName = textStoreName(options.storeName);
  if (!text.trim()) {
    return { delimiter: ",", columns: emptyMap.columns, mapping: emptyMap.mapping, rows: [], problems: [{ externalId: null, line: 1, message: "This file is empty." }], preview: [] };
  }
  const firstLine = text.replace(/^\uFEFF/, "").split(/\r\n?|\n/, 1)[0] ?? "";
  const delimiter = detectDelimiter(firstLine);
  const table = readDelimited(text, delimiter);
  const [head, ...lines] = table;
  if (!head) {
    return { delimiter, columns: emptyMap.columns, mapping: emptyMap.mapping, rows: [], problems: [{ externalId: null, line: 1, message: "This file is empty." }], preview: [] };
  }
  const { columns, mapping } = mapColumns(head.cells);
  const problems: SkuProblem[] = [];
  if (!storeName) problems.push({ externalId: null, line: null, message: "The store name must be plain text, with no logo." });
  const missing = (["title", "price"] as const).filter((key) => columns[key] < 0);
  if (missing.length > 0) {
    problems.push({ externalId: null, line: head.line, message: `Add a column called ${missing.join(" and one called ")}.` });
    return { delimiter, columns, mapping, rows: [], problems, preview: [] };
  }

  const rows: CanonicalSku[] = [];
  const preview: CsvPreviewRow[] = [];
  const seen = new Map<string, number>();
  for (const { line, cells } of lines) {
    const title = clip(plainText(cell(cells, columns.title)), 120);
    const priceRaw = cell(cells, columns.price);
    const priceCents = columns.price >= 0 && mapping.price && /cents/i.test(mapping.price) && /^\d+$/.test(priceRaw)
      ? Number(priceRaw)
      : priceToCents(priceRaw);
    const stockRaw = cell(cells, columns.stock);
    const stockQuantity = stockRaw === "" ? null : /^-?\d+$/.test(stockRaw) ? clampStock(Number(stockRaw)) : null;
    const image = cell(cells, columns.image);
    const id = cell(cells, columns.id) || title.toLowerCase();
    const say = (message: string) => problems.push({ externalId: id || null, line, message });

    if (!storeName) {
      preview.push({ line, sku: null, action: "skip" });
      continue;
    }
    if (title.length < 2) { say("The name is missing."); preview.push({ line, sku: null, action: "skip" }); continue; }
    if (title.length > 120) { say("The name is longer than 120 letters."); preview.push({ line, sku: null, action: "skip" }); continue; }
    const refused = refusedInFeed(title, cell(cells, columns.category));
    if (refused) { say(refused); preview.push({ line, sku: null, action: "skip" }); continue; }
    if (priceCents == null) { say(priceRaw ? `"${priceRaw}" isn't a price. Use a number, like 12.50.` : `${title} has no price.`); preview.push({ line, sku: null, action: "skip" }); continue; }
    if (priceCents < 1 || priceCents > 1_000_000) { say(`${title} needs a price from $0.01 to $10,000.`); preview.push({ line, sku: null, action: "skip" }); continue; }
    if (stockRaw && !/^-?\d+$/.test(stockRaw)) { say(`"${stockRaw}" isn't a count. Use a whole number, or leave it empty.`); preview.push({ line, sku: null, action: "skip" }); continue; }
    if (image && !isHttpsUrl(image)) { say(`${title}'s photo needs a link that starts with https://.`); preview.push({ line, sku: null, action: "skip" }); continue; }
    if (id.length > 120) { say(`${title}'s id is longer than 120 letters.`); preview.push({ line, sku: null, action: "skip" }); continue; }
    if (seen.has(id)) { say(`${title} has the same id as line ${seen.get(id)}.`); preview.push({ line, sku: null, action: "skip" }); continue; }

    const weightGrams = weightGramsOf(cell(cells, columns.weight), cell(cells, columns.weightUnit));
    const dimUnit = cell(cells, columns.dimUnit) || "cm";
    const lengthMm = toMillimeters(cell(cells, columns.length), dimUnit);
    const widthMm = toMillimeters(cell(cells, columns.width), dimUnit);
    const heightMm = toMillimeters(cell(cells, columns.height), dimUnit);
    const namedFit = cell(cells, columns.bagFit).toLowerCase();
    const bagFit = BAGS.has(namedFit) ? namedFit as CanonicalSku["bagFit"] : bagFitOf({ weightGrams, lengthMm, widthMm, heightMm });
    const barcodeRaw = cell(cells, columns.barcode);
    const sku: CanonicalSku = {
      externalId: id,
      title,
      description: clip(plainText(cell(cells, columns.description)), 1000) || null,
      priceCents,
      stockQuantity,
      weightGrams,
      lengthMm,
      widthMm,
      heightMm,
      bagFit,
      availability: availabilityOf(stockQuantity, false),
      storeName,
      imageUrl: image && image.length <= 500 ? image : null,
      barcode: barcodeRaw && /^[0-9A-Za-z._-]{4,64}$/.test(barcodeRaw) ? barcodeRaw : null,
    };
    seen.set(id, line);
    rows.push(sku);
    preview.push({ line, sku, action: options.existingIds?.has(id) ? "update" : "create" });
  }
  if (rows.length === 0 && problems.length === 0) problems.push({ externalId: null, line: head.line, message: "There are no products in this file." });
  return { delimiter, columns, mapping, rows, problems, preview };
}

export function csvDryRun(text: string, options: ParseCatalogOptions): CsvParseResult {
  return parseCatalogFile(text, options);
}
