#!/usr/bin/env node
/**
 * Validate and, after #227/#228 deploy, upload the six launch logos and starter catalogs.
 *
 *   node scripts/same-day-upload-assets.mjs --logos-dir /path/to/logos
 *   node scripts/same-day-upload-assets.mjs --logos-dir /path/to/logos --dry-run --check-live
 *   node scripts/same-day-upload-assets.mjs --logos-dir /path/to/logos --apply
 *
 * Default is --dry-run. --apply signs in with the publishable key and an admin's own
 * email and password. It never uses the service role key.
 *
 * Env for --apply:
 *   SUPABASE_URL or EXPO_PUBLIC_SUPABASE_URL
 *   SUPABASE_PUBLISHABLE_KEY or EXPO_PUBLIC_SUPABASE_ANON_KEY
 *   SAME_DAY_ADMIN_EMAIL
 *   SAME_DAY_ADMIN_PASSWORD
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "..");
export const DEFAULT_CATALOGS = join(ROOT, "docs/same-day/starter-catalogs");
export const LOGO_RIGHTS = "Founder approved for TestFlight, December 26, 2026";
export const LOGO_PATH = /^logos\/[a-z0-9_-]+[.](png|jpg|webp)$/;
export const CHAINS = [
  { id: "target", name: "Target", file: "target.png" },
  { id: "cvs", name: "CVS", file: "cvs.png" },
  { id: "sephora", name: "Sephora", file: "sephora.png" },
  { id: "best_buy", name: "Best Buy", file: "best-buy.png" },
  { id: "home_depot", name: "The Home Depot", file: "home-depot.png" },
  { id: "dicks", name: "Dick's Sporting Goods", file: "dicks.png" },
];
/** Ready, and not in the launch. Checked or loaded only when asked for: --only walmart,costco */
export const MORE_CHAINS = [
  { id: "walmart", name: "Walmart", file: "walmart.png" },
  { id: "costco", name: "Costco", file: "costco.png" },
  { id: "walgreens", name: "Walgreens", file: "walgreens.png" },
  { id: "ulta", name: "Ulta Beauty", file: "ulta.png" },
  { id: "lowes", name: "Lowe's", file: "lowes.png" },
];
/** The launch pack uses logos/<chain id>-1.png. The older short names still work. */
export const LOGO_PACK = join(ROOT, "docs/same-day/logos");
export function logoFileName(chain, logosDir, version = 1) {
  const pack = `${chain.id}-${version}.png`;
  if (logosDir && existsSync(join(logosDir, pack))) return pack;
  if (chain.file && logosDir && existsSync(join(logosDir, chain.file))) return chain.file;
  return pack;
}
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MOST_BYTES = 5 * 1024 * 1024;
const WARN_BYTES = 200 * 1024;
const PHOTO_LEAST = 300;
const PHOTO_MOST_RATIO = 3;

export function parseArgs(argv) {
  const out = {
    logosDir: "",
    catalogsDir: DEFAULT_CATALOGS,
    dryRun: true,
    apply: false,
    checkLive: false,
    version: 1,
    chains: CHAINS,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--dry-run") { out.dryRun = true; out.apply = false; }
    else if (arg === "--apply") { out.apply = true; out.dryRun = false; }
    else if (arg === "--check-live") out.checkLive = true;
    else if (arg === "--logos-dir") out.logosDir = argv[++i] ?? "";
    else if (arg === "--catalogs-dir") out.catalogsDir = argv[++i] ?? "";
    else if (arg === "--only") {
      const ids = (argv[++i] ?? "").split(",").filter(Boolean), all = [...CHAINS, ...MORE_CHAINS];
      const wrong = ids.find((id) => !all.some((c) => c.id === id));
      if (wrong || ids.length === 0) throw new Error(`--only needs stores from: ${all.map((c) => c.id).join(", ")}`);
      out.chains = all.filter((c) => ids.includes(c.id));
    }
    else if (arg === "--version") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1) throw new Error("--version needs a whole number, 1 or more");
      out.version = n;
    } else throw new Error(`unknown argument: ${arg}`);
  }
  return out;
}

export function usage() {
  return `usage: node scripts/same-day-upload-assets.mjs --logos-dir <folder> [options]

  --logos-dir <folder>       folder with <chain id>-1.png, like sephora-1.png. Short names like target.png still work
  --catalogs-dir <folder>    default docs/same-day/starter-catalogs
  --only <ids>               these stores instead of the six at launch, like walmart,costco,walgreens,ulta,lowes
  --dry-run                  validate only (default)
  --apply                    sign in as an admin and upload; needs the env vars in the script header
  --check-live               also ask each product page and photo whether it answers
  --version <n>              logo version in logos/<chain_id>-<n>.png (default 1)
`;
}

/** Splits CSV into rows. Quoted cells can hold commas and quotes. */
export function readCsv(text) {
  const rows = [];
  let cells = [], cell = "", quoted = false, line = 1, start = 1;
  const src = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: start, cells: cells.map((c) => c.trim()) });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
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

export function priceCents(typed) {
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/.exec(String(typed).trim());
  if (!m) return null;
  return Number(m[1].replace(/,/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export function pounds(typed) {
  const m = /^([\d.]+)\s*(lbs?|pounds?|oz|ounces?|kg|g)?\.?$/i.exec(String(typed).trim()), n = Number(m?.[1]);
  if (!m || !Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? "lb").toLowerCase(), each = unit.startsWith("o") ? 1 / 16 : unit === "kg" ? 2.2046 : unit === "g" ? 0.0022046 : 1;
  return Math.round(n * each * 100) / 100;
}

const ITEM = {
  sku: ["sku"], name: ["name"], detail: ["detail"], category: ["category"],
  price: ["price"], url: ["url"], image: ["image"], max: ["max"], weight: ["weight"],
};

function findColumns(head) {
  const names = head.map((h) => h.toLowerCase().replace(/_/g, " ").trim());
  return Object.fromEntries(Object.entries(ITEM).map(([key, wanted]) => [key, wanted.map((w) => names.indexOf(w)).find((i) => i >= 0) ?? -1]));
}

/** Client-side catalog rules from the handoff and the app's items reader. */
export function readCatalog(text, chainId) {
  const [head, ...lines] = readCsv(text);
  if (!head) return { rows: [], problems: [{ line: 1, message: "This file is empty." }] };
  const at = findColumns(head.cells);
  const missing = ["sku", "name", "detail", "category", "price", "url", "image", "max", "weight"].filter((k) => at[k] < 0);
  if (missing.length) return { rows: [], problems: [{ line: head.line, message: `Add a column called ${missing.join(" and one called ")}.` }] };
  const rows = [], problems = [], seen = new Map();
  for (const { line, cells } of lines) {
    const get = (k) => (at[k] >= 0 ? cells[at[k]] ?? "" : "");
    const say = (message) => problems.push({ line, message });
    const sku = get("sku"), name = get("name"), url = get("url"), image = get("image"), max = get("max");
    const price = priceCents(get("price"));
    const weight = get("weight") ? pounds(get("weight")) : null;
    if (!sku || sku.length > 60) say(sku ? `${name}'s SKU is longer than 60 letters.` : "The SKU is missing.");
    else if (seen.has(sku)) say(`${name || sku} has the same SKU as line ${seen.get(sku)}.`);
    else if (name.length < 2) say("The name is missing.");
    else if (name.length > 120) say(`${name.slice(0, 40)}… is longer than 120 letters.`);
    else if (price === null) say(`${name} needs a price, like 12.50.`);
    else if (price < 50) say(`${name} needs to cost at least $0.50.`);
    else if (price > 25000) say(`${name} costs more than $250.00.`);
    else if (!/^https:\/\/\S+$/.test(url) || url.length > 500) say(`${name} needs a link to its page that starts with https://.`);
    else if (!image) say(`${name} needs an https:// photo link to sell it.`);
    else if (!/^https:\/\/\S+$/.test(image) || image.length > 1000) say(`${name}'s photo needs a link that starts with https://.`);
    else if (max && !/^([1-9]|1[0-2])$/.test(max)) say(`${name}'s limit needs to be 1 to 12.`);
    else if (get("detail").length > 80) say(`${name}'s detail is longer than 80 letters.`);
    else if (get("weight") && weight === null) say(`${name}'s weight isn't a weight, like 3.5 lb.`);
    else {
      const aisle = (get("category").split(">").pop() ?? "").trim().slice(0, 40).trim();
      if (aisle.length < 2) say(`${name} needs a category of at least 2 letters.`);
      else {
        const blocked = blockedItem(name, get("detail"), get("category"), weight);
        if (blocked) say(`${name}: ${blocked}`);
        else {
          seen.set(sku, line);
          rows.push({
            sku, name, detail: get("detail").slice(0, 80).trim() || null, category: aisle,
            price_cents: price, product_url: url, max_qty: max ? Number(max) : 4,
            image_url: image, path: get("category") || null, weight_lb: weight, chain: chainId,
          });
        }
      }
    }
  }
  if (rows.length === 0 && problems.length === 0) problems.push({ line: head.line, message: "There are no items in this file." });
  return { rows, problems };
}

export const NO_LAUNDRY_CARE = "We do the laundry, so the Shop doesn't sell laundry care.";
// What goes in the wash or the dryer. The name is enough, whatever aisle a store files it under.
const NAMES = [
  /\blaundry (detergent|pods?|pacs?|sheets?|strips?|soap|powder|liquid|booster|sanitizer|additive|bleach|beads?|scent|stain|starch)/,
  /\bfabric (softener|conditioner|enhancer)/, /\bdryer (sheets?|balls?|bars?)\b/, /\bscent booster/, /\bunstopables\b/, /\bin-wash\b/,
  /\b(wool|delicates) wash\b/, /\bwrinkle releas/, /\bspray starch\b/, /\bcolou?r catcher/,
  /\b(woolite|persil|dreft|purex|suavitel|zout|fels-naptha)\b/,
  /\btide (pods?|pacs?|pen|to go|liquid|powder|ultra|original|free|plus|hygienic|simply|evo|he)\b/,
  /\bgain (flings|original|moonlight|island|ultra|super)\b/, /\bdowny (ultra|april|light|infusions|rinse|wrinkle|free|nature)/,
  /\bsnuggle (plus|superfresh|blue|exhilarations)\b/, /\ball (free clear|mighty pacs|stainlifter)\b/,
];
const STAIN = /(\bstain (remover|stick|treater|fighter)|\boxiclean\b)/;
const STAIN_ELSEWHERE = /(carpet|rug|upholster|grout|toilet|tooth|teeth|dentur|wood|deck|concrete|coffee|dish)/;
const AISLE = /(laundry|fabric care|fabric softener|dryer sheet|stain remover|detergent)/;
// On the laundry aisle, and never used up in the wash.
const HARDWARE = /(basket|hamper|sorter|drying rack|clothesline|clothespin|ironing board|\birons?\b|steamer|lint roller|hanger|mesh bag|laundry bag|laundry room|storage|organiz|appliance|dryer vent|\bhoses?\b)/;
// A scent name on a trash bag is not laundry care. "Gain Original" is the scent, not the detergent.
const BAGS = /\b(trash|garbage) bags?\b/;
/** The same rule as isLaundryCare in packages/shared and private.laundry_care() in migration 0149. Change all three. */
export function isLaundryCare(name, detail, category) {
  const n = `${name ?? ""} ${detail ?? ""}`.toLowerCase(), c = String(category ?? "").toLowerCase();
  const dishes = /dish/.test(n) || (/dish/.test(c) && !/laundry/.test(c));
  if (BAGS.test(n)) return false;
  return (NAMES.some((rule) => rule.test(n)) && !/dish/.test(n))
    || (STAIN.test(n) && !STAIN_ELSEWHERE.test(n))
    || (/detergent/.test(n) && !dishes)
    || (AISLE.test(c) && !dishes && !HARDWARE.test(`${n} ${c}`));
}

/** Same refusals as private.blocked_item in migration 0121, and laundry care from 0142. */
export function blockedItem(name, detail, category, weightLb) {
  const n = `${name ?? ""} ${detail ?? ""}`.toLowerCase();
  const c = String(category ?? "").toLowerCase();
  if (isLaundryCare(name, detail, category)) return NO_LAUNDRY_CARE;
  if (/\b(rx only|prescription only|requires a prescription)\b/.test(n) || /\bprescription/.test(c)) return "It needs a prescription.";
  if (/(pseudoephedrine|\bephedrine|\bsudafed\b(?! ?pe)|claritin-?d|allegra-?d|zyrtec-?d|aleve-?d|advil cold (&|and) sinus)/.test(n)) return "It's kept behind the counter, with an ID check.";
  if (/(dextromethorphan|\bdxm\b|\bdm\b|robitussin|delsym|nyquil|dayquil|coricidin|theraflu|triaminic)/.test(n)) return "It's a cough medicine California won't sell to anyone under 18.";
  if (/(nicotine|nicorette|nicoderm|tobacco|cigar|\bvap(e|es|ing|or pen)\b|\bzyn\b|e-?cig|hookah|rolling papers)/.test(n) || /(tobacco|vap(e|ing)|smoking)/.test(c)) return "It's tobacco or nicotine.";
  if (/(\bcbd\b|cannabis|\bthc\b|kratom|\bdelta-?8)/.test(n)) return "It's cannabis, CBD, or kratom.";
  if ((/(alcohol|beer|\bwines?\b|spirits|liquor)/.test(c) && !/(glass|barware|rack|cooler|rubbing)/.test(c))
    || (/(vodka|tequila|mezcal|bourbon|whiske?y|champagne|prosecco|hard seltzer|\babv\b|pinot|cabernet|chardonnay|sauvignon|merlot|\bros[eé] wine)/.test(n) && !/(glass|mug|stein|decanter|stone|stopper|opener|flute|barrel plank|candle|scented|flavou?red (chips|sauce)|bbq|sauce)/.test(n))
    || (/\b(beer|wine)\b/.test(n) && !/(root beer|ginger beer|glass|mug|stein|opener|koozie|rack|stopper|aerator|cooler|fridge|bag|tote|carrier|charm|holder|tumbler|vinegar|wine (red|colou?r)|pong)/.test(n))) return "It's alcohol.";
  if (/(ammunition|\bammo\b|firearm|\bpistol|\brifle|shotgun|handgun|\bbb gun|airsoft|pellet gun|crossbow|pepper spray|bear spray|stun gun|\mtaser|switchblade|firework|sparkler)/.test(n) || /(ammunition|firearm|\bguns?\b)/.test(c)) return "It's a weapon, or sold like one.";
  if (/(spray paint|etching cream|butane|propane|gasoline|kerosene|lighter fluid|charcoal starter|muriatic|pool chlorine|car battery)/.test(n)) return "It's age-checked or not safe to drive around with.";
  if (/\b(grocery|groceries|produce|dairy|frozen|deli|bakery|meat|seafood|snacks?|candy|beverages?|food)\b/.test(c) && !/(pet|dog|cat|food (storage|prep|processor|scale)|bakeware|snack (container|cup|bag))/.test(c)) return "It's grocery, and we don't carry that yet.";
  if (weightLb > 40) return "It's over 40 pounds.";
  if ((/\b(sofa|couch|sectional|mattress|refrigerator|dishwasher(?! ?(pods?|pacs?|packs?|tabs?|tablets?|powder|gel|liquid|detergent|soap|rinse|cleaner|safe))|washing machine|clothes dryer|treadmill|elliptical|kayak|paddle ?board|dresser|bookcase|armoire|bed frame|dining table|patio set|gazebo|canopy bed|plywood|drywall|lumber|water heater|gas grill|snow blower|riding mower|lawn mower|basketball hoop|trampoline|swing set)\b/.test(n) && !/(cover|pad\b|protector|topper|cleaner|magnet|part\b|filter|handle|leash|paddle\b|bag\b|sheet|toy|dollhouse|knob|pull\b)/.test(n))
    || /\b(4[3-9]|[5-9][0-9]|1[01][0-9])( ?"|-? ?inch| ?in\.?)[^a-z]*(class|tv|smart|4k|oled|qled|monitor)/.test(n)) return "It's too big for a car.";
  return null;
}

export function pngSize(bytes) {
  if (bytes.length < 24 || !PNG_HEAD.every((v, i) => bytes[i] === v)) return null;
  const u32 = (at) => ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}

export function photoSize(bytes) {
  const u16 = (at) => (bytes[at] << 8) | bytes[at + 1];
  if (PNG_HEAD.slice(0, 4).every((v, i) => bytes[i] === v) && bytes.length >= 24) return { width: u16(16) * 65536 + u16(18), height: u16(20) * 65536 + u16(22) };
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const m = bytes[at + 1];
    if (m === 0xff) { at += 1; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: u16(at + 7), height: u16(at + 5) };
    const length = u16(at + 2);
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

export function photoProblem(size, bytes) {
  if (!size || size.width < 1 || size.height < 1) return "The link isn't a JPEG or PNG photo.";
  if (bytes > MOST_BYTES) return "The photo is over 5 MB.";
  if (Math.max(size.width, size.height) < PHOTO_LEAST) return `The photo is too small: ${size.width} by ${size.height}.`;
  if (Math.max(size.width / size.height, size.height / size.width) > PHOTO_MOST_RATIO) return "The photo is a long strip, so it would look wrong in the grid.";
  return null;
}

export function logoStoragePath(chainId, version = 1) {
  return `logos/${chainId}-${version}.png`;
}

export function checkLogo(chain, logosDir, version = 1) {
  const named = logoFileName(chain, logosDir, version);
  const file = join(logosDir, named);
  const checks = [];
  const path = logoStoragePath(chain.id, version);
  if (!LOGO_PATH.test(path)) checks.push({ status: "fail", id: `logo.${chain.id}.path`, detail: `${path} does not match ${LOGO_PATH}` });
  else checks.push({ status: "pass", id: `logo.${chain.id}.path`, detail: path });
  if (!existsSync(file)) {
    checks.push({ status: "fail", id: `logo.${chain.id}.file`, detail: `${named} is missing from ${logosDir}` });
    return checks;
  }
  const bytes = readFileSync(file);
  if (bytes.length >= 4 && bytes[0] === 0x3c) {
    checks.push({ status: "fail", id: `logo.${chain.id}.type`, detail: `${named} looks like SVG. Use a PNG.` });
    return checks;
  }
  const size = pngSize(bytes);
  if (!size) checks.push({ status: "fail", id: `logo.${chain.id}.type`, detail: `${named} is not a PNG.` });
  else checks.push({ status: "pass", id: `logo.${chain.id}.type`, detail: `${named} is a PNG, ${size.width} by ${size.height}` });
  if (bytes.length > MOST_BYTES) checks.push({ status: "fail", id: `logo.${chain.id}.bytes`, detail: `${named} is over 5 MB.` });
  else if (bytes.length > WARN_BYTES) checks.push({ status: "warn", id: `logo.${chain.id}.bytes`, detail: `${named} is ${bytes.length} bytes. Under 200 KB is plenty.` });
  else checks.push({ status: "pass", id: `logo.${chain.id}.bytes`, detail: `${named} is ${bytes.length} bytes` });
  if (size) {
    const long = Math.max(size.width, size.height);
    if (long < 200 || long > 4000) checks.push({ status: "fail", id: `logo.${chain.id}.resolution`, detail: `${named} is ${size.width} by ${size.height}. Aim for about 1000 pixels on the long side.` });
    else if (long < 400 || long > 2000) checks.push({ status: "warn", id: `logo.${chain.id}.resolution`, detail: `${named} is ${size.width} by ${size.height}. About 1000 pixels on the long side is right.` });
    else checks.push({ status: "pass", id: `logo.${chain.id}.resolution`, detail: `${named} is ${size.width} by ${size.height}` });
  }
  return checks;
}

export function checkCatalogs(catalogsDir, chains = CHAINS) {
  const checks = [];
  const catalogs = {};
  for (const chain of chains) {
    const file = join(catalogsDir, `${chain.id}.csv`);
    if (!existsSync(file)) {
      checks.push({ status: "fail", id: `catalog.${chain.id}.file`, detail: `${chain.id}.csv is missing from ${catalogsDir}` });
      continue;
    }
    const { rows, problems } = readCatalog(readFileSync(file, "utf8"), chain.id);
    catalogs[chain.id] = rows;
    if (problems.length) {
      for (const p of problems) checks.push({ status: "fail", id: `catalog.${chain.id}.line${p.line}`, detail: p.message });
    } else if (rows.length < 25 || rows.length > 30) {
      checks.push({ status: "fail", id: `catalog.${chain.id}.count`, detail: `${chain.id}.csv has ${rows.length} items. Need 25 to 30.` });
    } else {
      const prices = rows.map((r) => r.price_cents);
      checks.push({ status: "pass", id: `catalog.${chain.id}`, detail: `${rows.length} items, $${(Math.min(...prices) / 100).toFixed(2)} to $${(Math.max(...prices) / 100).toFixed(2)}` });
    }
  }
  return { checks, catalogs };
}

async function fetchBytes(url, accept) {
  const res = await fetch(url, { redirect: "follow", headers: { accept, "user-agent": "Mozilla/5.0 RapidualCatalogCheck" }, signal: AbortSignal.timeout(20000) });
  const buf = new Uint8Array(await res.arrayBuffer());
  return { status: res.status, bytes: buf, finalUrl: res.url };
}

export async function checkLive(catalogs) {
  const checks = [];
  for (const chain of Object.keys(catalogs).map((id) => ({ id }))) {
    for (const row of catalogs[chain.id]) {
      try {
        const page = await fetchBytes(row.product_url, "text/html");
        if (page.status === 404 || page.status === 410) checks.push({ status: "fail", id: `live.${chain.id}.${row.sku}.page`, detail: `${row.name}'s page is ${page.status}.` });
        else if (page.status === 200) checks.push({ status: "pass", id: `live.${chain.id}.${row.sku}.page`, detail: `${row.name}'s page answered 200.` });
        else checks.push({ status: "warn", id: `live.${chain.id}.${row.sku}.page`, detail: `${row.name}'s page answered ${page.status}. A shopper's browser may still open it.` });
      } catch (e) {
        checks.push({ status: "warn", id: `live.${chain.id}.${row.sku}.page`, detail: `${row.name}'s page didn't answer (${e instanceof Error ? e.message : e}).` });
      }
      try {
        const photo = await fetchBytes(row.image_url, "image/jpeg,image/png");
        if (photo.status !== 200) {
          checks.push({ status: photo.status === 404 || photo.status === 410 ? "fail" : "warn", id: `live.${chain.id}.${row.sku}.image`, detail: `${row.name}'s photo answered ${photo.status}.` });
        } else {
          const problem = photoProblem(photoSize(photo.bytes), photo.bytes.length);
          if (problem) checks.push({ status: "fail", id: `live.${chain.id}.${row.sku}.image`, detail: `${row.name}: ${problem}` });
          else checks.push({ status: "pass", id: `live.${chain.id}.${row.sku}.image`, detail: `${row.name}'s photo is a JPEG or PNG of usable size.` });
        }
      } catch (e) {
        checks.push({ status: "fail", id: `live.${chain.id}.${row.sku}.image`, detail: `${row.name}'s photo didn't answer (${e instanceof Error ? e.message : e}).` });
      }
    }
  }
  return checks;
}

function env(name, fallback) {
  return process.env[name] || (fallback ? process.env[fallback] : "") || "";
}

function applyConfig() {
  const url = env("SUPABASE_URL", "EXPO_PUBLIC_SUPABASE_URL").replace(/\/$/, "");
  const key = env("SUPABASE_PUBLISHABLE_KEY", "EXPO_PUBLIC_SUPABASE_ANON_KEY");
  const email = env("SAME_DAY_ADMIN_EMAIL");
  const password = env("SAME_DAY_ADMIN_PASSWORD");
  const missing = [
    !url && "SUPABASE_URL",
    !key && "SUPABASE_PUBLISHABLE_KEY",
    !email && "SAME_DAY_ADMIN_EMAIL",
    !password && "SAME_DAY_ADMIN_PASSWORD",
  ].filter(Boolean);
  if (missing.length) throw new Error(`--apply needs ${missing.join(", ")}. Use the publishable key, never the service role key.`);
  if (/service_role/i.test(key)) throw new Error("Use the publishable key, not the service role key.");
  return { url, key, email, password };
}

async function supabaseFetch(cfg, token, path, init = {}) {
  const headers = { apikey: cfg.key, Authorization: `Bearer ${token ?? cfg.key}`, ...(init.headers ?? {}) };
  const res = await fetch(`${cfg.url}${path}`, { ...init, headers });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { ok: res.ok, status: res.status, body };
}

async function signIn(cfg) {
  const res = await supabaseFetch(cfg, cfg.key, "/auth/v1/token?grant_type=password", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: cfg.email, password: cfg.password }),
  });
  if (!res.ok || !res.body?.access_token) throw new Error("Admin sign-in failed. Check SAME_DAY_ADMIN_EMAIL and SAME_DAY_ADMIN_PASSWORD.");
  return res.body.access_token;
}

async function rpc(cfg, token, name, args) {
  const res = await supabaseFetch(cfg, token, `/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", Prefer: "return=representation" },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${name} failed: ${typeof res.body === "string" ? res.body : res.body?.message ?? res.status}`);
  return res.body;
}

async function currentChain(cfg, token, chainId) {
  const res = await supabaseFetch(cfg, token, `/rest/v1/chains?id=eq.${chainId}&select=id,status,logo_path`);
  if (!res.ok || !Array.isArray(res.body) || !res.body[0]) throw new Error(`Could not read retailer ${chainId}.`);
  return res.body[0];
}

async function nextLogoVersion(cfg, token, chainId, start) {
  for (let version = start; version < start + 50; version += 1) {
    const path = logoStoragePath(chainId, version);
    const res = await supabaseFetch(cfg, token, `/storage/v1/object/retail-assets/${path}`, { method: "GET" });
    if (res.status === 404 || res.status === 400) return version;
  }
  throw new Error(`No free logo version for ${chainId}.`);
}

async function uploadLogo(cfg, token, chain, logosDir, version) {
  const path = logoStoragePath(chain.id, version);
  const bytes = readFileSync(join(logosDir, logoFileName(chain, logosDir, version)));
  const res = await fetch(`${cfg.url}/storage/v1/object/retail-assets/${path}`, {
    method: "POST",
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${token}`,
      "content-type": "image/png",
      "cache-control": "31536000",
      "x-upsert": "false",
    },
    body: bytes,
  });
  if (!res.ok) throw new Error(`Logo upload for ${chain.id} failed: ${await res.text()}`);
  return path;
}

async function copyPhotos(cfg, token, chainId) {
  let added = 0, failed = 0, left = 1, guard = 0;
  while (left > 0 && guard < 50) {
    const res = await supabaseFetch(cfg, token, "/functions/v1/copy-item-photos", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chain: chainId }),
    });
    if (!res.ok || res.body?.ok !== true) throw new Error(`copy-item-photos failed for ${chainId}: ${typeof res.body === "string" ? res.body : res.body?.message ?? res.status}`);
    added += res.body.added ?? 0;
    failed += res.body.failed ?? 0;
    left = res.body.left ?? 0;
    guard += 1;
  }
  return { added, failed, left };
}

async function imageProblems(cfg, token, chainId) {
  const res = await supabaseFetch(cfg, token, `/rest/v1/chain_items?chain_id=eq.${chainId}&image_problem=not.is.null&select=sku,name,image_problem`);
  return Array.isArray(res.body) ? res.body : [];
}

export async function applyUpload({ logosDir, catalogs, version, chains = CHAINS }) {
  const cfg = applyConfig();
  const token = await signIn(cfg);
  const summary = [];
  for (const chain of chains) {
    const current = await currentChain(cfg, token, chain.id);
    const next = await nextLogoVersion(cfg, token, chain.id, version);
    const path = await uploadLogo(cfg, token, chain, logosDir, next);
    await rpc(cfg, token, "set_chain", { p_chain: chain.id, p_status: current.status, p_logo_path: path, p_logo_rights: LOGO_RIGHTS });
    const rows = catalogs[chain.id].map(({ image_url, path: categoryPath, weight_lb, chain: _c, ...row }) => ({ ...row, image_url, path: categoryPath, weight_lb }));
    const blocked = await rpc(cfg, token, "review_chain_items", { p_chain: chain.id, p_rows: rows });
    if (Array.isArray(blocked) && blocked.length) {
      throw new Error(`${chain.id} has blocked items: ${blocked.map((b) => `${b.i}: ${b.reason}`).join("; ")}`);
    }
    const saved = await rpc(cfg, token, "save_chain_items", { p_chain: chain.id, p_rows: rows });
    const photos = await copyPhotos(cfg, token, chain.id);
    const problems = await imageProblems(cfg, token, chain.id);
    summary.push({ chain: chain.id, status: current.status, logo: path, saved, photos, problems });
  }
  return summary;
}

function printChecks(checks) {
  for (const c of checks) console.log(`${c.status.padEnd(4)} ${c.id}: ${c.detail}`);
  const fail = checks.filter((c) => c.status === "fail").length;
  const warn = checks.filter((c) => c.status === "warn").length;
  console.log("");
  console.log(`${fail} fail, ${warn} warn`);
  return fail === 0;
}

function printDoneWhen(summary) {
  console.log("Done when:");
  console.log("- [ ] The logo check shows six rows, each with a path and file_is_there true.");
  console.log("- [ ] Each of the six addresses opens in a private browser window.");
  console.log("- [ ] On an iPhone, all six look right in light and dark mode.");
  console.log("- [ ] chain_items has no missing or failed photo you want to sell.");
  console.log("- [ ] logo files, if any, are the launch pack in docs/same-day/logos.");
  if (summary) {
    console.log("");
    for (const row of summary) {
      console.log(`${row.chain}: kept status ${row.status}, logo ${row.logo}, saved ${row.saved}, photos added ${row.photos.added}, failed ${row.photos.failed}, left ${row.photos.left}`);
      for (const p of row.problems) console.log(`  image_problem ${p.sku} ${p.name}: ${p.image_problem}`);
    }
  }
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) { console.log(usage()); return 0; }
  if (!args.logosDir) throw new Error("--logos-dir is required");
  const logosDir = resolve(args.logosDir);
  const catalogsDir = resolve(args.catalogsDir);
  const checks = [];
  if (!existsSync(logosDir)) checks.push({ status: "fail", id: "logos.dir", detail: `${logosDir} is missing` });
  else {
    for (const chain of args.chains) checks.push(...checkLogo(chain, logosDir, args.version));
  }
  const catalog = checkCatalogs(catalogsDir, args.chains);
  checks.push(...catalog.checks);
  if (args.checkLive && catalog.checks.every((c) => c.status !== "fail")) checks.push(...await checkLive(catalog.catalogs));
  const ok = printChecks(checks);
  if (!ok) return 1;
  if (args.dryRun) {
    console.log("dry-run ok. Nothing was uploaded.");
    printDoneWhen(null);
    return 0;
  }
  const summary = await applyUpload({ logosDir, catalogs: catalog.catalogs, version: args.version, chains: args.chains });
  printDoneWhen(summary);
  return summary.some((s) => s.problems.length || s.photos.failed || s.photos.left) ? 1 : 0;
}

const invoked = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invoked) {
  main().then((code) => process.exit(code)).catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
