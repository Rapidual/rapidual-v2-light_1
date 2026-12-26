/**
 * An admin takes the Same-Day numbers to a spreadsheet. A phone opens its share sheet for this, and a browser
 * downloads it, so this one runs only on the web build. Null when it passed.
 */
import { readFileSync } from "node:fs";
import { PASSWORD, sql } from "../people.mjs";

export async function exportNumbers(browser, { url, world: w, db, shot = async () => undefined }) {
  const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, timezoneId: "America/Los_Angeles", acceptDownloads: true });
  const page = await context.newPage();
  const id = (name) => page.getByTestId(name).locator("visible=true").last();
  const tap = async (name) => { await id(name).click({ timeout: 20000 }); await page.waitForTimeout(400); };
  try {
    await page.goto(url);
    await tap("welcome-login");
    await id("login-email").fill(w.staff.email); await id("login-password").fill(PASSWORD);
    await tap("login-submit"); await tap("tab-account"); await tap("mode-admin");
    await id("dispatch-screen").waitFor({ timeout: 30000 });
    await page.goto(`${url}/numbers`);
    await id("export-orders").scrollIntoViewIfNeeded({ timeout: 30000 });
    await page.waitForTimeout(800);
    await shot(page, "panel");
    const waiting = page.waitForEvent("download", { timeout: 20000 });
    await id("export-orders").click();
    const file = await waiting, csv = readFileSync(await file.path(), "utf8").trim().split("\r\n");
    if (!/^same-day-orders-test-\d{4}-\d\d-\d\d-to-\d{4}-\d\d-\d\d\.csv$/.test(file.suggestedFilename())) return `the file is called ${file.suggestedFilename()}`;
    const done = sql(db, "select count(*) from shop_orders o join private.shop_payments p on p.order_id = o.id where o.kind = 'same_day' and o.delivery = 'delivered' and p.status = 'captured' and not p.live_money and o.deliver_on > current_date - 30");
    if (csv.length - 1 !== Number(done)) return `${csv.length - 1} lines for ${done} finished orders`;
    const mine = csv.find((l) => l.includes(w.chain_name));
    if (!mine || !mine.includes(",test,") || !mine.includes("52.32")) return `the order's line is "${mine}"`;
    if (/Test St|Sam Test|94955/.test(csv.join())) return "somebody's name, address, or phone is in it";
    // There's no measured route here, so it has to say so and hand over nothing.
    await id("export-routes").click();
    await id("export-error").waitFor({ timeout: 10000 });
    return (await id("export-error").innerText()).includes("No route has been measured") ? null : "it doesn't say why there are no routes";
  } catch (e) {
    await shot(page, "failed").catch(() => undefined);
    return e.message.split("\n")[0];
  } finally {
    await context.close();
  }
}
