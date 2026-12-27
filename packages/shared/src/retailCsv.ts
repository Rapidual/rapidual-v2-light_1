import { priceCents, readCsv, type CatalogProblem } from "./catalogCsv.ts";

/**
 * Same-Day Stores files: a retailer's items, and its branches. The items file can be our template or
 * the product feed an affiliate network exports, which uses Google's column names. The rules match
 * migration 0120, so a row that passes here is one the server will take.
 */
export interface RetailItemRow { sku: string; name: string; detail: string | null; category: string; price_cents: number; product_url: string; max_qty: number; /** A link to its photo, or the photo's file name. */ image: string | null; /** The file's whole category, "Home > Kitchen > Mugs". */ path: string | null; weight_lb: number | null }
export interface RetailItemFile { rows: RetailItemRow[]; problems: CatalogProblem[]; /** Left out because it costs more than one order can hold. */ tooMuch: number }
export interface BranchHours { weekday: number; opens: string; closes: string }
export interface BranchRow { chain: string; line1: string; city: string; zip: string; phone: string | null; lat: number | null; lng: number | null; /** How we know where it is: both, map, address, or store. */ placed: string | null; hours: BranchHours[]; /** Where the driver goes inside. */ pickup: string | null; source: string | null }
export interface BranchFile { rows: BranchRow[]; problems: CatalogProblem[] }

/** Our own names first, then what Google's feeds and the affiliate networks call the same thing. An underscore reads as a space. */
const ITEM = {
  sku: ["sku", "id", "item id", "product id", "unique merchant sku", "merchant product id", "sku number", "mpn", "gtin"],
  name: ["name", "title", "product name", "item name"],
  sale: ["sale price"],
  price: ["price", "current price", "search price", "retail price"],
  url: ["url", "link", "product url", "buy url", "merchant deep link"],
  image: ["image", "photo", "image link", "image url", "product image url", "merchant image url"],
  category: ["category", "aisle", "product type", "google product category", "primary category", "merchant category"],
  detail: ["detail", "size", "color", "shade"],
  max: ["max", "max qty", "limit"],
  weight: ["weight", "weight lb", "shipping weight"],
} as const;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
const BRANCH = { chain: ["retailer", "chain", "store"], line1: ["address", "street", "line1"], city: ["city"], zip: ["zip", "postal code"], phone: ["phone"], lat: ["lat", "latitude"], lng: ["lng", "longitude"], placed: ["placed"], source: ["source", "store page", "url"], pickup: ["pickup", "pickup notes"] } as const;

/** Prices in these feeds come as "12.99 USD". */
const cents = (typed: string): number | null => priceCents(typed.replace(/\s*USD$/i, "").replace(/^USD\s*/i, ""));
function find<K extends string>(head: readonly string[], columns: Record<K, readonly string[]>): Record<K, number> {
  const names = head.map((h) => h.toLowerCase().replace(/_/g, " ").trim());
  return Object.fromEntries(Object.entries<readonly string[]>(columns).map(([key, wanted]) => [key, wanted.map((w) => names.indexOf(w)).find((i) => i >= 0) ?? -1])) as Record<K, number>;
}

export function readRetailItems(text: string, capCents = 25_000): RetailItemFile {
  const [head, ...lines] = readCsv(text);
  if (!head) return { rows: [], problems: [{ line: 1, message: "This file is empty." }], tooMuch: 0 };
  const at = find(head.cells, ITEM);
  const missing = (["sku", "name", "price", "url"] as const).filter((k) => at[k] < 0);
  if (missing.length > 0) return { rows: [], problems: [{ line: head.line, message: `Add a column called ${missing.join(" and one called ")}.` }], tooMuch: 0 };
  const rows: RetailItemRow[] = [], problems: CatalogProblem[] = [], seen = new Map<string, number>();
  let tooMuch = 0;
  for (const { line, cells } of lines) {
    const get = (k: keyof typeof ITEM) => (at[k] >= 0 ? cells[at[k]] ?? "" : "");
    const say = (message: string) => problems.push({ line, message });
    const sku = get("sku"), name = get("name"), url = get("url"), image = get("image"), max = get("max"), price = cents(get("sale") || get("price"));
    if (!sku || sku.length > 60) say(sku ? `${name}'s SKU is longer than 60 letters.` : "The SKU is missing.");
    else if (seen.has(sku)) say(`${name || sku} has the same SKU as line ${seen.get(sku)}.`);
    else if (name.length < 2) say("The name is missing.");
    else if (name.length > 120) say(`${name.slice(0, 40)}… is longer than 120 letters.`);
    else if (price === null) say(`${name} needs a price, like 12.50.`);
    else if (price < 50) say(`${name} needs to cost at least $0.50.`);
    else if (!/^https:\/\/\S+$/.test(url) || url.length > 500) say(`${name} needs a link to its page that starts with https://.`);
    else if (/^http:/i.test(image)) say(`${name}'s photo needs a link that starts with https://.`);
    else if (max && !/^([1-9]|1[0-2])$/.test(max)) say(`${name}'s limit needs to be 1 to 12.`);
    else {
      seen.set(sku, line);
      if (price > capCents) { tooMuch += 1; continue; }
      // A feed's category is a path. The last part is the aisle.
      const aisle = (get("category").split(">").pop() ?? "").trim().slice(0, 40).trim();
      rows.push({ sku, name, detail: get("detail").slice(0, 80).trim() || null, category: aisle.length >= 2 ? aisle : "Popular", price_cents: price, product_url: url, max_qty: max ? Number(max) : 4, image: image || null, path: get("category") || null, weight_lb: pounds(get("weight")) });
    }
  }
  if (rows.length === 0 && problems.length === 0) problems.push({ line: head.line, message: tooMuch > 0 ? "Everything in this file costs too much for one order." : "There are no items in this file." });
  return { rows, problems, tooMuch };
}

/** "3.5 lb", "56 oz", "1.6 kg", or a bare number of pounds. Null when it doesn't say. */
export function pounds(typed: string): number | null {
  const m = /^([\d.]+)\s*(lbs?|pounds?|oz|ounces?|kg|g)?\.?$/i.exec(typed.trim()), n = Number(m?.[1]);
  if (!m || !Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? "lb").toLowerCase(), each = unit.startsWith("o") ? 1 / 16 : unit === "kg" ? 2.2046 : unit === "g" ? 0.0022046 : 1;
  return Math.round(n * each * 100) / 100;
}

/** "8:00-22:00", "8-22", or "closed". Undefined when it's none of those. */
export function readHours(typed: string): { opens: string; closes: string } | null | undefined {
  if (/^closed$/i.test(typed.trim())) return null;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?$/.exec(typed.trim());
  if (!m) return undefined;
  const at = (h: string, min = "00") => (Number(h) < 24 && Number(min) < 60 ? `${h.padStart(2, "0")}:${min}` : Number(h) === 24 && min === "00" ? "23:59" : null);
  const opens = at(m[1]!, m[2]), closes = at(m[3]!, m[4]);
  return opens && closes && opens < closes ? { opens, closes } : undefined;
}

export function readBranches(text: string, chains: readonly string[]): BranchFile {
  const [head, ...lines] = readCsv(text);
  if (!head) return { rows: [], problems: [{ line: 1, message: "This file is empty." }] };
  const at = find(head.cells, BRANCH), names = head.cells.map((h) => h.toLowerCase().trim().slice(0, 3)), day = DAYS.map((d) => names.indexOf(d));
  const missing = (["chain", "line1", "city", "zip"] as const).filter((k) => at[k] < 0).map((k) => (k === "chain" ? "retailer" : k === "line1" ? "address" : k));
  if (missing.length > 0 || day.every((d) => d < 0)) return { rows: [], problems: [{ line: head.line, message: missing.length > 0 ? `Add a column called ${missing.join(" and one called ")}.` : "Add a column for each day's hours, sun to sat." }] };
  const rows: BranchRow[] = [], problems: CatalogProblem[] = [];
  for (const { line, cells } of lines) {
    const get = (k: keyof typeof BRANCH) => (at[k] >= 0 ? cells[at[k]] ?? "" : "");
    const say = (message: string) => problems.push({ line, message });
    const chain = get("chain").toLowerCase(), line1 = get("line1"), phone = get("phone").replace(/\D/g, "").slice(-10), lat = get("lat") ? Number(get("lat")) : null, lng = get("lng") ? Number(get("lng")) : null;
    const typed = day.map((i, weekday) => ({ weekday, typed: i >= 0 ? cells[i] ?? "" : "" })).filter((d) => d.typed !== "");
    const wrong = typed.find((d) => readHours(d.typed) === undefined);
    const hours = typed.flatMap((d) => { const h = readHours(d.typed); return h ? [{ weekday: d.weekday, ...h }] : []; });
    if (!chains.includes(chain)) say(`"${chain}" isn't one of our retailers. Use ${chains.join(", ")}.`);
    else if (line1.length < 4 || !get("city")) say("The address or city is missing.");
    else if (!/^\d{5}$/.test(get("zip"))) say(`${line1} needs a 5-digit ZIP.`);
    else if (wrong) say(`"${wrong.typed}" isn't hours. Use 8:00-22:00, or closed.`);
    else if ((lat === null) !== (lng === null) || (lat !== null && !(lat > 32 && lat < 35)) || (lng !== null && !(lng > -119 && lng < -116))) say(`${line1}'s place on the map isn't in Southern California.`);
    else rows.push({ chain, line1, city: get("city"), zip: get("zip"), phone: phone.length === 10 ? phone : null, lat, lng, placed: lat !== null && /^(both|map|address|store)$/.test(get("placed")) ? get("placed") : null, hours, pickup: get("pickup").slice(0, 300) || null, source: /^https:\/\/\S+$/.test(get("source")) ? get("source") : null });
  }
  if (rows.length === 0 && problems.length === 0) problems.push({ line: head.line, message: "There are no branches in this file." });
  return { rows, problems };
}
