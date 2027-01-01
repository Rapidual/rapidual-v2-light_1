/**
 * An admin takes a product feed from a file to the shelf. Maestro can't pick a file on an iPhone,
 * so this one runs only on the web build. Null when it passed.
 */
import { PASSWORD, sql } from "../people.mjs";

const FEED = [
  "SKU,Product Name,Google Product Category,Price,Link,Image Link,Shipping Weight",
  'F1,Blue bowl,"Home & Garden > Kitchen",12.50 USD,https://example.test/f1,https://photos.example.test/good.png,2 lb',
  'F2,Blue plate,"Home & Garden > Kitchen",9.00 USD,https://example.test/f2,https://photos.example.test/moved.png,1 lb',
  'F3,Tiny photo cup,"Home & Garden > Kitchen",8.00 USD,https://example.test/f3,https://photos.example.test/tiny.png,1 lb',
  'F4,Lost photo cup,"Home & Garden > Kitchen",8.00 USD,https://example.test/f4,https://photos.example.test/nothing.png,1 lb',
  'F5,Sneaky photo cup,"Home & Garden > Kitchen",8.00 USD,https://example.test/f5,https://photos.example.test/inside.png,1 lb',
  'F6,Sudafed 24 count,"Health",11.00 USD,https://example.test/f6,https://photos.example.test/good.png,1 lb',
  'F7,Cabernet Sauvignon 750 ml,"Drinks",19.00 USD,https://example.test/f7,https://photos.example.test/good.png,3 lb',
  'F8,Oak dresser,"Furniture",189.00 USD,https://example.test/f8,https://photos.example.test/good.png,95 lb',
  "F9,No price,Home,,https://example.test/f9,https://photos.example.test/good.png,1 lb",
].join("\n");

export async function importItems(browser, { url, world: w, db, shot = async () => undefined }) {
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, colorScheme: "light", timezoneId: "America/Los_Angeles" });
  const page = await context.newPage();
  const id = (name) => page.getByTestId(name).locator("visible=true").last();
  const tap = async (name) => { await id(name).click({ timeout: 20000 }); await page.waitForTimeout(400); };
  const items = () => sql(db, `select string_agg(sku || ' ' || status || ' ' || coalesce(image_problem, 'ok'), ', ' order by sku) from chain_items where chain_id = '${w.chain}' and sku ~ '^F'`);
  try {
    await page.goto(url);
    await tap("welcome-login");
    await id("login-email").fill(w.staff.email); await id("login-password").fill(PASSWORD);
    await tap("login-submit"); await tap("tab-account"); await tap("mode-admin");
    await id("dispatch-screen").waitFor({ timeout: 30000 });
    await page.goto(`${url}/same-day/import?chain=${w.chain}`);
    await id("import-pick").waitFor({ timeout: 30000 });
    await page.waitForTimeout(1500);
    await shot(page, "1-pick");
    const chooser = page.waitForEvent("filechooser", { timeout: 20000 });
    await id("import-pick").click();
    await (await chooser).setFiles({ name: "feed.csv", mimeType: "text/csv", buffer: Buffer.from(FEED) });
    await id("import-refused").waitFor({ timeout: 20000 });
    await shot(page, "2-check");
    const refused = await id("import-refused").innerText();
    for (const [name, why] of [["Sudafed", "ID check"], ["Cabernet", "alcohol"], ["dresser", "40 pounds"]]) if (!refused.includes(name) || !refused.includes(why)) return `the check doesn't say why ${name} was refused: ${refused.replace(/\n+/g, " | ")}`;
    if (!(await id("import-problems").innerText()).includes("Line 10")) return "a line with no price isn't listed to fix";
    if (items()) return "it saved something before being asked";
    await tap("import-save");
    await id("import-look").waitFor({ timeout: 60000 });
    await page.waitForTimeout(1500);
    await shot(page, "3-look");
    const before = items();
    const want = "F1 draft ok, F2 draft ok, F3 draft The photo is too small: 60 by 60., F4 draft The photo's link is broken., F5 draft We couldn't find the site the photo is on.";
    if (before !== want) return `the items are "${before}"`;
    const ours = sql(db, `select count(*) from chain_items i join storage.objects o on o.name = i.image_path and o.bucket_id = 'retail-assets' where i.chain_id = '${w.chain}' and i.sku in ('F1', 'F2')`);
    if (ours !== "2") return `${ours} of 2 photos are in our storage`;
    await tap("import-publish");
    await id("import-done").waitFor({ timeout: 20000 });
    await shot(page, "4-done");
    const live = sql(db, `select string_agg(sku, ' ' order by sku) from chain_items where chain_id = '${w.chain}' and sku ~ '^F' and status = 'live'`);
    return live === "F1 F2" ? null : `on sale: "${live}"`;
  } catch (e) {
    await shot(page, "failed").catch(() => undefined);
    return e.message.split("\n")[0];
  } finally {
    await context.close();
  }
}
