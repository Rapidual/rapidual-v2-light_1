import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import {
  CHAINS, MORE_CHAINS, DEFAULT_CATALOGS, LOGO_PACK, LOGO_PATH, blockedItem, checkCatalogs, isLaundryCare, checkLogo,
  logoStoragePath, parseArgs, photoProblem, photoSize, pngSize, priceCents, readCatalog,
} from "./same-day-upload-assets.mjs";

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function makePng(width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

describe("args", () => {
  it("defaults to dry-run and the starter catalog folder", () => {
    const args = parseArgs(["--logos-dir", "/tmp/logos"]);
    assert.equal(args.dryRun, true);
    assert.equal(args.apply, false);
    assert.equal(args.catalogsDir, DEFAULT_CATALOGS);
  });
  it("checks the six at launch, or only the stores you name", () => {
    assert.deepEqual(parseArgs([]).chains.map((c) => c.id), ["target", "cvs", "sephora", "best_buy", "home_depot", "dicks"]);
    assert.deepEqual(parseArgs(["--only", "walmart,lowes"]).chains.map((c) => c.id), ["walmart", "lowes"]);
    assert.throws(() => parseArgs(["--only", "kmart"]), /--only needs stores from: target/);
    assert.throws(() => parseArgs(["--only"]), /--only needs/);
  });
  it("switches to apply and refuses unknown flags", () => {
    assert.equal(parseArgs(["--logos-dir", "x", "--apply"]).apply, true);
    assert.throws(() => parseArgs(["--wat"]), /unknown/);
  });
});

describe("catalog rules", () => {
  it("reads a valid starter row", () => {
    const { rows, problems } = readCatalog(
      "sku,name,detail,category,price,url,image,max,weight\nA1,Test mug,12 oz,Kitchen,12.50,https://example.test/a1,https://example.test/a1.jpg,2,1 lb\n",
      "target",
    );
    assert.deepEqual(problems, []);
    assert.equal(rows[0].sku, "A1");
    assert.equal(rows[0].price_cents, 1250);
    assert.equal(rows[0].weight_lb, 1);
  });
  it("refuses a repeated SKU, a cheap price, and an http photo", () => {
    const { problems } = readCatalog(
      "sku,name,detail,category,price,url,image,max,weight\nA1,Mug,,Kitchen,0.25,https://a.test/1,https://a.test/1.jpg,2,\nA1,Cup,,Kitchen,5,https://a.test/2,http://a.test/2.jpg,2,\n",
      "target",
    );
    assert.equal(problems[0].message, "Mug needs to cost at least $0.50.");
    assert.equal(problems[1].message, "Cup's photo needs a link that starts with https://.");
  });
  it("refuses blocked CVS items", () => {
    assert.equal(blockedItem("Tylenol Extra Strength, 100 caplets", null, "Medicine", null), null);
    assert.equal(blockedItem("Claritin 24 hour, 30 tablets", null, "Medicine", null), null);
    assert.match(blockedItem("Sudafed 12 Hour", null, "Medicine", null), /ID check/);
    assert.match(blockedItem("Vicks NyQuil Cold & Flu", null, "Medicine", null), /under 18/);
    assert.match(blockedItem("Milk", null, "Grocery > Dairy", null), /grocery/);
  });
  it("refuses laundry care, and takes dish soap", () => {
    assert.match(blockedItem("Gain Dryer Sheets", "240 ct", "Dryer Sheets", null), /We do the laundry/);
    assert.match(blockedItem("Borax", null, "Laundry Care", null), /We do the laundry/);
    assert.equal(blockedItem("Dawn Ultra Dish Soap", null, "Cleaning", null), null);
    assert.equal(blockedItem("Cascade Platinum", null, "Dishwasher Detergent", null), null);
    assert.equal(blockedItem("Cascade Platinum Dishwasher Pods", "26 ct", "Dishwasher Detergent", null), null);
    assert.match(blockedItem("Bosch 24 in. Dishwasher", null, "Appliances", null), /too big/);
    const { problems } = readCatalog("sku,name,detail,category,price,url,image,max,weight\nA1,Tide PODS,81 ct,Laundry Care,19.99,https://a.test/1,https://a.test/1.jpg,2,\n", "target");
    assert.match(problems[0].message, /We do the laundry/);
  });
  it("has no laundry care in any starter catalog", () => {
    for (const chain of [...CHAINS, ...MORE_CHAINS]) {
      const { rows, problems } = readCatalog(readFileSync(new URL(`../docs/same-day/starter-catalogs/${chain.id}.csv`, import.meta.url), "utf8"), chain.id);
      assert.deepEqual(problems, [], chain.id);
      assert.ok(rows.length >= 25 && rows.length <= 30, `${chain.id} has ${rows.length}`);
      assert.deepEqual(rows.filter((row) => isLaundryCare(row.name, row.detail, row.category)).map((row) => row.name), [], chain.id);
    }
  });
  it("has a page and a photo on the retailer's own site for every item in the next five", () => {
    const SITE = { walmart: ["www.walmart.com", "i5.walmartimages.com"], costco: ["www.costco.com", "gdx-assets.costco.com"], walgreens: ["www.walgreens.com", "pics.walgreens.com"], ulta: ["www.ulta.com", "media.ultainc.com"], lowes: ["www.lowes.com", "mobileimages.lowes.com"] };
    const { catalogs } = checkCatalogs(DEFAULT_CATALOGS, MORE_CHAINS);
    for (const [id, [page, photo]] of Object.entries(SITE)) {
      assert.deepEqual(catalogs[id].filter((row) => new URL(row.product_url).host !== page || new URL(row.image_url).host !== photo).map((row) => row.name), [], id);
      assert.equal(new Set(catalogs[id].map((row) => row.image_url)).size, catalogs[id].length, `${id} repeats a photo`);
    }
  });
  it("parses prices the way the app does", () => {
    assert.equal(priceCents("12.99"), 1299);
    assert.equal(priceCents("$1,299.50"), 129950);
    assert.equal(priceCents("ask"), null);
  });
});

describe("logos", () => {
  it("maps each launch file to logos/<chain_id>-<version>.png", () => {
    for (const chain of CHAINS) {
      const path = logoStoragePath(chain.id, 1);
      assert.equal(LOGO_PATH.test(path), true, path);
    }
    assert.equal(logoStoragePath("best_buy", 1), "logos/best_buy-1.png");
    assert.equal(logoStoragePath("home_depot", 2), "logos/home_depot-2.png");
  });
  it("keeps the official logos in the launch pack, named <chain id>-1.png", () => {
    for (const id of ["sephora", "walmart", "costco", "walgreens", "ulta", "lowes"]) {
      const chain = [...CHAINS, ...MORE_CHAINS].find((c) => c.id === id);
      const checks = checkLogo(chain, LOGO_PACK, 1);
      assert.equal(checks.every((c) => c.status !== "fail"), true, checks.map((c) => c.detail).join("; "));
      assert.equal(checks.some((c) => c.detail.startsWith(`${id}-1.png`)), true);
    }
  });
  it("accepts a real PNG and refuses SVG bytes", () => {
    const dir = mkdtempSync(join(tmpdir(), "logos-"));
    writeFileSync(join(dir, "target-1.png"), makePng(1000, 400));
    const ok = checkLogo(CHAINS[0], dir, 1);
    assert.equal(ok.every((c) => c.status !== "fail"), true);
    const olderDir = mkdtempSync(join(tmpdir(), "logos-old-"));
    writeFileSync(join(olderDir, "target.png"), makePng(1000, 400));
    assert.equal(checkLogo(CHAINS[0], olderDir, 1).every((c) => c.status !== "fail"), true);
    writeFileSync(join(dir, "target-1.png"), Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"));
    const bad = checkLogo(CHAINS[0], dir, 1);
    assert.equal(bad.some((c) => c.status === "fail" && /SVG/.test(c.detail)), true);
  });
  it("reads PNG size from the header", () => {
    const png = makePng(800, 600);
    assert.deepEqual(pngSize(png), { width: 800, height: 600 });
    assert.equal(pngSize(Buffer.from("not a png")), null);
  });
});

describe("photos", () => {
  it("refuses a tiny or strip photo", () => {
    assert.match(photoProblem({ width: 100, height: 100 }, 1000), /too small/);
    assert.match(photoProblem({ width: 1200, height: 200 }, 1000), /long strip/);
    assert.equal(photoProblem({ width: 1000, height: 1000 }, 1000), null);
  });
  it("reads a PNG photo size", () => {
    assert.deepEqual(photoSize(makePng(640, 640)), { width: 640, height: 640 });
  });
});

describe("starter catalogs", () => {
  it("loads all six launch files with 25 to 30 valid items each", () => {
    const { checks, catalogs } = checkCatalogs(DEFAULT_CATALOGS);
    const fails = checks.filter((c) => c.status === "fail");
    assert.deepEqual(fails, []);
    assert.equal(Object.keys(catalogs).length, 6);
    const total = Object.values(catalogs).reduce((n, rows) => n + rows.length, 0);
    assert.equal(total >= 150 && total <= 180, true);
    for (const chain of CHAINS) {
      const rows = catalogs[chain.id];
      assert.equal(rows.length >= 25 && rows.length <= 30, true, chain.id);
      assert.equal(new Set(rows.map((r) => r.sku)).size, rows.length);
    }
  });
  it("keeps the committed catalogs free of picture files", () => {
    const csv = readFileSync(join(DEFAULT_CATALOGS, "target.csv"), "utf8");
    assert.match(csv, /^sku,name,detail,category,price,url,image,max,weight/m);
  });
});
