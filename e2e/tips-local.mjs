/**
 * Tips on a shared tracking link, start to finish, on this machine: the real page in Chrome, the real function and webhook, the real
 * database, a fake Stripe, and a stand-in for Stripe's card form. Every way it can go, and a crowd paying at once.
 *
 *   node e2e/tips-local.mjs [--pictures]     (after supabase start)
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { mintTrackingToken } from "../packages/tracking-link/src/token.ts";
import { startStack } from "./stack.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), OUT = path.resolve("ui-results/tips"), WEB = 24640, SECRET = crypto.randomBytes(24).toString("hex"), PICTURES = process.argv.includes("--pictures");
fs.mkdirSync(OUT, { recursive: true });
process.env.TRACKING_LINK_SECRET = SECRET;
let failed = 0, stack = null, site = null, browser = null;
const check = (name, good, detail = "") => { if (!good) failed += 1; console.log(`${good ? "PASS" : "FAIL"}  ${name}${good ? "" : `\n      ${typeof detail === "string" ? detail : JSON.stringify(detail)}`}`); };
const uuid = () => crypto.randomUUID();

try {
  stack = await startStack({ out: OUT, needed: ["public-tracking", "stripe-webhook"] });
  const sql = (q) => { const r = spawnSync("psql", [stack.db, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  const flag = (v) => sql(`insert into app_settings (key, value) values ('public_tracking_links', '${JSON.stringify(v)}') on conflict (key) do update set value = excluded.value`);
  const customer = uuid(), driver = uuid(), run = customer.slice(0, 6), STREET = `${run} Secret Street`;
  sql(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
    select '00000000-0000-0000-0000-000000000000', x.id, 'authenticated', 'authenticated', x.who || '-${run}@local.test', 'no-login', now(), '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', x.name), now(), now(), '', '', '', '', false, false from (values ('${customer}'::uuid, 'tips', 'Casey Verylongname'), ('${driver}'::uuid, 'tips-driver', 'Maria Hiddenlast')) x(id, who, name);
    update profiles set is_driver = true where id = '${driver}'`);
  const address = sql(`insert into addresses (user_id, label, line1, city, state, zip, lat, lng) values ('${customer}', 'Home', '${STREET}', 'Newport Beach', 'CA', '92660', 33.62, -117.87) returning id`);
  /** A delivery that's home, and a link to it. */
  let stopNo = 0; const made = [];
  const delivered = async ({ days = 5, stage = "delivered", scope = "neighborhood" } = {}) => {
    const id = uuid(), done = stage === "delivered"; made.push(id);
    sql(`begin; set local session_replication_role = replica;
      insert into orders (id, user_id, address_id, stage, bag_count, per_bag_price, scheduled_for, paid, payment_status, amount_cents, counted_at) values ('${id}', '${customer}', '${address}', '${stage}', 2, 7, now() - interval '2 days', true, 'charged', 1300, now());
      insert into stops (service_date, seq, kind, status, assigned_driver_id, order_id, address_line, completed_at, proof_photo_path) values ((now() at time zone 'America/Los_Angeles')::date, ${(stopNo += 1)}, 'laundry_return', '${done ? "completed" : "pending"}', '${driver}', '${id}', '${STREET}', ${done ? "now()" : "null"}, ${done ? `'${driver}/door.jpg'` : "null"}); commit`);
    return { id, ...(await link(id, days, scope)) };
  };
  const link = async (order, days = 5, scope = "neighborhood") => { const m = await mintTrackingToken(SECRET); sql(`begin; select set_config('request.jwt.claims', '{"role":"service_role"}', true); select set_config('request.jwt.claim.role', 'service_role', true); select issue_order_tracking_token('${m.tokenHash}', '${order}', 'laundry', now() + interval '${days} days', '${scope}'); commit`); return { token: m.token, hash: m.tokenHash }; };
  const ask = async (body) => { const r = await fetch(`${stack.url}/functions/v1/public-tracking`, { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": body.ip ?? "10.0.0.1" }, body: JSON.stringify({ ...body, ip: undefined }) }); return { status: r.status, body: await r.json() }; };
  const tap = (token, kind = "ok", more = {}) => ({ action: "tip", token, amountCents: 400, attemptId: uuid(), confirmationToken: `ctoken_local_${kind}_${crypto.randomBytes(6).toString("hex")}`, ...more });
  const paidFor = (order) => sql(`select count(*) || ' ' || coalesce(sum(amount_cents), 0) from private.tracking_tips where order_id = '${order}' and status = 'paid'`);
  const owed = (order) => sql(`select count(*) || ' ' || coalesce(sum(l.amount_cents), 0) from private.driver_ledger l join private.tracking_tips t on l.source = 'linktip:' || t.id where t.order_id = '${order}' and l.driver_id = '${driver}'`);
  const intents = () => [...stack.stripe.made.intents.values()].filter((i) => i.metadata.kind === "link_tip"), took = (order) => { const ids = sql(`select coalesce(string_agg(id::text, ','), '') from private.tracking_tips where order_id = '${order}'`).split(","); return intents().filter((i) => ids.includes(i.metadata.tip_id) && i.status === "succeeded" && ![...stack.stripe.made.refunds.values()].some((r) => r.payment_intent === i.id)); };
  const settled = async (test) => { for (let i = 0; i < 40; i += 1) { if (test()) return true; await new Promise((r) => setTimeout(r, 150)); } return false; };

  // ── The server, asked directly ──
  flag({ enabled: false });
  const a = await delivered();
  check("with links off, a tip is refused and Stripe hears nothing", (await ask(tap(a.token))).status === 403 && intents().length === 0);
  flag({ enabled: true });
  let r = await ask(tap(a.token, "ok", { orderId: uuid(), driverId: customer, driver_id: customer }));
  check("a tip is charged, and goes to the driver who came, not the one the page named", r.status === 200 && r.body.tip.amountCents === 400 && owed(a.id) === "1 400", r);
  check("Stripe was told nothing about who, where, or what order", !/Casey|Maria|Secret|92660/.test(JSON.stringify(intents())) && !JSON.stringify(intents()).includes(a.id));
  r = await ask(tap(a.token)); check("a second is refused", r.status === 409 && r.body.code === "already" && took(a.id).length === 1, r);

  const crowd = await delivered(), other = await link(crowd.id), same = tap(crowd.token);
  const all = await Promise.all([...Array(4)].map(() => ask(same)).concat([...Array(3)].map((_, i) => ask({ ...tap(crowd.token), ip: `10.0.1.${i}` })), [...Array(5)].map((_, i) => ask({ ...tap(other.token), ip: `10.0.2.${i}` }))));
  await settled(() => paidFor(crowd.id) === "1 400" && took(crowd.id).length === 1);
  check("twelve at once, on two links: one tip, one charge, one line of pay", paidFor(crowd.id) === "1 400" && took(crowd.id).length === 1 && owed(crowd.id) === "1 400", { all: all.map((x) => [x.status, x.body.code]), paid: paidFor(crowd.id), took: took(crowd.id).length });

  const lost = await delivered(), mine = tap(lost.token);
  sql(`begin; select set_config('request.jwt.claims', '{"role":"service_role"}', true); select set_config('request.jwt.claim.role', 'service_role', true); select reserve_tracking_tip('${lost.hash}', 'x', '${mine.attemptId}', 400, '${mine.confirmationToken}'); commit`);
  r = await ask(mine); check("a server that stopped before asking Stripe picks up where it was", r.status === 200 && took(lost.id).length === 1, r);

  const hook = await delivered(), tip = tap(hook.token, "bank");
  r = await ask(tip); const bankPi = r.body.clientSecret?.split("_secret_")[0];
  check("the bank's check comes back to the page", r.status === 402 && r.body.code === "authentication_required" && owed(hook.id) === "0 0", r);
  await fetch(`${stack.stripeUrl}/v1/payment_intents/${bankPi}/confirm`, { method: "POST" });
  check("if the page is gone by then, Stripe's own message pays the driver", await settled(() => owed(hook.id) === "1 400"));
  await stack.stripe.again?.(bankPi);
  check("and a repeat changes nothing", owed(hook.id) === "1 400" && sql("select count(*) from private.backend_errors where acknowledged_at is null and source = 'stripe-webhook'") === "0", sql("select coalesce(string_agg(message, '; '), '') from private.backend_errors where acknowledged_at is null"));

  const early = await delivered({ stage: "washing" }), over = await delivered({ days: -1 }), ended = await delivered(), cards = await delivered();
  sql(`update order_tracking_tokens set revoked_at = now() where token_hash = '${ended.hash}'`);
  check("not before it's home, not on a link that's over, and not on one that was ended", (await ask(tap(early.token))).body.code === "closed" && (await ask(tap(over.token))).status === 410 && (await ask(tap(ended.token))).status === 404);
  const tries = []; for (let i = 0; i < 6; i += 1) tries.push((await ask({ ...tap(cards.token, "declined"), ip: `10.0.3.${i}` })).body.code);
  check("five cards that say no, and then no more today", tries.join() === "declined,declined,declined,declined,declined,limit", tries);
  const flood = []; for (let i = 0; i < 8; i += 1) flood.push((await ask(tap(a.token))).status); check("and a link can't be hammered", flood.at(-1) === 429, flood);

  // ── The page ──
  const env = { ...process.env, NEXT_PUBLIC_SUPABASE_URL: stack.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: "local", NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_local", NEXT_TELEMETRY_DISABLED: "1" }, web = path.join(ROOT, "apps/web"), next = path.join(ROOT, "node_modules/.bin/next"), bin = fs.existsSync(next) ? next : path.join(web, "node_modules/.bin/next");
  const built = spawnSync(bin, ["build"], { cwd: web, env, encoding: "utf8" }); if (built.status !== 0) throw new Error(built.stdout.slice(-3000) + built.stderr.slice(-3000));
  site = spawn(bin, ["start", "--port", String(WEB)], { cwd: web, env, stdio: "ignore" });
  if (!(await (async () => { for (let i = 0; i < 100; i += 1) { if (await fetch(`http://127.0.0.1:${WEB}/`).then((x) => x.ok, () => false)) return true; await new Promise((q) => setTimeout(q, 200)); } return false; })())) throw new Error("The page never started");
  browser = await chromium.launch({ executablePath: process.env.CHROME ?? ["/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => fs.existsSync(p)), args: ["--no-sandbox", "--no-proxy-server"] });
  const stub = fs.readFileSync(path.join(ROOT, "e2e/stripe-js-stub.js"), "utf8"), wrong = [], heard = [];
  const open = async (token) => {
    const context = await browser.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, timezoneId: "America/Los_Angeles" }), page = await context.newPage();
    await context.route("https://js.stripe.com/**", (route) => route.fulfill({ contentType: "text/javascript", body: stub }));
    page.on("pageerror", (e) => wrong.push(e.message)); page.on("console", (m) => { if (m.type() === "error" && !/status of (402|403|404|409|410|429|503)|ERR_FAILED/.test(m.text())) wrong.push(m.text()); });
    page.on("response", async (x) => { if (x.url().includes("public-tracking")) heard.push(await x.text().catch(() => "")); });
    await page.goto(`http://127.0.0.1:${WEB}/track/${token}`);
    const see = (words) => page.getByText(words).first().waitFor({ timeout: 15_000 }), press = (name) => page.getByRole("button", { name, exact: true }).click();
    const shot = async (name) => { if (!PICTURES) return; await page.waitForTimeout(250); const at = page.locator("section", { hasText: /tip|deliver|checking/i }).filter({ has: page.locator("h2") }).filter({ hasNotText: "Order progress" }).filter({ hasNotText: "How did we do" }).first(); if (await at.count()) await at.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(OUT, `tip-${name}.png`) }); };
    return { page, see, press, shot, card: (n) => page.getByTestId("card").fill(n), close: () => context.close() };
  };
  const flow = async (name, fn) => { let p = null; try { await fn(async (t) => (p = await open(t))); check(name, true); } catch (e) { if (p) await p.page.screenshot({ path: path.join(OUT, `failed-${name.replace(/\W+/g, "-").slice(0, 40)}.png`), fullPage: true }).catch(() => undefined); check(name, false, `${e instanceof Error ? e.message.split("\n").slice(0, 4).join(" ") : e}`); } finally { await p?.close(); } };
  const must = (good, what) => { if (!good) throw new Error(what); };

  const one = await delivered();
  await flow("picks an amount, types a card, pays, and gets a receipt", async (go) => {
    const p = await go(one.token);
    await p.see("Tip Maria"); await p.shot("1-pick");
    must(!(await p.page.evaluate(() => Boolean(window.Stripe))), "Stripe loaded before anyone picked an amount");
    await p.press("$4.00"); await p.page.getByTestId("card").waitFor(); await p.press("$6.00");
    must((await p.page.evaluate(() => window.__tip.updates.at(-1))) === 600, "the form kept the old amount");
    await p.press("Tip $6.00"); await p.see("Your card number is incomplete.");
    await p.card("4242424242424242"); await p.shot("2-card");
    await p.press("Tip $6.00"); await p.see("You tipped $6.00"); await p.shot("4-paid");
    must(owed(one.id) === "1 600", `the driver's pay has ${owed(one.id)}`);
    await p.page.reload(); await p.see("You tipped $6.00");
  });
  const slow = await delivered();
  await flow("two quick taps are one tip, and it says so while it waits", async (go) => {
    const p = await go(slow.token);
    await p.page.route("**/functions/v1/public-tracking", async (route) => { await new Promise((q) => setTimeout(q, 1500)); await route.continue(); });
    await p.press("$2.00"); await p.card("4242424242424242");
    await p.page.getByRole("button", { name: "Tip $2.00", exact: true }).dblclick({ delay: 5 }); await p.see(/Sending \$2\.00 to Maria/); await p.shot("3-paying"); await p.see("You tipped $2.00");
    must(took(slow.id).length === 1, `${took(slow.id).length} charges`);
  });
  const no = await delivered();
  await flow("a card that says no can be changed, right there", async (go) => {
    const p = await go(no.token);
    await p.press("Other"); await p.page.getByLabel(/^Amount/).fill("0.50"); must(await p.page.getByRole("button", { name: /^Tip \$/ }).count() === 0, "it offered fifty cents");
    await p.page.getByLabel(/^Amount/).fill("12.50"); await p.card("4000000000009995"); await p.press("Tip $12.50");
    await p.see("That card doesn't have enough on it. Nothing was charged. Try another card."); await p.shot("5-declined");
    await p.card("4242424242424242"); await p.press("Tip $12.50"); await p.see("You tipped $12.50");
  });
  const bank = await delivered();
  await flow("the bank asks if it's them: no, then yes", async (go) => {
    const p = await go(bank.token);
    await p.press("$4.00"); await p.card("4000002500003155"); await p.press("Tip $4.00"); await p.page.getByRole("dialog", { name: "Bank" }).waitFor(); await p.shot("6-bank"); await p.press("No");
    await p.see(/The bank said no to that card/); await p.press("Tip $4.00"); await p.press("Yes, it's me"); await p.see("You tipped $4.00");
    must(owed(bank.id) === "1 400" && took(bank.id).length === 1, "not one tip");
  });
  const left = await delivered();
  await flow("closes the page at the bank's check, comes back, and finishes", async (go) => {
    let p = await go(left.token); await p.press("$4.00"); await p.card("4000002500003155"); await p.press("Tip $4.00"); await p.page.getByRole("dialog", { name: "Bank" }).waitFor(); await p.close();
    p = await go(left.token); await p.press("Yes, it's me"); await p.see("You tipped $4.00");
  });
  const cut = await delivered();
  await flow("the line drops as it's paid: one charge, and it finds out", async (go) => {
    const p = await go(cut.token); let n = 0;
    await p.page.route("**/functions/v1/public-tracking", async (route) => { if (route.request().method() === "POST" && (n += 1) <= 2) { await route.fetch().catch(() => null); return route.abort(); } return route.continue(); });
    await p.press("$4.00"); await p.card("4242424242424242"); await p.press("Tip $4.00"); await p.see("You tipped $4.00"); must(took(cut.id).length === 1 && n >= 3, `${took(cut.id).length} charges, asked ${n} times`);
  });
  const dead = await delivered();
  await flow("the line never comes back: it doesn't say failed, and doesn't ask for more", async (go) => {
    const p = await go(dead.token); await p.page.clock.install();
    await p.press("$4.00"); await p.page.clock.runFor(200); await p.card("4242424242424242"); await p.page.route("**/functions/v1/public-tracking", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await p.press("Tip $4.00"); for (let i = 0; i < 12; i += 1) { await p.page.clock.runFor(16_000); await p.page.waitForTimeout(60); }
    await p.see("We're still checking"); await p.shot("7-checking"); must(await p.page.getByRole("button", { name: /^Tip \$/ }).count() === 0, "it offered to pay again");
  });
  const second = await link(one.id);
  await flow("another link to a tipped delivery says so, and not how much", async (go) => { const p = await go(second.token); await p.see("This delivery has its tip"); await p.shot("8-already"); must(!(await p.page.content()).includes("$6.00"), "it told a stranger the amount"); });
  await flow("a link that's over says so", async (go) => { const p = await go(over.token); await p.see("This tracking link has expired"); await p.shot("9-expired"); });
  await flow("nothing about tips before it's home", async (go) => { const p = await go(early.token); await p.see("Order progress"); await p.page.waitForTimeout(400); must(!/tip/i.test(await p.page.locator("body").innerText()), "it mentioned a tip"); });
  const plain = await delivered();
  flag({ enabled: true, tips: false });
  await flow("with tips off, the page is there and the tip isn't", async (go) => { const p = await go(plain.token); await p.see("How did we do?"); await p.shot("10-tips-off"); must(!/tip/i.test(await p.page.locator("body").innerText()), "it mentioned a tip"); });
  flag({ enabled: false });
  await flow("with links off, nothing opens", async (go) => { const p = await go(plain.token); await p.see("Public tracking is not open yet"); await p.shot("11-off"); });
  flag({ enabled: true });
  await flow("rates the delivery, by itself", async (go) => { const p = await go(plain.token); await p.press("Rate this delivery"); await p.page.getByRole("button", { name: "5 stars" }).click(); await p.press("Submit"); await p.see("Thanks. Your rating is saved."); must(sql(`select rating || ' ' || tip_cents from tracking_link_feedback where order_id = '${plain.id}'`) === "5 0", "it saved something else"); });

  // ── What nobody should see ──
  const said = heard.join("\n");
  check("no answer ever had the street, a last name, a door photo, an order, or a driver's id", said.length > 1000 && ![STREET, "Verylongname", "Hiddenlast", "door.jpg", "custody-photos", driver, customer, one.id].some((x) => said.includes(x)), [STREET, "Verylongname", "Hiddenlast", "door.jpg", "custody-photos", driver, customer, one.id].filter((x) => said.includes(x)));
  check("and the page never logged an error", wrong.length === 0, wrong.slice(0, 5));
  const gone = await delivered(); sql(`begin; select set_config('request.jwt.claims', '{"role":"service_role"}', true); select set_config('request.jwt.claim.role', 'service_role', true); delete from orders where user_id = '${customer}' and stage <> 'delivered'; select anonymize_deleted_account('${customer}'); commit`);
  check("once the account is deleted, its links take nothing", (await ask(tap(gone.token))).status === 404 && (await ask(tap(one.token))).status === 404);
  check("and the driver keeps every tip", owed(one.id) === "1 600");
  const kept = intents().filter((i) => i.status === "succeeded" && ![...stack.stripe.made.refunds.values()].some((x) => x.payment_intent === i.id)).reduce((n, i) => n + i.amount, 0);
  const today = "private.book_lines((now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date)", ours = `(${made.map((id) => `'${id}'`).join(", ")})`;
  const inn = Number(sql(`select coalesce(sum(cents), 0) from private.money_in() where kind = 'tip' and order_id in ${ours}`)), booked = Number(sql(`select coalesce(sum(credit), 0) from ${today} where account like 'Tips%' and event in (select x from private.tracking_tips t, unnest(array[t.stripe_payment_intent_id, 'tip:' || t.stripe_payment_intent_id, 'money:' || t.stripe_payment_intent_id]) x where t.order_id in ${ours})`));
  check("the books have every tip once, and both sides match", inn === kept && booked === kept && sql(`select sum(debit) = sum(credit) from ${today}`) === "t", { kept, inn, booked });
} catch (e) {
  failed += 1; console.error(e instanceof Error ? e.stack : e);
} finally {
  await browser?.close(); site?.kill(); stack?.stop();
}
console.log(failed ? `\n${failed} FAILED` : "\nAll of it works.");
process.exit(failed ? 1 : 0);
