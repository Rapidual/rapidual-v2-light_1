/**
 * A driver in a parking garage: goes online with signal, loses it, does a whole pickup, and drives out.
 * Maestro can't turn an iPhone's signal off, so this one runs only on the web build. Null when it passed.
 */
import { PASSWORD, sql } from "../people.mjs";

export async function driverWithoutSignal(browser, { url, world: w, db, order, tags }) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, timezoneId: "America/Los_Angeles", geolocation: { latitude: 33.6162, longitude: -117.8906 }, permissions: ["geolocation"] });
  const page = await context.newPage();
  const id = (name) => page.getByTestId(name).locator("visible=true").last();
  const tap = async (name) => { await id(name).click({ timeout: 20000 }); await page.waitForTimeout(400); };
  const status = () => sql(db, `select status from stops where order_id = '${order}' and kind = 'laundry_pickup'`);
  try {
    await page.goto(url);
    await tap("welcome-login");
    await id("login-email").fill(w.driver.email); await id("login-password").fill(PASSWORD);
    await tap("login-submit"); await tap("tab-account"); await tap("mode-driver"); await tap("go-live"); await tap("accept-route-button"); await tap("open-next-stop");
    await context.setOffline(true);
    await tap("stop-here");
    for (const tag of tags) { await id("bag-tag-input").fill(tag); await tap("bag-tag-submit"); await page.getByText(`${tag} scanned`).last().waitFor({ timeout: 20000 }); }
    const box = await id("stop-confirm").boundingBox();
    await page.mouse.move(box.x + 30, box.y + 30); await page.mouse.down(); await page.mouse.move(box.x + box.width - 5, box.y + 30, { steps: 20 }); await page.mouse.up();
    await id("aboard").waitFor({ timeout: 20000 });
    await id("pending-work").waitFor({ timeout: 5000 });
    if (status() === "completed") return "the server heard about it with no signal, so this proved nothing";
    // Out of the garage, and ordering lunch. Nobody opens the route again.
    await context.setOffline(false);
    for (let i = 0; i < 40 && status() !== "completed"; i++) await page.waitForTimeout(1000);
    if (status() !== "completed") return `the pickup never reached the server. It still says ${status()}`;
    const scans = sql(db, `select count(*) from stop_scans where stop_id = (select id from stops where order_id = '${order}' and kind = 'laundry_pickup')`);
    return scans === String(tags.length) ? null : `the server has ${scans} scans for ${tags.length} bags`;
  } catch (e) {
    return e.message.split("\n")[0];
  } finally {
    await context.close();
  }
}
