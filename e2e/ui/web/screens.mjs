/**
 * Opens every screen in the app three times: light at normal text, dark at iOS's largest text, and on the smallest iPhone.
 * A screen fails if it crashes, never finishes loading, shows a broken word, or runs text past the edge or cuts it off.
 * So does text too faint to read, or a button VoiceOver has no name for.
 * A screen that isn't in the list fails too, so a new one can't slip by.
 */
import fs from "node:fs";
import path from "node:path";
import { PASSWORD, sql } from "../people.mjs";

const LARGEST = 3.571;
/** The last is an iPhone SE at the largest size on the ordinary text slider, which is how a lot of people have it. */
const LOOKS = [
  { name: "light", dark: false, scale: 1, width: 393, height: 852, file: "light" },
  { name: "dark, largest text", dark: true, scale: LARGEST, width: 393, height: 2400, file: "dark-large" },
  { name: "light, largest text", dark: false, scale: LARGEST, width: 393, height: 2400, file: "light-large" },
  { name: "iPhone SE, large text", dark: false, scale: 1.353, width: 375, height: 667, file: "se" },
];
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
    { who: null, routes: { "/welcome": "/welcome", "/login": "/login", "/signup": "/signup", "/reset": "/reset", "/look": "/look" } },
    { who: w.customer, routes: {
      "/": "/", "/schedule": "/schedule?bags=2", "/marketplace": "/marketplace", "/activity": "/activity", "/profile": "/profile", "/track": `/track?id=${order}`, "/receipt/[id]": `/receipt/${order}`,
      "/bag-tags/[id]": `/bag-tags/${order}`, "/report/[id]": `/report/${order}`, "/rate/[id]": `/rate/${order}`, "/make-right/[id]": `/make-right/${order}`, "/addresses": "/addresses", "/address/search": "/address/search",
      "/address/confirm": "/address/confirm", "/address/door": `/address/door?id=${one(`select id from addresses where user_id = '${w.customer.id}' and label = 'Home' limit 1`)}`, "/address/waitlist": "/address/waitlist?zip=90210", "/payment-methods": "/payment-methods", "/notifications": "/notifications", "/recurring": "/recurring", "/refer": "/refer",
      "/rewards": "/rewards", "/impact": "/impact", "/my-details": "/my-details", "/onboarding": "/onboarding", "/legal": "/legal", "/become-a-driver": "/become-a-driver", "/sell": "/sell",
      "/delete-account": "/delete-account", "/pickup-now": "/pickup-now", "/shop/cart": "/shop/cart", "/shop/[chain]": `/shop/${w.chain}`, "/shop/item/[id]": `/shop/item/${w.towel}`, "/driver": "/driver",
      "/orders/[orderId]": `/orders/${order}`, "/help/[id]": `/help/${order}`,
    } },
    { who: w.shopper, routes: { "/": "/", "/activity": "/activity", "/shop/order/[id]": `/shop/order/${shopOrder}`, "/shop/report/[id]": `/shop/report/${shopOrder}` } },
    { who: w.driver, routes: {
      "/manifest": "/manifest", "/driver": "/driver", "/earnings": "/earnings", "/earnings/pay": "/earnings/pay", "/earnings/day/[serviceDate]": `/earnings/day/${today}`, "/earnings/week/[weekStart]": `/earnings/week/${one("select date_trunc('week', now() at time zone 'America/Los_Angeles')::date")}`,
      "/stop/[id]": `/stop/${stop}`, "/stops/[stopId]": `/stops/${stop}`, "/route-map": "/route-map", "/load": "/load", "/drive-account": "/drive-account", "/papers": "/papers", "/benefits": "/benefits", "/incident": "/incident",
    } },
    { who: w.staff, routes: {
      "/washhq": "/washhq", "/washhq/[orderId]": `/washhq/${order}`, "/washhq-account": "/washhq-account", "/dispatch": "/dispatch", "/approvals": "/approvals", "/stores": "/stores", "/reports": "/reports", "/numbers": "/numbers", "/impact-proof": "/impact-proof", "/updates": "/updates", "/codes": "/codes", "/books": "/books", "/switches": "/switches", "/driver-records/[tab]": "/driver-records/health",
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
  // Anything you can press or type in has a name VoiceOver can say.
  for (const e of document.querySelectorAll('[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],button,a[href],input,textarea')) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height || !seen(e) || e.closest('[aria-hidden=true]') || e.type === "file") continue;
    const words = (e.getAttribute("aria-label") || e.textContent || "").trim(), id = e.dataset.testid || e.closest("[data-testid]")?.dataset.testid || "?";
    if (!/[\p{L}\p{N}]/u.test(words)) out.push(`nothing for VoiceOver to say: ${id}`);
  }
  // Text has to stand out from what's behind it: 4.5 to 1, or 3 to 1 when it's big. Gray on a control that's off doesn't count.
  const rgba = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return [m[0], m[1], m[2], m[3] ?? 1]; };
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]));
  const light = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const behind = (e) => {
    const layers = [];
    for (let n = e; n; n = n.parentElement) {
      const st = getComputedStyle(n);
      if (st.backgroundImage !== "none" || (n !== e && [...n.children].some((k) => k.tagName === "IMG" || k.querySelector?.("img,svg,canvas,video") && getComputedStyle(k).position === "absolute"))) return null;
      const c = rgba(st.backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] === 1) break;
    }
    if (!layers.length || layers.at(-1)[3] !== 1) return null;
    return layers.reverse().reduce((under, c) => over(c, under), [0, 0, 0]);
  };
  for (const e of document.querySelectorAll("[dir=auto]")) {
    const r = e.getBoundingClientRect(), words = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
    if (!r.width || !/[\p{L}\p{N}]/u.test(words) || !seen(e) || e.closest("[aria-disabled=true]")) continue;
    let faded = 1;
    for (let n = e; n; n = n.parentElement) faded *= Number(getComputedStyle(n).opacity);
    const back = behind(e), st = getComputedStyle(e), size = parseFloat(st.fontSize), big = size >= 24 || (size >= 18.66 && Number(st.fontWeight) >= 700);
    if (!back || faded < 0.05) continue;
    const c = rgba(st.color), front = over([c[0], c[1], c[2], c[3] * faded], back), [hi, lo] = [light(front), light(back)].sort((a, b) => b - a), ratio = (hi + 0.05) / (lo + 0.05);
    if (ratio < (big ? 3 : 4.5) - 0.05) out.push(`hard to read, ${ratio.toFixed(1)} to 1: "${words.slice(0, 40)}"`);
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
  for (const look of LOOKS) {
    await Promise.all(groups.map(async ({ who, routes }) => {
      const context = await browser.newContext({ viewport: { width: look.width, height: look.height }, deviceScaleFactor: 1, colorScheme: look.dark ? "dark" : "light", timezoneId: "America/Los_Angeles", geolocation: { latitude: 33.6162, longitude: -117.8906 }, permissions: ["geolocation"] });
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
        // A slow computer can still be drawing the first one. Blank for eight seconds is blank.
        await page.waitForFunction('document.body.innerText.trim() !== ""', null, { timeout: 8000 }).catch(() => undefined);
        let said = [];
        if (await page.waitForFunction(`!(${loading})()`, null, { timeout: 8000 }).then(() => false, () => true)) said.push("never finished loading");
        said.push(...await page.evaluate(problems));
        if (crash) said.push(`threw: ${crash}`);
        count += 1;
        const file = `screen-${screen.replace(/\W+/g, "-").replace(/^-|-$/g, "") || "home"}-${look.file}.png`;
        if (said.length || pictures) await page.screenshot({ path: path.join(out, file) });
        failures.push(...said.map((s) => ({ screen, look: look.name, said: s })));
      }
      await context.close();
    }));
  }
  return { count, failures };
}
