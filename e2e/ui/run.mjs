/**
 * Drives the real app through its core flows, one tap at a time, against the local Supabase, our real
 * Edge Functions, and a fake Stripe. The same Maestro files run two ways:
 *
 *   node e2e/ui/run.mjs            the web build, in Chrome. Every pull request.
 *   node e2e/ui/run.mjs --ios      the iPhone app, on the booted simulator, with Maestro.
 *
 *   --only NAME     one flow, and whatever has to come before it
 *   --screens       only the screen check
 *   --build DIR     use a web build that's already there
 *   --pictures      also saves a picture of the end of each flow that passed
 *
 * Results, pictures, and logs go in ui-results/. docs/ui-tests.md explains it.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startStack } from "../stack.mjs";
import { measuredRoute, PASSWORD, giveToDriver, makeWorld, pickupForDriver, placedShopOrder, driverNear, returnToDriver, sql } from "./people.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.resolve("ui-results");
const LAUNCH_MOST = 40;
const flag = (name) => process.argv.includes(name);
const option = (name) => (flag(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const IOS = flag("--ios");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const FUNCTIONS = ["stripe-setup-laundry", "stripe-record-bag-count", "stripe-webhook", "stripe-payment-methods", "stripe-retry-laundry", "resolve-bag-count", "same-day-checkout", "copy-item-photos", "shop-checkout", "settle-shop-orders", "request-pickup", "cancel-pickup", "quote-laundry", "delete-account", "send-push", "stripe-watch"];

/** Each one starts signed out. `needs` names the flows it can't run without. */
const suite = (w, db, settle, stripe) => {
  const customer = { MAESTRO_CUSTOMER_EMAIL: w.customer.email, MAESTRO_CUSTOMER_PASSWORD: PASSWORD };
  const shopper = { MAESTRO_CUSTOMER_EMAIL: w.shopper.email, MAESTRO_CUSTOMER_PASSWORD: PASSWORD };
  const fresh = { MAESTRO_NEW_EMAIL: `nora.${w.run}@local.test`, MAESTRO_NEW_PASSWORD: PASSWORD };
  const store = { MAESTRO_STORE_EMAIL: w.owner.email, MAESTRO_STORE_PASSWORD: PASSWORD };
  const admin = { MAESTRO_ADMIN_EMAIL: w.staff.email, MAESTRO_ADMIN_PASSWORD: PASSWORD };
  const yes = (name) => ({ [name]: "yes" });
  const desk = `DESK${w.run.toUpperCase()}`;
  let left = "", booked = null, far = () => undefined;
  const bought = () => sql(db, `select id from shop_orders where user_id = '${w.shopper.id}' and kind = 'same_day' order by created_at limit 1`);
  const line = (name) => sql(db, `select id from shop_order_items where order_id = '${bought()}' and name like '${name}%' limit 1`).split("\n")[0];
  const job = () => (booked ??= giveToDriver(db, w));
  const order = () => job().order;
  const bags = () => ({ MAESTRO_BAG_TAG_1: job().tags[0], MAESTRO_BAG_TAG_2: job().tags[1] });
  return [
    { flow: "app-opens", says: "The app opens, and its first screens work", env: () => ({}) },
    { flow: "look-around", says: "Someone far away sees prices and where we go, with no account", env: () => ({}) },
    { flow: "customer-sign-up", says: "Someone new makes an account", env: () => fresh },
    { flow: "customer-sign-up-return", says: "Someone new makes an account from the keyboard", env: () => ({ MAESTRO_NEW_EMAIL: `remy.${w.run}@local.test`, MAESTRO_NEW_PASSWORD: PASSWORD }) },
    { flow: "customer-scheduled", says: "Books a pickup and saves a card", env: () => ({ ...customer, ...yes("CONFIRM") }) },
    { flow: "customer-books-again", says: "Books a second pickup, and keeps the first", needs: ["customer-scheduled"], env: () => customer, after: () => { const n = sql(db, `select count(*) from orders where user_id = '${w.customer.id}' and payment_status = 'method_saved'`); if (n !== "2") throw new Error(`They booked 2 pickups and have ${n}`); } },
    { flow: "customer-door", says: "Saves a gate code and laundry choices, and the driver already booked hears", needs: ["customer-scheduled"], env: () => ({ ...customer, MAESTRO_ADDRESS: sql(db, `select id from addresses where user_id = '${w.customer.id}' and label = 'Home'`) }), after: () => { const got = sql(db, `select (select string_agg(distinct replace(s.notes, chr(10), ', '), '|') from stops s join orders o on o.id = s.order_id where o.user_id = '${w.customer.id}' and s.status = 'pending') || ' / ' || (select string_agg(distinct (preferences ->> 'detergent') || ' ' || (preferences ->> 'waterTemp'), '|') from orders where user_id = '${w.customer.id}' and stage = 'scheduled')`); if (got !== "Guard at the gate. Say you're with Rapidual, Gate code 4411, Spot: Bench by the side door / scent_free cold") throw new Error(`The driver and WashHQ see "${got}"`); } },
    { flow: "customer-ask", says: "Sends the driver a new gate code, and asks about their laundry", needs: ["customer-door"], env: () => ({ ...customer, MAESTRO_ORDER: sql(db, `select id from orders where user_id = '${w.customer.id}' order by created_at desc limit 1`) }), after: () => {
      const got = sql(db, `select (select count(*) from stops s where s.notes like '%Gate code 7788' and s.order_id = o.id) || ' ' || (select string_agg(topic || ' ' || status, ', ' order by topic) from claims where order_id = o.id and topic is not null) from orders o where user_id = '${w.customer.id}' order by created_at desc limit 1`);
      if (got !== "2 gate resolved, laundry open") throw new Error(`The driver's stops and the war room have "${got}"`);
    } },
    { flow: "admin-answers", says: "We answer from the war room, with the order beside the question", needs: ["customer-ask"], env: () => ({ ...admin, MAESTRO_REPORT: sql(db, `select id from claims where topic = 'laundry' and status = 'open' limit 1`) }), after: () => { const got = sql(db, `select c.status || ' ' || c.answer || ' ' || (select count(*) from notifications n where n.user_id = c.user_id and n.title = 'We answered your question') from claims c where c.topic = 'laundry'`); if (got !== "resolved Yes, it is. 1") throw new Error(`The answer is "${got}"`); } },
    { flow: "customer-address", says: "Removes a saved address, but not one a pickup needs", needs: ["customer-scheduled"], env: () => customer },
    { flow: "admin-rates", says: "We set what a stop and a mile pay, without a release", env: () => admin, after: () => { const r = sql(db, `select laundry_stop_cents || ' ' || store_stop_cents || ' ' || bundled_store_cents || ' ' || mile_cents from private.driver_pay_rules`); if (r !== "400 425 300 38") throw new Error(`The rates are "${r}"`); } },
    { flow: "driver-pickup", says: "A driver does the pickup, bag by bag", needs: ["customer-scheduled", "admin-rates"], env: () => ({ MAESTRO_DRIVER_EMAIL: w.driver.email, MAESTRO_DRIVER_PASSWORD: PASSWORD, ...bags() }) },
    { flow: "washhq-intake", says: "WashHQ counts the bags and the card is charged", needs: ["driver-pickup"], env: () => ({ MAESTRO_WASHHQ_EMAIL: w.staff.email, MAESTRO_WASHHQ_PASSWORD: PASSWORD, ...bags(), ...yes("COUNT") }) },
    { flow: "customer-receipt", says: "Reads the receipt and reports a problem", needs: ["washhq-intake"], env: () => customer },
    { flow: "washhq-clean", says: "WashHQ flags a stain, washes them, and says they're ready to go back", needs: ["customer-receipt"], env: () => ({ MAESTRO_WASHHQ_EMAIL: w.staff.email, MAESTRO_WASHHQ_PASSWORD: PASSWORD, MAESTRO_ORDER_TAG: order().slice(-4).toUpperCase() }), after: () => { const got = sql(db, `select (select kind || ' ' || status from ops_alerts where kind = 'plant_flag' and order_id = '${order()}') || ' / ' || (select bags from return_handoffs where order_id = '${order()}')`); if (got !== "plant_flag open / 2") throw new Error(`Ops and dispatch see "${got}"`); } },
    { flow: "customer-tracks", says: "The customer watches the driver come, live", needs: ["washhq-clean"], before: () => { far = driverNear(db, w); }, env: () => customer, after: () => far() },
    { flow: "driver-return", says: "A driver brings them back", needs: ["washhq-clean"], before: () => { far(); returnToDriver(db, w); }, env: () => ({ MAESTRO_DRIVER_EMAIL: w.driver.email, MAESTRO_DRIVER_PASSWORD: PASSWORD, ...bags(), ...yes("MAESTRO_LOAD") }), after: () => { const n = sql(db, `select count(*) from private.bag_loads l join stops s on s.id = l.stop_id where s.order_id = '${order()}' and l.driver_id = '${w.driver.id}'`); if (n !== "2") throw new Error(`Two bags should have been scanned into the car, and it's ${n}`); } },
    { flow: "driver-earnings", says: "The driver sees what the day paid, and the guarantee", needs: ["driver-return"], env: () => ({ MAESTRO_DRIVER_EMAIL: w.driver.email, MAESTRO_DRIVER_PASSWORD: PASSWORD }), after: () => { const l = sql(db, `select count(*) || ' ' || sum(amount_cents) from private.driver_ledger where kind = 'laundry' and driver_id = '${w.driver.id}'`); if (l !== "2 800") throw new Error(`Two stops at $4 should be written down, and it's "${l}"`); } },
    { flow: "admin-payroll", says: "We see the driver's 14 days against the guarantee", needs: ["driver-earnings"], env: () => admin },
    { flow: "admin-books", says: "We set what a wash costs, and see what the order made", needs: ["driver-return", "admin-payroll"], env: () => admin, after: () => { const p = sql(db, `select service_cents || ' ' || wash_cents || ' ' || (margin_cents = service_cents - stripe_cents - driver_cents - prop22_cents - wash_cents) || ' ' || missing::text from private.order_profit((now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date) where order_id = '${order()}'`); if (p !== "1300 420 true {}") throw new Error(`The order made "${p}"`); } },
    { flow: "admin-building", says: "We add a building, and someone at its front desk", needs: ["driver-return"], env: () => ({ ...admin, MAESTRO_DESK_EMAIL: w.owner.email }), after: () => { const got = sql(db, `select b.name || ' ' || (select count(*) from private.building_members m where m.building_id = b.id and m.user_id = '${w.owner.id}') from private.buildings b`); if (got !== "Test Tower 1") throw new Error(`The building is "${got}"`); } },
    { flow: "building-desk", says: "The front desk takes in two bags and gives them to the resident", needs: ["admin-building"], before: () => sql(db, `insert into delivery_profiles (address_id, user_id, handoff) select a.id, a.user_id, 'doorman' from addresses a where a.user_id = '${w.customer.id}' and a.line1 = '412 Test St' on conflict (address_id) do update set handoff = 'doorman'`), env: () => ({ ...store, MAESTRO_STOP: sql(db, `select id from stops where order_id = '${order()}' and kind = 'laundry_return'`) }), after: () => {
      const got = sql(db, `select (select string_agg(event || ' ' || bags, ', ' order by event) from private.desk_handoffs) || ' ' || (select count(*) from notifications where user_id = '${w.customer.id}' and title = 'Your laundry is at the front desk')`);
      if (got !== "from_driver 2, to_home 2 1") throw new Error(`The desk wrote down "${got}"`);
    } },
    { flow: "customer-delivered", says: "The customer sees it's delivered", needs: ["driver-return"], env: () => customer },
    { flow: "customer-impact", says: "Reads their impact on Home, with nothing made up", needs: ["customer-delivered"], env: () => customer },
    { flow: "customer-impact-measured", says: "WashHQ's real address goes in, a route is measured, and Home has a number by itself", needs: ["customer-impact"], before: () => measuredRoute(db, w), env: () => customer, after: () => sql(db, `update depots set is_placeholder = true where id = 'washhq'`) },
    { flow: "admin-switches", says: "One isn't ready and says why. Another goes on, for everyone, and off", needs: [], env: () => admin, after: () => { const got = sql(db, `select (select value ->> 'enabled' from app_settings where key = 'founder_ops') || ' ' || (select string_agg(now ->> 'enabled', ' ' order by id) from private.switch_log where key = 'founder_ops' and by_id = '${w.staff.id}')`); if (got !== "false true false") throw new Error(`The switch and its record say "${got}"`); } },
    { flow: "customer-no-stores", says: "With no store open, there's no Shop tab, search, or empty shop to land in", before: () => sql(db, `update app_settings set value = value || '{"enabled": false}' where key = 'same_day'`), env: () => customer, after: () => sql(db, `update app_settings set value = value || '{"enabled": true}' where key = 'same_day'`) },
    { flow: "customer-weekly", says: "Agrees to a pickup every week", needs: ["customer-delivered"], env: () => customer, after: () => { const p = sql(db, `select bags || ' ' || (agreed_to like '%We pick up 2 bags every %We charge Visa ending 4242%tap Stop%') from autopilots where user_id = '${w.customer.id}'`); if (p !== "2 true") throw new Error(`The plan is "${p}"`); } },
    { flow: "customer-weekly-skip", says: "It books itself two days before, and one tap skips it", needs: ["customer-weekly"], before: () => {
      // Two mornings before their next one. A pickup they booked by hand that day would be that week's, so it goes first.
      sql(db, `delete from orders where user_id = '${w.customer.id}' and stage = 'scheduled'`);
      const n = sql(db, `select autopilot_tick(((select min(day) from private.autopilot_slots('${w.customer.id}')) - 2 + time '9:05') at time zone 'America/Los_Angeles')`);
      if (n !== "1") throw new Error(`It should have booked 1 pickup, and booked ${n}`);
    }, env: () => ({ ...customer, MAESTRO_DAY: sql(db, `select day from autopilot_days where user_id = '${w.customer.id}'`) }), after: () => { const n = sql(db, `select (select count(*) from orders where user_id = '${w.customer.id}' and stage = 'scheduled') || ' ' || (select state from autopilot_days where user_id = '${w.customer.id}')`); if (n !== "0 skipped") throw new Error(`Skipped means no pickup, and it's "${n}"`); } },
    { flow: "customer-weekly-stop", says: "Stops them in one tap", needs: ["customer-weekly-skip"], env: () => customer, after: () => { const n = sql(db, `select active || ' ' || (select ended_by from private.autopilot_agreements where user_id = p.user_id order by id desc limit 1) from autopilots p where user_id = '${w.customer.id}'`); if (n !== "false stopped") throw new Error(`Weekly pickups are "${n}"`); } },
    { flow: "admin-papers", says: "We check a driver's license and insurance", env: () => ({ ...admin, MAESTRO_DRIVER: w.driver.id }), after: () => { const d = sql(db, `select license || ' ' || insurance from private.driver_dates('${w.driver.id}')`); if (d !== "2031-03-09 2030-09-15") throw new Error(`The dates are "${d}"`); } },
    { flow: "driver-incident", says: "A driver reports an accident, and we hear right away", env: () => ({ MAESTRO_DRIVER_EMAIL: w.driver.email, MAESTRO_DRIVER_PASSWORD: PASSWORD }), after: () => { const i = sql(db, `select kind || ' ' || hurt || ' ' || police || ' ' || (select count(*) > 0 from notifications where title = 'A driver reported an accident') from driver_incidents where driver_id = '${w.driver.id}'`); if (i !== "crash nobody true true") throw new Error(`The report is "${i}"`); } },
    { flow: "customer-pickup-now", says: "Asks for a pickup now with a building's code, then cancels it", before: () => sql(db, `insert into private.partner_codes (code, partner, kind, cents, first_only, delivery_percent) values ('${desk}', 'Test Desk', 'concierge', 500, false, 100)`), env: () => ({ ...customer, ...yes("REQUEST"), MAESTRO_CODE: desk, ...yes("MAESTRO_HAS_CODE") }), after: () => { const got = sql(db, `select j.promo_code || ' ' || j.bag_cents || ' ' || (c.amount_cents = j.bag_cents + j.trip_fee_cents + j.night_fee_cents) || ' ' || c.status from jobs j join job_charges c on c.job_id = j.id where j.user_id = '${w.customer.id}' order by j.created_at desc limit 1`); if (got !== `D0500-${desk} 800 true released`) throw new Error(`Two bags less $5 is $8, and it's "${got}"`); } },
    { flow: "customer-shop-closed", says: "After the last order, the shelves say so and nothing goes in the cart", before: () => sql(db, `update app_settings set value = value || '{"cutoff": "00:00"}' where key = 'same_day'`), env: () => ({ ...shopper, MAESTRO_CHAIN: w.chain, MAESTRO_ITEM: w.towel }), after: () => sql(db, `update app_settings set value = value || '{"cutoff": "23:59"}' where key = 'same_day'`) },
    { flow: "customer-shop", says: "Orders from a store, and the card is held before we can buy it", env: () => ({ ...shopper, MAESTRO_CHAIN: w.chain, MAESTRO_ITEM: w.towel, MAESTRO_ITEM_2: w.lamp }), after: () => { const p = sql(db, `select p.status || ' ' || (p.held_cents > o.items_cents + o.tax_cents + o.delivery_cents) from shop_orders o join private.shop_payments p on p.order_id = o.id where o.id = '${bought()}'`); if (p !== "held true") throw new Error(`The hold is "${p}"`); } },
    { flow: "admin-swap", says: "We start buying, one item's out, and we offer another", needs: ["customer-shop"], env: () => ({ ...admin, MAESTRO_ORDER: bought(), MAESTRO_LINE: line("Red towel"), MAESTRO_SKU: "GREEN" }) },
    { flow: "admin-updates", says: "The question didn't reach their phone, and we send it again", needs: ["admin-swap"], before: () => { sql(db, `insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[ui-${w.run}]', '${w.shopper.id}', 'ios') on conflict do nothing; update push_dispatches set dead_at = now(), attempt_count = 5, created_at = now() - interval '3 minutes' where order_id = '${bought()}' and milestone = 'substitution_needed'`); }, env: () => ({ ...admin, MAESTRO_KEY: sql(db, `select dedupe_key from push_dispatches where order_id = '${bought()}' and milestone = 'substitution_needed'`) }), after: () => { const n = sql(db, `select count(*) from private.update_resends`); if (n !== "1") throw new Error(`It was sent again ${n} times`); } },
    { flow: "customer-swap", says: "The customer says yes to the swap", needs: ["admin-swap"], env: () => ({ ...shopper, MAESTRO_ORDER: bought() }), after: () => { const n = sql(db, `select count(*) from shop_order_items where order_id = '${bought()}' and replaces is not null`); if (n !== "1") throw new Error(`One swap should be in the order, and there are ${n}`); } },
    { flow: "admin-run", says: "By branch: we find one thing, and a receipt that's off by a few dollars isn't saved", needs: ["customer-swap"], before: () => sql(db, `update app_settings set value = '{"enabled": true}' where key = 'buyer_queue'`), env: () => ({ ...admin, MAESTRO_ORDER: bought(), MAESTRO_STORE: sql(db, `select store_id from shop_order_stores where order_id = '${bought()}'`), MAESTRO_ITEM: "GREEN" }), after: () => {
      const got = sql(db, `select (select count(*) from private.shelf_finds) || ' ' || (select state from shop_order_stores where order_id = '${bought()}')`);
      if (got !== "1 waiting") throw new Error(`One found and nothing bought, and it's "${got}"`);
    } },
    { flow: "admin-buys", says: "We check the total, buy it, and copy the receipt", needs: ["customer-swap"], before: () => sql(db, `update app_settings set value = '{"enabled": false}' where key = 'buyer_queue'; update shop_order_stores set cleared_cents = null, cleared_at = null where order_id = '${bought()}'`), env: () => ({ ...admin, MAESTRO_ORDER: bought() }), after: async () => {
      await settle();
      const p = sql(db, `select p.status || ' ' || p.captured_cents || ' ' || (o.final_items_cents + o.final_tax_cents + o.delivery_cents) || ' ' || (select count(*) from stops s where s.shop_order_id = o.id) from shop_orders o join private.shop_payments p on p.order_id = o.id where o.id = '${bought()}'`).split(" ");
      if (p[0] !== "captured" || p[1] !== p[2] || p[3] !== "0") throw new Error(`Charged, for the receipt, with no driver yet. It's "${p.join(" ")}"`);
    } },
    { flow: "admin-ready", says: "It's ready at the store, so a driver can go", needs: ["admin-buys"], env: () => ({ ...admin, MAESTRO_ORDER: bought(), MAESTRO_BRANCH: sql(db, `select store_id from shop_order_stores where order_id = '${bought()}'`) }), after: () => { const n = sql(db, `select string_agg(kind::text, ' ' order by seq) from stops where shop_order_id = '${bought()}'`); if (n !== "retail_store_pickup retail_dropoff") throw new Error(`The driver's stops are "${n}"`); } },
    { flow: "customer-shop-receipt", says: "The customer sees the store's receipt, not the estimate", needs: ["admin-ready"], env: () => ({ ...shopper, MAESTRO_ORDER: bought() }) },
    { flow: "customer-again", says: "Rates it, reads the receipt, and orders it again", needs: ["customer-shop-receipt"], before: () => sql(db, `update shop_orders set delivery = 'delivered', delivered_at = now() where id = '${bought()}'`), env: () => ({ ...shopper, MAESTRO_ORDER: bought() }), after: () => { const n = sql(db, `select rating from shop_orders where id = '${bought()}'`); if (n !== "5") throw new Error(`The rating is "${n}"`); } },
    { flow: "customer-store-help", says: "Reports a missing item, and it's on our list", needs: ["customer-again"], env: () => ({ ...shopper, MAESTRO_ORDER: bought(), MAESTRO_LINE: line("Desk lamp") }), after: () => { const c = sql(db, `select issue || ' ' || details from claims where shop_order_id = '${bought()}'`); if (!/^missing Store order \w+: Desk lamp/.test(c)) throw new Error(`The report is "${c}"`); } },
    { flow: "admin-room", says: "We send $5 back for a missing item, and close the report", needs: ["customer-store-help"], env: () => ({ ...admin, MAESTRO_REPORT: sql(db, `select id from claims where shop_order_id = '${bought()}'`) }), after: async () => {
      await settle();
      const got = sql(db, `select (select string_agg(cents || ' ' || reason || ' ' || status, ',') from private.shop_refunds where order_id = '${bought()}') || ' / ' || (select status from claims where shop_order_id = '${bought()}')`);
      if (got !== "500 missing succeeded / resolved") throw new Error(`The refund and the report are "${got}"`);
    } },
    { flow: "admin-money", says: "A hold is left on a card after the pickup was canceled, and we let it go", needs: ["customer-pickup-now", "admin-room"], before: () => {
      // As if Stripe never heard us let it go.
      left = sql(db, `select c.stripe_payment_intent_id from job_charges c join jobs j on j.id = c.job_id where j.state = 'canceled' and c.status = 'released' order by c.created_at desc limit 1`);
      sql(db, `set session_replication_role = replica; update job_charges set status = 'held', created_at = now() - interval '2 hours' where stripe_payment_intent_id = '${left}'; update jobs set hold_confirmed_at = now() - interval '2 hours' where id = (select job_id from job_charges where stripe_payment_intent_id = '${left}')`);
      const intent = stripe.made.intents.get(left);
      if (!intent) throw new Error("The canceled pickup had no hold");
      intent.status = "requires_capture";
    }, env: () => ({ ...admin, MAESTRO_HOLD: left }), after: () => {
      const got = sql(db, `select c.status || ' ' || f.status || ' ' || f.live from job_charges c join private.stripe_facts f on f.intent_id = c.stripe_payment_intent_id where c.stripe_payment_intent_id = '${left}'`), theirs = stripe.made.intents.get(left).status;
      if (got !== "released canceled false" || theirs !== "canceled") throw new Error(`We say "${got}", and Stripe says "${theirs}"`);
    } },
    { flow: "customer-favorite", says: "Saves an item, and it's first in Shop", env: () => ({ ...shopper, MAESTRO_CHAIN: w.chain, MAESTRO_ITEM: w.lamp }) },
    { flow: "admin-branch", says: "We check a new branch line by line, then use it", env: () => ({ ...admin, MAESTRO_BRANCH: w.branch }), after: () => { const b = sql(db, `select s.status || ' ' || (select count(*) from store_hours h where h.store_id = s.id) || ' ' || s.pickup_notes from stores s where s.id = '${w.branch}'`); if (b !== "live 7 The pickup counter by the front doors") throw new Error(`The branch is "${b}"`); } },
    { flow: "customer-shop-cancels", says: "Orders from a store with free delivery from a code, then cancels it", needs: ["customer-pickup-now"], env: () => ({ ...shopper, MAESTRO_CHAIN: w.chain, MAESTRO_ITEM: w.lamp, MAESTRO_CODE: desk, ...yes("MAESTRO_HAS_CODE") }), after: async () => { await settle(); const got = sql(db, `select o.delivery_cents || ' ' || (o.delivery_off_cents > 0) || ' ' || (p.held_cents = o.items_cents + o.tax_cents + o.buffer_cents) || ' ' || p.status from shop_orders o join private.shop_payments p on p.order_id = o.id where o.promo_code = 'D0500-${desk}'`); if (got !== "0 true true released") throw new Error(`Delivery should be free and the hold let go, and it's "${got}"`); } },
    { flow: "store-stock", says: "A store counts stock by barcode", env: () => ({ ...store, MAESTRO_PRODUCT: `Candle ${w.run}`, MAESTRO_PRODUCT_ID: w.candle, MAESTRO_BARCODE: `00${parseInt(w.run, 16)}` }) },
    { flow: "store-adds", says: "A store adds a product, and it's on sale", env: () => ({ ...store, MAESTRO_PRODUCT: `Tea towel ${w.run}` }), after: () => { const p = sql(db, `select status || ' ' || price_cents || ' ' || stock from products where name = 'Tea towel ${w.run}'`); if (p !== "live 1850 6") throw new Error(`The new product is "${p}"`); } },
    { flow: "store-answers", says: "A store packs an order", before: () => placedShopOrder(db, w), env: () => store },
    { flow: "admin-review", says: "An admin opens every list", env: () => admin },
    { flow: "admin-codes", says: "We make a code for a building", env: () => ({ ...admin, MAESTRO_CODE: `COAST${w.run.toUpperCase()}` }), after: () => { const c = sql(db, `select priced || ' ' || first_only || ' ' || max_uses || ' ' || kind from private.partner_codes where code = 'COAST${w.run.toUpperCase()}'`); if (c !== `P15-COAST${w.run.toUpperCase()} true 50 building`) throw new Error(`The code is "${c}"`); } },
    { flow: "customer-code", says: "Someone from that building books their first pickup with it", needs: ["admin-codes", "customer-sign-up"], before: () => sql(db, `update auth.users set created_at = now() - interval '30 days' where email = '${fresh.MAESTRO_NEW_EMAIL}'; insert into addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source, geocoded_lat, geocoded_lng, mapbox_id) select id, 'Home', '412 Test St', 'Newport Beach', 'CA', '92660', 33.6155, -117.875, 'mapbox_search', 33.6155, -117.875, 'local-test' from auth.users where email = '${fresh.MAESTRO_NEW_EMAIL}'`), env: () => ({ MAESTRO_CUSTOMER_EMAIL: fresh.MAESTRO_NEW_EMAIL, MAESTRO_CUSTOMER_PASSWORD: PASSWORD, MAESTRO_CODE: `COAST${w.run.toUpperCase()}` }), after: () => {
      const got = sql(db, `select o.promo_code || ' ' || u.first_order || ' ' || (quote_laundry_charge(2, o.promo_code) ->> 'amount_cents') from orders o join private.partner_uses u on u.order_id = o.id join auth.users a on a.id = o.user_id where a.email = '${fresh.MAESTRO_NEW_EMAIL}'`);
      if (got !== `P15-COAST${w.run.toUpperCase()} true 1105`) throw new Error(`Two bags with 15% off is $11.05, and it's "${got}"`);
    } },
    { flow: "tester-feedback", says: "A tester sends a note from any screen, with a picture of it", env: () => shopper, after: () => {
      const got = sql(db, `select (photo_path is not null) || ' ' || exists (select 1 from storage.objects o where o.name = f.photo_path) || ' ' || screen from feedback f order by created_at desc limit 1`);
      // A browser can't take a picture of itself. A phone has to.
      if (!got.endsWith("marketplace") && !got.endsWith("/marketplace")) throw new Error(`The note says it came from: ${got}`);
      if (IOS && !got.startsWith("true true")) throw new Error(`The note arrived without its picture: ${got}`);
    } },
    { flow: "admin-feedback", says: "The note reaches the admin", needs: ["tester-feedback"], env: () => admin },
    { flow: "customer-delete-account", says: "Deletes the account, and can't sign in again", needs: ["customer-sign-up"], before: () => {
      // With a pickup booked, the app says no. That's canceled here, and a weekly pickup is left on for the deletion to end.
      const mine = `(select id from auth.users where email = '${fresh.MAESTRO_NEW_EMAIL}')`;
      if (sql(db, `select count(*) from addresses where user_id = ${mine}`) === "0") sql(db, `update auth.users set created_at = now() - interval '30 days' where id = ${mine}; insert into addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source, geocoded_lat, geocoded_lng, mapbox_id) select id, 'Home', '412 Test St', 'Newport Beach', 'CA', '92660', 33.6155, -117.875, 'mapbox_search', 33.6155, -117.875, 'local-test' from auth.users where email = '${fresh.MAESTRO_NEW_EMAIL}'`);
      sql(db, `delete from orders where user_id = (select id from auth.users where email = '${fresh.MAESTRO_NEW_EMAIL}'); insert into autopilots (user_id, address_id, weekday, starts, bags, card, agreed_to) select a.user_id, a.id, 2, '10:00', 2, 'pm_local_ui', 'Every Tuesday' from addresses a join auth.users u on u.id = a.user_id where u.email = '${fresh.MAESTRO_NEW_EMAIL}'; insert into private.autopilot_agreements (user_id, words, bags, price_cents) select id, 'Every Tuesday ${w.run}', 2, 1300 from auth.users where email = '${fresh.MAESTRO_NEW_EMAIL}'`);
    }, env: () => fresh, after: () => {
      const got = sql(db, `select (select count(*) from auth.users where email = '${fresh.MAESTRO_NEW_EMAIL}') || ' ' || (select ended_by from private.autopilot_agreements where words = 'Every Tuesday ${w.run}')`);
      if (got !== "0 deleted") throw new Error(`The login should be gone and weekly pickups ended, and it's "${got}"`);
    } },
  ];
};

function webBuild() {
  if (option("--build")) return path.resolve(option("--build"));
  const dir = path.join(OUT, "app");
  console.log("Building the web app");
  execFileSync("npx", ["expo", "export", "-p", "web", "--output-dir", dir], {
    cwd: path.join(ROOT, "apps/consumer"), stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, CI: "1", RAPIDUAL_UI_TEST: "1", EXPO_PUBLIC_MAPBOX_TOKEN: "local", EXPO_PUBLIC_SUPABASE_URL: "http://127.0.0.1:24600", EXPO_PUBLIC_SUPABASE_ANON_KEY: "local", EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_local" },
  });
  return dir;
}

let code = 1, stack = null, browser = null;
try {
  const site = IOS ? null : webBuild();
  stack = await startStack({ out: OUT, needed: FUNCTIONS, site });
  const world = await makeWorld(stack);
  const all = suite(world, stack.db, stack.settle, stack.stripe);
  const wanted = new Set();
  const want = (name) => { const one = all.find((f) => f.flow === name); if (!one) throw new Error(`No flow called ${name}`); one.needs?.forEach(want); wanted.add(name); };
  const only = option("--only")?.split(",").filter(Boolean) ?? [];
  if (only.length) only.map((name) => (name === "export-numbers" ? "customer-again" : name)).filter((name) => !["no-signal", "import-items"].includes(name)).forEach(want); else if (flag("--screens")) ["customer-receipt", "customer-shop"].forEach(want); else all.forEach((f) => wanted.add(f.flow));

  let play;
  if (IOS) {
    /** The app's server answers from this same program, so nothing here may stop to wait. */
    const act = (command, args, { ms = 60_000, cwd } = {}) => new Promise((done) => {
      const child = spawn(command, args, { cwd, stdio: ["ignore", "pipe", "pipe"], timeout: ms });
      let out = "";
      for (const from of [child.stdout, child.stderr]) from.on("data", (d) => { out += d; });
      child.on("error", (e) => done({ ok: false, out: `${out}\n${e.message}` }));
      child.on("close", (code) => done({ ok: code === 0, out }));
    });
    // Its helper app goes on the phone once. Putting it there again takes most of a minute a flow.
    const quick = /reinstall-driver/.test((await act("maestro", ["test", "--help"])).out) ? ["--no-reinstall-driver"] : [];
    let first = true;
    play = async ({ flow }, given) => {
      const started = Date.now();
      // A picture a flow takes along the way lands where Maestro runs.
      const shots = path.join(OUT, `${flow}-shots`);
      fs.mkdirSync(shots, { recursive: true });
      const said = await act("maestro", ["test", ...(first ? [] : quick), ...Object.entries(given).flatMap(([k, v]) => ["-e", `${k}=${v}`]), "--debug-output", path.join(OUT, `${flow}-maestro`), path.join(ROOT, "maestro", `${flow}.yaml`)], { ms: 480_000, cwd: shots });
      first = false;
      const ms = Date.now() - started;
      // Pictures a flow took along the way, wherever this version of Maestro put them.
      for (const from of [shots, path.join(OUT, `${flow}-maestro`)]) {
        for (const file of fs.existsSync(from) ? fs.readdirSync(from, { recursive: true }) : []) if (/\.png$/.test(file)) fs.copyFileSync(path.join(from, file), path.join(OUT, `${flow}-${path.basename(file)}`));
      }
      fs.writeFileSync(path.join(OUT, `${flow}.txt`), said.out);
      const picture = (name) => act("xcrun", ["simctl", "io", "booted", "screenshot", path.join(OUT, `${flow}-${name}.png`)]);
      await picture(said.ok ? "end" : "failed");
      if (!said.ok) {
        const log = await act("xcrun", ["simctl", "spawn", "booted", "log", "show", "--last", "4m", "--style", "compact", "--predicate", 'process == "Rapidual" AND (messageType == error OR messageType == fault OR subsystem == "com.facebook.react.log")']);
        fs.writeFileSync(path.join(OUT, `${flow}-phone.log`), log.out.slice(-200_000));
      } else if (flag("--pictures")) {
        // The app follows the phone's setting while it's open.
        for (const look of ["dark", "light"]) { await act("xcrun", ["simctl", "ui", "booted", "appearance", look]); await new Promise((r) => setTimeout(r, 2000)); if (look === "dark") await picture("end-dark"); }
      }
      return { error: said.ok ? null : (/^.*(?:FAILED|Error|not visible|not found).*$/m.exec(said.out)?.[0]?.trim() ?? "Maestro stopped it"), ms };
    };
  } else {
    const { chromium } = await import("playwright-core");
    const { runFlow } = await import("./web/run-flow.mjs");
    browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" }), args: ["--no-sandbox", "--no-proxy-server"] });
    play = ({ flow }, given) => {
      const steps = [];
      return runFlow(browser, {
        url: stack.url, file: path.join(ROOT, "maestro", `${flow}.yaml`), given, log: (line) => steps.push(line),
        shot: async (page, name) => { if (name !== "end" || flag("--pictures")) await page.screenshot({ path: path.join(OUT, `${flow}-${name}.png`) }); fs.writeFileSync(path.join(OUT, `${flow}.txt`), steps.join("\n")); },
      });
    };
  }

  const results = [];
  const failed = new Set();
  for (const one of all.filter((f) => wanted.has(f.flow))) {
    const blocked = one.needs?.find((n) => failed.has(n));
    let result;
    if (blocked) result = { error: `Didn't run, because ${blocked} failed`, ms: 0 };
    else {
      try { await one.before?.(); result = await play(one, one.env()); if (!result.error) await one.after?.(); } catch (e) { result = { error: e.message.split("\n")[0], ms: 0 }; }
    }
    if (result.error) failed.add(one.flow);
    results.push({ ...one, ...result });
    console.log(`${result.error ? "FAIL" : "PASS"}  ${one.says} (${one.flow}, ${(result.ms / 1000).toFixed(1)} s)${result.error ? `\n      ${result.error}` : ""}`);
  }
  /** What Maestro can't do on a phone: turn off the signal, or pick a file. */
  const webOnly = [
    { flow: "no-signal", says: "A driver does a whole pickup with no signal, and all of it arrives", run: async () => (await import("./web/no-signal.mjs")).driverWithoutSignal(browser, { url: stack.url, db: stack.db, world, ...pickupForDriver(stack.db, world) }) },
    { flow: "import-items", says: "An admin takes a product feed from a file to the shelf", run: async () => (await import("./web/import-items.mjs")).importItems(browser, { url: stack.url, db: stack.db, world, shot: async (page, name) => { if (name === "failed" || flag("--pictures")) await page.screenshot({ path: path.join(OUT, `import-items-${name}.png`), fullPage: false }); } }) },
    { flow: "export-numbers", says: "An admin takes the Same-Day numbers to a spreadsheet", run: async () => (await import("./web/export-numbers.mjs")).exportNumbers(browser, { url: stack.url, db: stack.db, world, shot: async (page, name) => { if (name === "failed" || flag("--pictures")) await page.screenshot({ path: path.join(OUT, `export-numbers-${name}.png`) }); } }) },
  ];
  for (const { flow, says, run } of browser ? webOnly.filter((f) => !option("--only") || only.includes(f.flow)) : []) {
    const started = Date.now(), error = await run(), ms = Date.now() - started;
    if (error) failed.add(flow);
    results.push({ flow, says, error, ms });
    console.log(`${error ? "FAIL" : "PASS"}  ${says} (${flow}, ${(ms / 1000).toFixed(1)} s)${error ? `\n      ${error}` : ""}`);
  }
  let screens = null;
  if (browser && !option("--only")) {
    const { checkScreens } = await import("./web/screens.mjs");
    const started = Date.now();
    screens = await checkScreens(browser, { url: stack.url, world, db: stack.db, app: path.join(ROOT, "apps/consumer/app"), out: OUT, pictures: flag("--pictures") });
    if (screens.failures.length) failed.add("screens");
    console.log(`${screens.failures.length ? "FAIL" : "PASS"}  ${screens.count} looks at every screen (${((Date.now() - started) / 1000).toFixed(1)} s)`);
    for (const f of screens.failures) console.log(`      ${f.screen}${f.look ? ` (${f.look})` : ""} ${f.said}`);
  }
  // Every question at launch is time someone waits. This stops them creeping back. docs/speed.md has the story.
  let launch = null;
  if (browser && !option("--only")) {
    const context = await browser.newContext({ viewport: { width: 393, height: 852 }, timezoneId: "America/Los_Angeles" });
    const page = await context.newPage();
    await page.goto(stack.url);
    await page.getByTestId("welcome-login").click();
    await page.getByTestId("login-email").fill(world.customer.email); await page.getByTestId("login-password").fill(PASSWORD); await page.getByTestId("login-submit").click();
    await page.getByTestId("tab-account").waitFor({ timeout: 30000 });
    await page.waitForTimeout(4000);
    const from = stack.asked.length;
    await page.goto(stack.url);
    await page.getByTestId("tab-account").waitFor({ timeout: 30000 });
    await page.waitForTimeout(5000);
    launch = stack.asked.length - from;
    if (launch > LAUNCH_MOST) { failed.add("launch"); console.log(`FAIL  Opening the app asks the server ${launch} questions. The most is ${LAUNCH_MOST}`); for (const q of stack.asked.slice(from)) console.log(`      ${q}`); }
    else console.log(`PASS  Opening the app asks the server ${launch} questions, booking included`);
    await context.close();
  }
  if (stack.stripe.unknown.length) { failed.add("stripe"); console.error(`The fake Stripe was asked for something it doesn't know: ${stack.stripe.unknown.join(", ")}`); }
  const seconds = results.reduce((n, r) => n + r.ms, 0) / 1000;
  fs.writeFileSync(path.join(OUT, "summary.md"), [
    `### ${IOS ? "iPhone simulator" : "Web build"}: ${results.filter((r) => !r.error).length} of ${results.length} flows passed in ${seconds.toFixed(0)} seconds`, "",
    "| Flow | Result | Seconds |", "|---|---|---|",
    ...results.map((r) => `| ${r.says} | ${r.error ? `**Failed.** ${r.error.replaceAll("|", "\\|")}` : "Passed"} | ${(r.ms / 1000).toFixed(1)} |`), "",
    ...(launch === null ? [] : [`Opening the app asks the server ${launch} questions. The most allowed is ${LAUNCH_MOST}.`, ""]),
    ...(screens ? [`Every screen was opened in light, and again in dark at the largest text: ${screens.count} looks, ${screens.failures.length === 0 ? "nothing wrong" : `${screens.failures.length} problems`}.`, "", ...screens.failures.map((f) => `- \`${f.screen}\`${f.look ? ` (${f.look})` : ""}: ${f.said}`), ""] : []),
  ].join("\n"));
  code = failed.size ? 1 : 0;
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
} finally {
  await browser?.close();
  stack?.stop();
}
process.exit(code);
