/**
 * How long people wait, in numbers. The same taps, the same way, every time, so two builds can be compared:
 *
 *   node e2e/ui/speed.mjs --build DIR [--label before]
 *
 * It uses the web build, with the processor slowed 4 times and 120 milliseconds added to every request, like a phone on LTE.
 * The times aren't an iPhone's. The difference between two builds is what counts. Results go in speed-results/<label>.json.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { startStack } from "../stack.mjs";
import { PASSWORD, makeWorld, placedShopOrder, sql } from "./people.mjs";

const option = (name, otherwise) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : otherwise);
const label = option("--label", "now"), site = path.resolve(option("--build", "ui-results/app")), OUT = path.resolve("speed-results");
const TIMES = Number(option("--times", 7));
fs.mkdirSync(OUT, { recursive: true });
const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];

const stack = await startStack({ out: OUT, needed: ["stripe-payment-methods", "stripe-webhook", "quote-laundry", "delete-account"], site, delay: 120 });
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), args: ["--no-sandbox", "--no-proxy-server"] });
try {
  const w = await makeWorld(stack);
  sql(stack.db, `insert into orders (user_id, address_id, route_id, stage, bag_count, scheduled_for, preferences, payment_status, stripe_payment_method_id)
    select '${w.customer.id}', a.id, d.route_id, 'scheduled', 2, d.starts_at, '{}', 'method_saved', 'pm_local_ui' from addresses a, lateral available_pickup_days(a.id, 1) d where a.user_id = '${w.customer.id}' limit 1`);
  placedShopOrder(stack.db, w);
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, timezoneId: "America/Los_Angeles" });
  const page = await context.newPage();
  await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const at = (id) => page.getByTestId(id).locator("visible=true").last();
  const words = (t) => page.getByText(t).locator("visible=true").last();
  await page.goto(stack.url);
  await at("welcome-login").click(); await at("login-email").fill(w.customer.email); await at("login-password").fill(PASSWORD); await at("login-submit").click();
  await at("tab-account").waitFor({ timeout: 60_000 }); await page.waitForTimeout(6000);

  const TOWEL = `Red towel ${w.run}`, shelf = (name) => page.getByTestId("store-screen").last().getByText(name);
  const found = {};
  const add = (name, ms, asked) => { (found[name] ??= { ms: [], asked: [] }).ms.push(ms); found[name].asked.push(asked); };
  const step = async (name, go, ready) => {
    const from = stack.asked.length, t = performance.now();
    await go();
    await ready.waitFor({ timeout: 30_000 }).catch(async (e) => { await page.screenshot({ path: path.join(OUT, "stuck.png") }); throw new Error(`${name}: ${e.message.split("\n")[0]}`); });
    const ms = performance.now() - t;
    await page.waitForTimeout(1800);
    add(name, ms, stack.asked.length - from);
  };
  const back = async () => { await page.goBack(); await page.waitForTimeout(1200); };
  let launch = [];
  for (let i = 0; i < TIMES; i++) {
    const from = stack.asked.length;
    // Something that comes only from the server, so an empty frame doesn't count.
    await step("Open the app, to a Home you can use", () => page.goto(stack.url, { waitUntil: "commit" }), words("Home").first());
    await page.waitForTimeout(2500);
    launch = stack.asked.slice(from);
    found["Open the app, to a Home you can use"].asked[i] = launch.length;
    await step("Shop, to the stores", () => at("tab-shop").click(), words(w.chain_name).first());
    await step("A store, to its products", () => at(`store-${w.chain}`).click(), shelf(TOWEL));
    await step("A product", () => shelf(TOWEL).click(), page.getByTestId("item-screen").last());
    await back(); await back();
    await step("Orders, to the list", () => at("tab-orders").click(), words("Wash · Dry · Fold"));
    await step("Track, to the order", () => words("Details").click(), words("Where your bags have been"));
    await back();
    await step("Account", () => at("tab-account").click(), words("Payment methods"));
    await step("Payment methods", () => words("Payment methods").click(), words("Add payment method"));
    await back();
    await step("Addresses", () => words("Addresses").click(), words(/412 Test St/));
    await back();
    await at("tab-home").click(); await page.waitForTimeout(500);
    await step("Book, to a price you can confirm", () => at("home-schedule").click(), words("Estimated total").or(at("wizard-next")).last());
    await at("book-close").click(); await page.waitForTimeout(900);
  }
  // The most a store's page can hold. A real one has a few hundred things, not the three above.
  sql(stack.db, `insert into chain_items (chain_id, sku, name, category, price_cents, product_url, image_path, status)
    select c.chain_id, 'shelf-' || n, 'Shelf thing ' || lpad(n::text, 3, '0'), 'Home', 500, c.product_url, c.image_path, 'live' from chain_items c, generate_series(1, 490) n where c.id = '${w.towel}'`);
  for (let i = 0; i < TIMES; i++) {
    await at("tab-shop").click(); await page.waitForTimeout(2500);
    await step("A store with 490 products, to the first ones", () => at(`store-${w.chain}`).click(), shelf("Shelf thing 001"));
    await step("Typing there, to the one it finds", () => page.getByLabel(`Search ${w.chain_name}`).last().pressSequentially("thing 490"), { waitFor: () => shelf(/^Shelf thing/).nth(1).waitFor({ state: "detached", timeout: 60_000 }) });
    await back();
  }
  const twice = Object.entries(launch.reduce((n, r) => ({ ...n, [r]: (n[r] ?? 0) + 1 }), {})).filter(([, n]) => n > 1).map(([r, n]) => `${r} x${n}`);
  const js = fs.readdirSync(path.join(site, "_expo/static/js/web")).reduce((n, f) => n + fs.statSync(path.join(site, "_expo/static/js/web", f)).size, 0);
  const rows = Object.entries(found).map(([name, r]) => ({ name, ms: Math.round(middle(r.ms)), asked: middle(r.asked) }));
  fs.writeFileSync(path.join(OUT, `${label}.json`), JSON.stringify({ rows, launch, twice, jsKB: Math.round(js / 1024) }, null, 2));
  console.table(rows); console.log("asked twice at launch:", twice); console.log("JavaScript KB", Math.round(js / 1024));
} finally {
  await browser.close(); stack.stop();
}
