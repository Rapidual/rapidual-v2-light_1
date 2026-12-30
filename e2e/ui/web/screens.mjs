/**
 * Opens every screen in the app twice: light at normal text, then dark at iOS's largest text.
 * A screen fails if it crashes, never finishes loading, shows a broken word, or runs text past the edge or cuts it off.
 * A screen that isn't in the list fails too, so a new one can't slip by.
 */
import fs from "node:fs";
import path from "node:path";
import { PASSWORD, sql } from "../people.mjs";

const LARGEST = 3.571;
/** Every file in app/ that draws a screen, as `/shop/[store]`. */
const screensIn = (dir, at = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return screensIn(path.join(dir, e.name), /^\(.*\)$/.test(e.name) ? at : `${at}/${e.name}`);
  if (!e.name.endsWith(".tsx") || e.name === "_layout.tsx" || e.name === "+not-found.tsx") return [];
  return [e.name === "index.tsx" ? at || "/" : `${at}/${e.name.replace(".tsx", "")}`];
});

export function screenList(w, db) {
  const one = (q) => sql(db, q);
  const order = one(`select id from orders where user_id = '${w.customer.id}' order by created_at limit 1`);
  const shopOrder = one(`select id from shop_orders where user_id = '${w.shopper.id}' and kind = 'same_day' order by created_at limit 1`);
  const stop = one(`select id from stops where assigned_driver_id = '${w.driver.id}' limit 1`);
  const today = one("select (now() at time zone 'America/Los_Angeles')::date");
  return [
    { who: null, routes: { "/welcome": "/welcome", "/login": "/login", "/signup": "/signup", "/reset": "/reset" } },
    { who: w.customer, routes: {
      "/": "/", "/schedule": "/schedule?bags=2", "/marketplace": "/marketplace", "/activity": "/activity", "/profile": "/profile", "/track": `/track?id=${order}`, "/receipt/[id]": `/receipt/${order}`,
      "/bag-tags/[id]": `/bag-tags/${order}`, "/report/[id]": `/report/${order}`, "/rate/[id]": `/rate/${order}`, "/make-right/[id]": `/make-right/${order}`, "/addresses": "/addresses", "/address/search": "/address/search",
      "/address/confirm": "/address/confirm", "/address/door": `/address/door?id=${one(`select id from addresses where user_id = '${w.customer.id}' and label = 'Home' limit 1`)}`, "/address/waitlist": "/address/waitlist?zip=90210", "/payment-methods": "/payment-methods", "/notifications": "/notifications", "/recurring": "/recurring", "/refer": "/refer",
      "/rewards": "/rewards", "/impact": "/impact", "/my-details": "/my-details", "/onboarding": "/onboarding", "/legal": "/legal", "/become-a-driver": "/become-a-driver", "/sell": "/sell",
      "/delete-account": "/delete-account", "/pickup-now": "/pickup-now", "/shop/cart": "/shop/cart", "/shop/[chain]": `/shop/${w.chain}`, "/shop/item/[id]": `/shop/item/${w.towel}`,
      "/orders/[orderId]": `/orders/${order}`, "/help/[id]": `/help/${order}`,
    } },
    { who: w.shopper, routes: { "/": "/", "/activity": "/activity", "/shop/order/[id]": `/shop/order/${shopOrder}`, "/shop/report/[id]": `/shop/report/${shopOrder}` } },
    { who: w.driver, routes: {
      "/manifest": "/manifest", "/earnings": "/earnings", "/earnings/pay": "/earnings/pay", "/earnings/day/[serviceDate]": `/earnings/day/${today}`, "/earnings/week/[weekStart]": `/earnings/week/${one("select date_trunc('week', now() at time zone 'America/Los_Angeles')::date")}`,
      "/stop/[id]": `/stop/${stop}`, "/stops/[stopId]": `/stops/${stop}`, "/route-map": "/route-map", "/load": "/load", "/drive-account": "/drive-account", "/papers": "/papers", "/benefits": "/benefits", "/incident": "/incident",
    } },
    { who: w.staff, routes: {
      "/washhq": "/washhq", "/washhq/[orderId]": `/washhq/${order}`, "/washhq-account": "/washhq-account", "/dispatch": "/dispatch", "/approvals": "/approvals", "/stores": "/stores", "/reports": "/reports", "/numbers": "/numbers", "/impact-proof": "/impact-proof", "/updates": "/updates", "/codes": "/codes", "/books": "/books", "/driver-records/[tab]": "/driver-records/health",
      "/pickup-days": "/pickup-days", "/on-demand": "/on-demand", "/shop-orders": "/shop-orders", "/same-day": "/same-day", "/same-day/stores": "/same-day/stores", "/same-day/branches": "/same-day/branches", "/same-day/import": `/same-day/import?chain=${w.chain}`, "/same-day/[chain]": `/same-day/${w.chain}`, "/room": "/room", "/buildings": "/buildings", "/driver-pay": "/driver-pay", "/neighbors": "/neighbors", "/laundry-orders": "/laundry-orders", "/laundry-order/[id]": `/laundry-order/${order}`, "/live": "/live", "/replay": "/replay", "/admin-account": "/admin-account",
    } },
    { who: w.owner, routes: { "/desk": "/desk", "/building-report": "/building-report", "/building-account": "/building-account", "/store-orders": "/store-orders", "/store-products": "/store-products", "/my-store": "/my-store", "/store-account": "/store-account", "/product-edit": `/product-edit?id=${w.mug}`, "/store-edit": "/store-edit", "/store-pay": "/store-pay", "/store-upload": "/store-upload", "/stock-scan": "/stock-scan" } },
  ];
}
/** The component gallery is for designers. A release build never links to it. */
const NOT_FOR_PEOPLE = ["/gallery", "/+native-intent"];

/** Runs in the page. What a person would see as broken. */
const problems = () => {
  const out = [];
  const seen = (e) => {
    for (let x = e; x; x = x.parentElement) {
      const s = getComputedStyle(x);
      if (s.opacity === "0" || s.visibility === "hidden" || s.display === "none") return false;
      if (/auto|scroll/.test(s.overflowX) && x.scrollWidth > x.clientWidth + 2) return false;
    }
    return true;
  };
  for (const e of document.querySelectorAll("[dir=auto],input,textarea")) {
    const r = e.getBoundingClientRect(), words = (e.textContent || e.placeholder || "").trim();
    if (!r.width || !words || !seen(e)) continue;
    const say = (what) => out.push(`${what}: "${words.slice(0, 50)}"`);
    if (/\b(undefined|NaN|Infinity)\b|\[object |Invalid Date/.test(words)) say("a broken word");
    if (r.right > innerWidth + 1 || r.left < -1) say("runs past the edge");
    else if (e.scrollWidth > e.clientWidth + 3 && e.clientWidth > 0 && getComputedStyle(e).display !== "inline") say("cut off");
    else if (r.width < 34 && words.length > 3 && r.height > 120) say("squeezed to one letter a line");
  }
  if (document.querySelector('[data-testid="crash-screen"]')) out.push("it crashed");
  if (!(document.body.innerText || "").trim()) out.push("blank");
  return [...new Set(out)];
};
const loading = () => [...document.querySelectorAll('[aria-label^="Loading"],[data-testid$="-loading"]')].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; });

export async function checkScreens(browser, { url, world, db, app, out, pictures }) {
  const real = new Set(screensIn(app));
  // One that's on its way in another pull request can be listed early.
  const groups = screenList(world, db).map((g) => ({ ...g, routes: Object.fromEntries(Object.entries(g.routes).filter(([s]) => real.has(s))) }));
  const listed = new Set(groups.flatMap((g) => Object.keys(g.routes)));
  const missing = [...real].filter((s) => !listed.has(s) && !NOT_FOR_PEOPLE.includes(s));
  const failures = missing.map((s) => ({ screen: s, look: "", said: "isn't in the list in e2e/ui/web/screens.mjs" }));
  let count = 0;
  for (const look of [{ name: "light", dark: false, scale: 1 }, { name: "dark, largest text", dark: true, scale: LARGEST }]) {
    await Promise.all(groups.map(async ({ who, routes }) => {
      const context = await browser.newContext({ viewport: { width: 393, height: look.scale > 1 ? 2400 : 852 }, deviceScaleFactor: 1, colorScheme: look.dark ? "dark" : "light", timezoneId: "America/Los_Angeles", geolocation: { latitude: 33.6162, longitude: -117.8906 }, permissions: ["geolocation"] });
      const page = await context.newPage();
      let crash = null;
      page.on("pageerror", (e) => { if (!/is not available on web/.test(e.message)) crash = e.message.split("\n")[0]; });
      if (who) {
        await page.goto(url);
        await page.getByTestId("welcome-login").click();
        await page.getByTestId("login-email").fill(who.email);
        await page.getByTestId("login-password").fill(PASSWORD);
        await page.getByTestId("login-submit").click();
        await page.getByTestId("tab-account").waitFor({ timeout: 30000 });
      }
      for (const [screen, at] of Object.entries(routes)) {
        crash = null;
        await page.goto(`${url}${at}${at.includes("?") ? "&" : "?"}fs=${look.scale}`);
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => undefined);
        await page.waitForTimeout(500);
        let said = [];
        if (await page.waitForFunction(`!(${loading})()`, null, { timeout: 8000 }).then(() => false, () => true)) said.push("never finished loading");
        said.push(...await page.evaluate(problems));
        if (crash) said.push(`threw: ${crash}`);
        count += 1;
        const file = `screen-${screen.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}-${look.dark ? "dark-large" : "light"}.png`;
        if (said.length || pictures) await page.screenshot({ path: path.join(out, file) });
        failures.push(...said.map((s) => ({ screen, look: look.name, said: s })));
      }
      await context.close();
    }));
  }
  return { count, failures };
}
