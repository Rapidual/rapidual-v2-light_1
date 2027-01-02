import { isLaundryCare, NO_LAUNDRY_CARE } from "./laundryCare.ts";

/**
 * Reads a store's product file. Takes a simple sheet (name, price, and an id),
 * or the file Shopify exports. The rules match the products table in migration
 * 0053, so a row that passes here is one the server will take.
 */
export interface CatalogRow { external_id: string; name: string; description: string | null; price_cents: number; /** Null leaves a file's product as it is. "" takes the photo off. */ image_url: string | null; stock: number | null; /** Present when the file has its own barcode column. */ barcode?: string | null }
export interface CatalogProblem { line: number; message: string }
export interface CatalogFile { rows: CatalogRow[]; problems: CatalogProblem[] }

const COLUMNS = {
  id: ["id", "sku", "variant sku", "product id", "item id", "barcode"],
  name: ["name", "title", "product", "product name", "item", "item name"],
  price: ["price", "variant price", "unit price", "retail price"],
  description: ["description", "body (html)", "body html", "details"],
  image: ["image", "image src", "image url", "photo", "picture"],
  stock: ["stock", "quantity", "qty", "variant inventory qty", "inventory", "on hand"],
  handle: ["handle", "url handle"],
  option: ["option1 value"],
  barcode: ["barcode", "upc", "ean", "gtin", "variant barcode"],
} as const;
const BARCODE = /^[0-9A-Za-z._-]{4,64}$/;
type Column = keyof typeof COLUMNS;

/** Splits CSV into rows, with the line each one starts on. Quoted cells can hold commas, quotes, and line breaks. */
export function readCsv(text: string): { line: number; cells: string[] }[] {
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
    else if (c === ",") { cells.push(cell); cell = ""; }
    else if (c === "\n") { endRow(); start = line; }
    else cell += c;
  }
  endRow();
  return rows;
}

/** "$1,299.50" to 129950. Null for anything that isn't a plain price. */
export function priceCents(typed: string): number | null {
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(typed.trim());
  if (!m) return null;
  return Number(m[1]!.replace(/,/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#39": "'", apos: "'" };
/** Words only. A shop's page markup is dropped, never shown. */
const plain = (html: string) => html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&(#39|[a-z]+);/gi, (all, name: string) => NAMED[name.toLowerCase()] ?? all).replace(/\s+/g, " ").trim();

export function readCatalog(text: string): CatalogFile {
  const [head, ...lines] = readCsv(text);
  if (!head) return { rows: [], problems: [{ line: 1, message: "This file is empty." }] };
  const at = Object.fromEntries((Object.keys(COLUMNS) as Column[]).map((key) => {
    const found = COLUMNS[key].map((name) => head.cells.findIndex((h) => h.toLowerCase() === name)).find((i) => i >= 0);
    return [key, found ?? -1];
  })) as Record<Column, number>;
  const missing = (["name", "price"] as const).filter((key) => at[key] < 0);
  if (missing.length > 0) return { rows: [], problems: [{ line: head.line, message: `Add a column called ${missing.join(" and one called ")}.` }] };

  const rows: CatalogRow[] = [];
  const problems: CatalogProblem[] = [];
  const seen = new Map<string, number>();
  let parent = { handle: "", name: "", description: "", image: "" };
  for (const { line, cells } of lines) {
    const get = (key: Column) => (at[key] >= 0 ? cells[at[key]] ?? "" : "");
    const handle = get("handle");
    // Shopify puts a product's name on its first line only. The lines under it are sizes and extra photos.
    const under = handle !== "" && handle === parent.handle && get("name") === "";
    if (!under) parent = { handle, name: get("name"), description: get("description"), image: get("image") };
    if (under && !get("price")) continue;
    // Shopify's word for a product with only one kind.
    const option = handle && get("option") !== "Default Title" ? get("option") : "";
    const name = parent.name + (option ? `, ${option}` : "");
    const say = (message: string) => problems.push({ line, message });

    const price = priceCents(get("price"));
    const stock = get("stock");
    const image = get("image") || parent.image;
    const id = get("id") || (handle ? [handle, option].filter(Boolean).join("/") : name.toLowerCase());
    const barcode = get("barcode");
    if (name.length < 2) say("The name is missing.");
    else if (name.length > 120) say("The name is longer than 120 letters.");
    else if (isLaundryCare(name)) say(`${name}: ${NO_LAUNDRY_CARE}`);
    else if (price === null) say(get("price") ? `"${get("price")}" isn't a price. Use a number, like 12.50.` : `${name} has no price.`);
    else if (price < 1 || price > 1_000_000) say(`${name} needs a price from $0.01 to $10,000.`);
    else if (stock && !/^-?\d+$/.test(stock)) say(`"${stock}" isn't a count. Use a whole number, or leave it empty.`);
    else if (image && !/^https:\/\/\S+$/.test(image)) say(`${name}'s photo needs a link that starts with https://.`);
    else if (id.length > 120) say(`${name}'s id is longer than 120 letters.`);
    else if (seen.has(id)) say(`${name} has the same id as line ${seen.get(id)}.`);
    else if (barcode && !BARCODE.test(barcode)) say(`${name}'s barcode isn't valid.`);
    else if (barcode && seen.has(`barcode:${barcode}`)) say(`${name} has the same barcode as line ${seen.get(`barcode:${barcode}`)}.`);
    else {
      seen.set(id, line);
      if (barcode) seen.set(`barcode:${barcode}`, line);
      rows.push({
        external_id: id, name, description: plain(parent.description).slice(0, 1000) || null, price_cents: price,
        image_url: image && image.length <= 500 ? image : null,
        // Shops sell past zero sometimes. That's sold out here.
        stock: stock ? Math.min(100_000, Math.max(0, Number(stock))) : null,
        barcode: barcode || null,
      });
    }
  }
  if (rows.length === 0 && problems.length === 0) problems.push({ line: head.line, message: "There are no products in this file." });
  return { rows, problems };
}

/** The server takes 500 at a time. */
export function inBatches<T>(items: readonly T[], size = 500): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}
