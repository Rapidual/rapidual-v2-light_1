#!/usr/bin/env node
/**
 * The App Store pictures: nine screens of the real app, at every iPhone size Apple asks for, with a caption over each.
 * It runs the web build against Supabase on this computer, with a made-up customer and driver, both named Thomas. Nothing leaves this machine.
 *
 *   supabase start -x studio,imgproxy,logflare,vector,supavisor,mailpit,postgres-meta,edge-runtime
 *   supabase db reset --local
 *   node scripts/app-store/shots.mjs --build
 *
 * docs/app-store/screenshots.md says what each picture needs before it goes to Apple.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DEFAULT_CATALOGS, readCatalog } from "../same-day-upload-assets.mjs";
import { drawing } from "./drawings.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Apple's names for them, and upright pixels. Every one is three pixels to a point. */
export const SIZES = [
  { id: "6.9", name: "iPhone with Dynamic Island (large display)", width: 1320, height: 2868 },
  { id: "6.5", name: "iPhone with Face ID (large display)", width: 1284, height: 2778 },
  { id: "6.3", name: "iPhone with Dynamic Island (medium display)", width: 1206, height: 2622 },
];
/** In the order they go up. `needs` is the switch that has to be on for real before Apple sees that one. */
export const SHOTS = [
  { id: "welcome", title: "Laundry and Errands,<br>One Trip.", says: "We wash it. We shop for it. One driver brings it." },
  { id: "home", title: "See what sharing saves", says: "One van for both means fewer miles.", needs: "impact_card" },
  { id: "stores", title: "Stores you know, today", says: "Order by 4 PM, and we bring it.", needs: "same_day" },
  { id: "store", title: "Fill one cart", says: "$5.99 delivery. $3.99 with your laundry.", needs: "same_day" },
  { id: "book", title: "$5 to $7 a bag", says: "Book it in a minute. Pay after we count." },
  { id: "follow", title: "Follow every step", says: "From your door and back to it." },
  { id: "impact", title: "Your impact, measured", says: "Miles from real routes. No guesses.", needs: "impact_card" },
  { id: "drive", title: "One driver, one route", says: "Laundry and store stops, in order." },
  { id: "earnings", title: "See what every stop pays", says: "For drivers. Tips are all yours.", needs: "driver_pay" },
];

/** What a PNG says about itself. Apple refuses one with a see-through layer. */
export function pngFacts(bytes) {
  if (bytes.length < 26 || bytes.readUInt32BE(0) !== 0x89504e47) throw new Error("That isn't a PNG.");
  const color = bytes[25];
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), seeThrough: color === 4 || color === 6 };
}
/** What Apple would refuse about one picture. Empty is good. */
export function problems(bytes, size) {
  const got = pngFacts(bytes), out = [];
  if (got.width !== size.width || got.height !== size.height) out.push(`it's ${got.width} by ${got.height}, and ${size.id} inches is ${size.width} by ${size.height}`);
  if (got.seeThrough) out.push("it has a see-through layer");
  if (bytes.length > 10 * 1024 * 1024) out.push("it's over 10 MB");
  return out;
}
export function parseArgs(argv) {
  const out = { build: false, site: path.join(os.tmpdir(), "rapidual-app-store"), out: path.join(ROOT, "app-store-shots"), photos: false, logos: null, only: SHOTS.map((s) => s.id) };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i], next = () => { const v = argv[++i]; if (!v) throw new Error(`${arg} needs something after it`); return v; };
    if (arg === "--build") out.build = true;
    else if (arg === "--site") out.site = path.resolve(next());
    else if (arg === "--out") out.out = path.resolve(next());
    else if (arg === "--photos") out.photos = true;
    else if (arg === "--logos-dir") out.logos = path.resolve(next());
    else if (arg === "--only") {
      out.only = next().split(",");
      const wrong = out.only.find((id) => !SHOTS.some((s) => s.id === id));
      if (wrong) throw new Error(`There's no "${wrong}". Use ${SHOTS.map((s) => s.id).join(", ")}`);
    } else throw new Error(`${arg} isn't one of: --build, --site, --out, --only, --photos, --logos-dir`);
  }
  return out;
}

/** Real items from our own starter catalogs, by SKU, each with one of our drawings. Names and prices are the store's. */
export const SHELF = {
  target: [["1014027337", "towels"], ["12268172", "soap"], ["89179946", "batteries"], ["12964744", "tissue"], ["84308515", "lotion"], ["89698774", "charger"]],
};
/** In the order they show. The app sorts by `chains.sort`, and the real one has Target first: screenshots.md says how to match it. */
export const ORDER = ["walmart", "costco", "target", "cvs", "sephora", "best_buy", "home_depot", "dicks"];
export function shelfOf(chain) {
  const { rows } = readCatalog(fs.readFileSync(path.join(DEFAULT_CATALOGS, `${chain}.csv`), "utf8"), chain);
  return SHELF[chain].map(([sku, art]) => {
    const row = rows.find((r) => r.sku === sku);
    if (!row) throw new Error(`${chain}.csv no longer has SKU ${sku}. Pick another in SHELF.`);
    return { ...row, art };
  });
}

const LOGO_FILE = { walmart: "walmart.png", costco: "costco.png", target: "target.png", cvs: "cvs.png", sephora: "sephora.png", best_buy: "best-buy.png", home_depot: "home-depot.png", dicks: "dicks.png" };
const PACK = path.join(ROOT, "docs/same-day/logos");
/** The launch pack name first, then the older short name. */
export function logoPath(dir, chain) {
  if (!dir) return null;
  for (const name of [`${chain}-1.png`, LOGO_FILE[chain]]) {
    const file = name && path.join(dir, name);
    if (file && fs.existsSync(file)) return file;
  }
  return null;
}
const esc = (s) => String(s).replaceAll("'", "''");

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.logos && fs.existsSync(PACK)) args.logos = PACK;
  const { chromium } = await import("playwright-core");
  const { startStack } = await import("../../e2e/stack.mjs");
  const { PASSWORD, makeWorld, sql } = await import("../../e2e/ui/people.mjs");
  if (args.build || !fs.existsSync(args.site)) {
    console.log("Building the app for the web. This takes a few minutes.");
    // No map key, so the map is the app's own drawing and nothing is asked of Mapbox. Set one to use the real map.
    const env = { ...process.env, RAPIDUAL_UI_TEST: "1", EXPO_PUBLIC_MAPBOX_TOKEN: process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? "", EXPO_PUBLIC_SUPABASE_URL: "http://127.0.0.1:24600", EXPO_PUBLIC_SUPABASE_ANON_KEY: "local", EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_local" };
    const built = spawnSync("npx", ["expo", "export", "--clear", "-p", "web", "--output-dir", args.site], { cwd: path.join(ROOT, "apps/consumer"), env, stdio: ["ignore", "ignore", "inherit"] });
    if (built.status !== 0) throw new Error("The build stopped. Its reason is above.");
  }
  fs.rmSync(args.out, { recursive: true, force: true });
  const logs = fs.mkdtempSync(path.join(os.tmpdir(), "app-store-logs-"));
  const stack = await startStack({ out: logs, needed: ["stripe-payment-methods", "stripe-webhook", "quote-laundry", "delete-account"], site: args.site });
  const q = (text) => sql(stack.db, text), TODAY = "(now() at time zone 'America/Los_Angeles')::date";
  const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), args: ["--no-sandbox", "--no-proxy-server", "--hide-scrollbars"] });
  try {
    const w = await makeWorld(stack);
    await seed({ w, q, stack, browser, args, TODAY });
    const raw = await capture({ w, q, stack, browser, args, PASSWORD, TODAY });
    const bad = await frame({ raw, browser, args });
    if (bad.length) throw new Error(bad.join("\n"));
    console.log(`Done. ${args.only.length * SIZES.length} pictures are in ${args.out}`);
  } finally {
    await browser.close();
    stack.stop();
  }
}

async function seed({ w, q, stack, browser, args, TODAY }) {
  const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
  const put = async (at, body, type = "image/png") => {
    const res = await fetch(`${stack.api}/storage/v1/object/retail-assets/${at}`, { method: "POST", headers: { apikey: stack.service, authorization: `Bearer ${stack.service}`, "content-type": type, "x-upsert": "true" }, body });
    if (!res.ok) throw new Error(`Couldn't store ${at}: ${await res.text()}`);
    return at;
  };
  const picture = async (item) => {
    if (args.photos && item.image_url) {
      const res = await fetch(item.image_url).catch(() => null), type = res?.headers.get("content-type") ?? "";
      if (res?.ok && /^image\/(png|jpeg)/.test(type)) return [Buffer.from(await res.arrayBuffer()), type];
      console.log(`No photo for ${item.name}, so it's a drawing.`);
    }
    await page.setContent(`<body style="margin:0">${drawing(item.art)}</body>`);
    return [await page.screenshot(), "image/png"];
  };
  const named = (id, name) => `update auth.users set raw_user_meta_data = raw_user_meta_data || '{"full_name": "${name}"}' where id = '${id}'; update profiles set full_name = '${name}' where id = '${id}';`;
  q(`begin; ${named(w.customer.id, "Thomas")} ${named(w.driver.id, "Thomas")}
    update addresses set line1 = '100 Civic Center Dr' where label = 'Home'; delete from addresses where label = 'Old';
    update chains set status = 'draft', launch = false where id = '${w.chain}';
    update app_settings set value = value || '{"enabled": false}' where key in ('beta_feedback', 'on_demand', 'autopilot');
    update app_settings set value = value || '{"order_from": "08:00", "cutoff": "16:00"}' where key = 'same_day';
    -- It's always 10:30 in the morning in these.
    create or replace function private.oc_now() returns timestamp language sql stable set search_path = public as $c$ select ${TODAY} + time '10:30' $c$; commit`);
  for (const chain of ORDER) {
    q(`with s as (insert into stores (chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values ('${chain}', '${chain}', 'other', '1 ${chain} Way', 'Newport Beach', '92660', 33.62, -117.88, 'live', now()) returning id)
      insert into store_hours (store_id, weekday, opens, closes) select s.id, d, '00:00', '23:59' from s, generate_series(0, 6) d`);
    const items = SHELF[chain] ? shelfOf(chain) : [{ sku: "ONE", name: "Everyday item", detail: null, category: "Everyday", price_cents: 999, product_url: "https://example.test/one", art: "bottle" }];
    for (const [n, item] of items.entries()) {
      const [body, type] = await picture(item), at = await put(`items/${chain}/shot-${n}.${type === "image/jpeg" ? "jpg" : "png"}`, body, type);
      q(`insert into chain_items (chain_id, sku, name, detail, category, price_cents, product_url, image_path, status) values ('${chain}', '${item.sku}', '${esc(item.name)}', ${item.detail ? `'${esc(item.detail)}'` : "null"}, '${esc(item.category)}', ${item.price_cents}, '${esc(item.product_url)}', '${at}', 'live')`);
    }
    const file = logoPath(args.logos, chain);
    const logo = file ? `'${await put(`logos/${chain}-1.png`, fs.readFileSync(file))}'` : "null";
    q(`update chains set status = 'live', launch = true, logo_path = ${logo}, sort = ${ORDER.indexOf(chain) - ORDER.length} where id = '${chain}'`);
  }
  // Two shared days last week, measured. They're Thomas's, and made up, like he is. Someone else drove, so the driver's hours are only today's.
  q(`update depots set is_placeholder = false where id = 'washhq'`);
  for (const [n, back] of [[1, 9], [2, 4]]) {
    const o = `a5000000-0000-4000-8000-00000000000${n}`, s = `b5000000-0000-4000-8000-00000000000${n}`, when = `now() - interval '${back} days'`, day = `${TODAY} - ${back}`;
    q(`begin; set local session_replication_role = replica;
      insert into orders (id, user_id, address_id, stage, bag_count, scheduled_for, counted_at) select '${o}', '${w.customer.id}', a.id, 'delivered', 2, ${when}, ${when} from addresses a where a.user_id = '${w.customer.id}' and a.label = 'Home';
      insert into shop_orders (id, user_id, client_request_id, kind, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, delivery, placed_at) values ('${s}', '${w.customer.id}', gen_random_uuid(), 'same_day', '100 Civic Center Dr', 'Newport Beach', '92660', 33.61, -117.87, 2548, 399, 775, 197, 'confirmed', 'delivered', ${when});
      insert into stops (service_date, seq, kind, status, assigned_driver_id, order_id, shop_order_id, address_line, completed_at) values (${day}, 1, 'laundry_pickup', 'completed', '${w.staff.id}', '${o}', null, 'a', ${when}), (${day}, 2, 'retail_store_pickup', 'completed', '${w.staff.id}', null, '${s}', 'b', ${when}), (${day}, 3, 'retail_dropoff', 'completed', '${w.staff.id}', null, '${s}', 'a', ${when});
      insert into route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total) values ('${w.staff.id}', ${day}, 16093, 11265, 10944, 3, 3); commit`);
  }
  await page.close();
}

/** Each screen, the size of the glass inside the drawn phone. */
const GLASS = { width: 402, height: 778 };
async function capture({ w, q, stack, browser, args, PASSWORD, TODAY }) {
  const raw = {};
  const phone = async (who, hour = 10) => {
    const context = await browser.newContext({ viewport: GLASS, deviceScaleFactor: 3, colorScheme: "light", timezoneId: "America/Los_Angeles", locale: "en-US", geolocation: { latitude: 33.6162, longitude: -117.8906 }, permissions: ["geolocation"] });
    const page = await context.newPage(), at = (id) => page.getByTestId(id).locator("visible=true").last();
    // The greeting goes by the phone's clock. Today, so nobody's sign-in looks expired.
    await page.addInitScript((h) => { Date.prototype.getHours = function () { return h; }; }, hour);
    await page.goto(stack.url);
    if (who) { await at("welcome-login").click(); await at("login-email").fill(who.email); await at("login-password").fill(PASSWORD); await at("login-submit").click(); await at("tab-account").waitFor({ timeout: 60_000 }); await page.waitForTimeout(4000); }
    const go = async (to) => { await page.goto(stack.url + to); await page.waitForTimeout(4500); };
    /** Puts the top of something `below` points under the top of the glass. */
    const rise = async (find, below) => {
      await find.evaluate((el, gap) => { let p = el.parentElement; while (p && !(p.scrollHeight > p.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement; if (p) p.scrollTop += el.getBoundingClientRect().top - p.getBoundingClientRect().top - gap; }, below);
      await page.waitForTimeout(700);
    };
    const shot = async (id) => { await page.evaluate(() => document.activeElement?.blur()); await page.waitForTimeout(1200); raw[id] = await page.screenshot(); };
    return { page, at, go, rise, shot, done: () => context.close() };
  };
  const wants = (id) => args.only.includes(id);

  if (wants("welcome")) { const p = await phone(null); await p.at("welcome-login").waitFor({ timeout: 60_000 }); await p.page.waitForTimeout(2000); await p.shot("welcome"); await p.done(); }
  const p = await phone(w.customer);
  if (wants("home")) { await p.at("impact-card").waitFor({ timeout: 60_000 }); await p.rise(p.page.getByText(/^Good morning, Thomas/).locator("visible=true").last(), 12); await p.shot("home"); }
  if (wants("stores")) {
    await p.go("/marketplace");
    await p.page.getByText("Same-Day Stores", { exact: true }).locator("visible=true").last().waitFor({ timeout: 30_000 });
    await p.page.getByTestId("store-walmart").locator("visible=true").last().waitFor({ timeout: 30_000 });
    await p.shot("stores");
  }
  if (wants("store")) {
    await p.go("/shop/target");
    for (const id of q(`select id from chain_items where chain_id = 'target' and sku in ('${SHELF.target[1][0]}', '${SHELF.target[2][0]}')`).split("\n")) { await p.at(`add-${id}`).click(); await p.page.waitForTimeout(500); }
    await p.page.getByText("Target", { exact: true }).locator("visible=true").last().waitFor({ timeout: 30_000 });
    await p.rise(p.page.getByText("Order by 4 PM", { exact: false }).locator("visible=true").last(), 90); await p.shot("store");
  }
  if (wants("book")) { await p.go("/schedule?bags=3"); await p.rise(p.page.getByText("3 bags", { exact: true }).locator("visible=true").last(), 330); await p.shot("book"); }
  if (wants("follow")) {
    q(`begin; set local session_replication_role = replica;
      insert into orders (id, user_id, address_id, stage, bag_count, created_at, scheduled_for, counted_at, payment_status) select 'a5000000-0000-4000-8000-000000000009', '${w.customer.id}', a.id, 'driver_enroute_delivery', 2, (${TODAY} - 2 + time '17:12') at time zone 'America/Los_Angeles', (${TODAY} - 1 + time '08:00') at time zone 'America/Los_Angeles', (${TODAY} - 1 + time '13:40') at time zone 'America/Los_Angeles', 'charged' from addresses a where a.user_id = '${w.customer.id}' and a.label = 'Home'; commit`);
    await p.go("/activity"); await p.shot("follow");
  }
  if (wants("impact")) { await p.go("/impact"); await p.shot("impact"); }
  await p.done();

  if (wants("earnings")) {
    // Two weeks of made-up days. The rates are the shape of a real one, and not what anyone has been promised.
    q(`update app_settings set value = value || '{"enabled": true}' where key = 'driver_pay'`);
    q(`begin; set local session_replication_role = replica;
      insert into private.driver_ledger (driver_id, kind, amount_cents, source, earned_at) select '${w.driver.id}', k.kind, k.cents, 'shot:' || d || ':' || k.n, (${TODAY} - d + time '09:10') at time zone 'America/Los_Angeles' + k.n * interval '11 minutes'
      from generate_series(0, 4) d, (values ('laundry', 600, 1), ('laundry', 600, 2), ('store', 500, 3), ('tip', 500, 4), ('laundry', 600, 5), ('store', 500, 6), ('tip', 300, 7)) k(kind, cents, n); commit`);
    const d = await phone(w.driver); await d.go("/earnings"); await d.shot("earnings"); await d.done();
  }
  if (wants("drive")) {
    const people = [["Maya R.", "18 Seaview Ct", "laundry_pickup", 33.6168, -117.8902], ["Target", "3030 Harbor Blvd", "retail_store_pickup", 33.6225, -117.882], ["Chris L.", "45 Harbor View", "laundry_return", 33.6262, -117.874], ["Alex K.", "7 Crestline Way", "retail_dropoff", 33.6205, -117.866]];
    const target = q(`select id from stores where chain_id = 'target' limit 1`), s = "b5000000-0000-4000-8000-000000000009";
    q(`begin; set local session_replication_role = replica;
      insert into orders (id, user_id, address_id, stage, bag_count, scheduled_for) select o.id, '${w.shopper.id}', a.id, o.stage::order_stage, 2, now() from addresses a, (values ('a5000000-0000-4000-8000-000000000010'::uuid, 'scheduled'), ('a5000000-0000-4000-8000-000000000012', 'quality_check')) o(id, stage) where a.user_id = '${w.shopper.id}' and a.label = 'Home';
      insert into shop_orders (id, user_id, client_request_id, kind, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at) values ('${s}', '${w.shopper.id}', gen_random_uuid(), 'same_day', '7 Crestline Way', 'Newport Beach', '92660', 33.6205, -117.866, 2548, 599, 775, 197, 'confirmed', now());
      ${people.map(([who, line, kind, lat, lng], n) => `insert into stops (service_date, seq, kind, assigned_driver_id, ${/retail/.test(kind) ? "shop_order_id" : "order_id"}, store_id, customer_name, address_line, lat, lng, parcel_count, partner) values (${TODAY}, ${n + 1}, '${kind}', '${w.driver.id}', ${/retail/.test(kind) ? `'${s}'` : `'a5000000-0000-4000-8000-00000000001${n}'`}, ${kind === "retail_store_pickup" ? `'${target}'` : "null"}, '${who}', '${line}', ${lat}, ${lng}, 1, ${/retail/.test(kind) ? "'Target'" : "null"});`).join("\n")} commit`);
    const d = await phone(w.driver);
    await d.go("/manifest");
    for (const said of ["Go online", "Accept route"]) { const b = d.page.getByText(said).locator("visible=true").last(); if (await b.count()) { await b.click(); await d.page.waitForTimeout(5000); } }
    await d.rise(d.page.getByText(/of 4 stops/).locator("visible=true").last(), 16); await d.shot("drive"); await d.done();
  }
  return raw;
}

/** The caption, and the screen inside a plain phone. No maker's name or shape on it. */
async function frame({ raw, browser, args }) {
  const bad = [];
  const bar = `<svg width="66" height="14" viewBox="0 0 66 14" fill="#0f1a2e"><rect y="8" width="3" height="5" rx="1"/><rect x="5" y="6" width="3" height="7" rx="1"/><rect x="10" y="3" width="3" height="10" rx="1"/><rect x="15" width="3" height="13" rx="1"/><rect x="42.5" y=".5" width="20" height="12" rx="3.5" fill="none" stroke="#0f1a2e" opacity=".45"/><rect x="44" y="2" width="17" height="9" rx="2.2"/><path d="M31.5 2.2c2.700 0 5.100 1 7 2.800l-1.400 1.500a8 8 0 0 0-11.200 0L24.500 5a10 10 0 0 1 7-2.800zm0 4.300c1.500 0 2.900.6 4 1.600l-4 4.300-4-4.300c1.100-1 2.500-1.600 4-1.600z"/></svg>`;
  for (const size of SIZES) {
    const dir = path.join(args.out, size.id), W = size.width / 3, H = size.height / 3;
    fs.mkdirSync(dir, { recursive: true });
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 3 });
    // The phone is as tall as what's left under the caption.
    const tall = H - 158 - 26, k = tall / (GLASS.height + 50 + 24 + 20);
    for (const shot of SHOTS.filter((s) => args.only.includes(s.id))) {
      await page.setContent(`<style>*{margin:0;box-sizing:border-box}body{width:${W}px;height:${H}px;overflow:hidden;background:linear-gradient(170deg,#eef3fb,#d6e2f4);font-family:Inter,"SF Pro Display","Helvetica Neue",Arial,sans-serif;color:#14284b;text-align:center}
        h1{font-size:31px;letter-spacing:-.9px;line-height:1.1;padding:${shot.title.includes("<br>") ? 30 : 48}px 14px 0;font-weight:800}p{font-size:16.5px;color:#43557a;margin-top:9px;font-weight:500}header{height:158px}
        .p{width:${GLASS.width + 20}px;height:${GLASS.height + 94}px;background:#0c111b;border-radius:60px;padding:10px;transform:scale(${k});transform-origin:top center;position:absolute;left:50%;margin-left:-${(GLASS.width + 20) / 2}px;top:158px;box-shadow:0 26px 60px rgba(20,40,75,.28)}
        .g{border-radius:50px;overflow:hidden;height:100%;position:relative;background:#F5F7FA}.g img{width:100%;display:block}.s{height:50px;display:flex;align-items:center;justify-content:space-between;padding:10px 28px 0 40px;font-size:17px;color:#0f1a2e}.f{height:24px;background:${["welcome", "store"].includes(shot.id) ? "#F5F7FA" : "#fff"}}.f:after{content:"";position:absolute;bottom:8px;left:50%;width:138px;height:5px;margin-left:-69px;border-radius:3px;background:#0f1a2e}</style>
        <header><h1>${shot.title}</h1><p>${shot.says}</p></header><div class="p"><div class="g"><div class="s"><b>9:41</b>${bar}</div><img src="data:image/png;base64,${raw[shot.id].toString("base64")}"><div class="f"></div></div></div>`);
      await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
      const bytes = await page.screenshot({ type: "png" }), file = `${SHOTS.indexOf(shot) + 1}-${shot.id}.png`;
      fs.writeFileSync(path.join(dir, file), bytes);
      bad.push(...problems(bytes, size).map((p) => `${size.id}/${file}: ${p}`));
    }
    await page.close();
  }
  return bad;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
