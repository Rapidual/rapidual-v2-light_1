/**
 * The people and places the UI flows need, on the local database only. Each run makes its own,
 * so a second run on the same database starts clean.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import zlib from "node:zlib";

export const PASSWORD = "local-test-only";
export const sql = (db, text) => execFileSync("psql", [db, "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", text], { encoding: "utf8" }).trim();
const uuid = () => crypto.randomUUID();
const TODAY = "(now() at time zone 'America/Los_Angeles')::date";

/** A plain square with a ring in it, for a photo or a logo nobody else owns. */
export function picture([r, g, b], size = 320) {
  const raw = Buffer.alloc((size * 3 + 1) * size, 255);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const d = Math.hypot(x - size / 2, y - size / 2) / size;
      if (d < 0.4 && !(d > 0.2 && d < 0.26)) raw.set([r, g, b], y * (size * 3 + 1) + 1 + x * 3);
    }
  }
  const part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", zlib.deflateSync(raw)), part("IEND", Buffer.alloc(0))]);
}

export async function makeWorld({ db, api, service }) {
  const run = crypto.randomBytes(3).toString("hex");
  const person = async (who, name) => {
    const res = await fetch(`${api}/auth/v1/admin/users`, {
      method: "POST", headers: { apikey: service, authorization: `Bearer ${service}`, "content-type": "application/json" },
      body: JSON.stringify({ email: `${who}.${run}@local.test`, password: PASSWORD, email_confirm: true, user_metadata: { full_name: name } }),
    });
    const said = await res.json();
    if (!res.ok || !said.id) throw new Error(`Couldn't make ${who}: ${said.msg ?? said.message ?? res.status}`);
    return { id: said.id, email: said.email };
  };
  const [customer, shopper, driver, staff, owner] = [
    await person("casey", "Casey Test"), await person("sam", "Sam Test"), await person("dana", "Dana Test"), await person("wes", "Wes Test"), await person("olive", "Olive Test")];
  const store = uuid(), mug = uuid(), candle = uuid();
  const store_name = `Harbor Goods ${run}`;
  sql(db, `
    begin;
    -- The clock and the calendar can't decide whether these pass.
    update app_settings set value = '[]' where key = 'closed_dates';
    update app_settings set value = value || '{"enabled": true, "order_from": "00:00", "cutoff": "23:59", "ops_minutes": 600}' where key = 'same_day';
    update app_settings set value = jsonb_set(value, '{days}', (select jsonb_agg(distinct d) from jsonb_array_elements(value -> 'days' || to_jsonb(extract(dow from now() at time zone 'America/Los_Angeles')::int)) d)) where key = 'pickup_windows';
    update app_settings set value = value || '{"enabled": true, "order_from": "00:00", "order_until": "23:59", "tax_bps": {"92660": 775}}' where key = 'shop';
    update app_settings set value = 'true' where key = 'marketplace_open';
    -- Nobody buys in a store's last hour, so after 11 PM a run here could never order. The stores' clock stops at 10 PM.
    create or replace function private.oc_now() returns timestamp language sql stable set search_path = public as $clock$
      select least(now() at time zone 'America/Los_Angeles', (now() at time zone 'America/Los_Angeles')::date + time '22:00') $clock$;
    update app_settings set value = value || '{"enabled": true}' where key in ('saved_details', 'laundry_care', 'admin_console', 'shop_plus', 'beta_feedback', 'plant_station', 'laundry_add_on', 'driver_pay', 'autopilot', 'ops_room', 'money_watch', 'building_portal', 'bag_checks', 'order_help', 'health_stipend', 'driver_incidents', 'impact_card', 'order_updates', 'partner_codes', 'books');
    update app_settings set value = value || '{"enabled": true, "friend_cents": 500, "credit_cents": 500}' where key = 'referrals';
    update app_settings set value = value || '{"enabled": true, "driver_offers": "off", "search_seconds": 600}' where key = 'on_demand';
    update app_settings set value = value || '{"enabled": false}' where key = 'drive_routing';
    update on_demand_areas set enabled = true, opens = '00:00', closes = '23:59' where zip = '92660';
    -- A brand-new account sees the welcome steps first.
    update auth.users set created_at = now() - interval '30 days' where id = any(array[${[customer, shopper, driver, staff, owner].map((p) => `'${p.id}'`).join(", ")}]::uuid[]);
    update profiles set is_driver = true where id = '${driver.id}';
    update profiles set is_washhq = true, is_admin = true where id = '${staff.id}';
    insert into addresses (user_id, label, line1, city, state, zip, lat, lng, verified_source, geocoded_lat, geocoded_lng, mapbox_id)
      select id, 'Home', '412 Test St', 'Newport Beach', 'CA', '92660', 33.6155, -117.875, 'mapbox_search', 33.6155, -117.875, 'local-test' from unnest(array['${customer.id}', '${shopper.id}']::uuid[]) id;
    insert into addresses (user_id, label, line1, city, state, zip, lat, lng, created_at) values ('${customer.id}', 'Old', '9 Old Rd', 'Newport Beach', 'CA', '92660', 33.6155, -117.875, now() + interval '1 second');
    insert into partners (id, name, contact_name, phone, status) values ('${owner.id}', '${store_name}', 'Olive', '9495550100', 'approved');
    insert into partner_members (partner_id, user_id) values ('${owner.id}', '${owner.id}');
    insert into stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values ('${store}', '${owner.id}', '${store_name}', 'gifts', '200 Test Ave', 'Newport Beach', '92660', 33.6165, -117.8785, 'live');
    insert into store_hours (store_id, weekday, opens, closes) select '${store}', d, '00:00', '23:59' from generate_series(0, 6) d;
    insert into products (id, store_id, external_id, name, price_cents, stock, status) values
      ('${mug}', '${store}', 'mug', 'Blue mug ${run}', 3000, 9, 'live'), ('${candle}', '${store}', 'candle', 'Candle ${run}', 2100, 4, 'live');
    commit`);
  // A made-up retailer, its logo and photos drawn here. Nobody's real one is in our tests.
  const chain = `test_${run.replace(/\d/g, (d) => "ghijklmnop"[d])}`, chain_name = `Test Retailer ${run}`, towel = uuid(), lamp = uuid(), green = uuid(), branch = uuid();
  const put = async (at, color) => {
    const res = await fetch(`${api}/storage/v1/object/retail-assets/${at}`, { method: "POST", headers: { apikey: service, authorization: `Bearer ${service}`, "content-type": "image/png" }, body: picture(color) });
    if (!res.ok) throw new Error(`Couldn't store ${at}: ${await res.text()}`);
    return at;
  };
  const logo = await put(`logos/${chain}.png`, [90, 60, 160]);
  const items = [[towel, "TOWEL", `Red towel ${run}`, 1800, [200, 60, 50]], [lamp, "LAMP", `Desk lamp ${run}`, 2400, [230, 170, 40]], [green, "GREEN", `Green towel ${run}`, 1900, [50, 140, 80]]];
  const photos = await Promise.all(items.map(([, sku, , , color]) => put(`items/${chain}/${sku}.png`, color)));
  sql(db, `
    begin;
    insert into chains (id, name, category, sort, logo_path, launch) values ('${chain}', '${chain_name}', 'Everyday', 1, '${logo}', true);
    with s as (insert into stores (chain_id, name, category, line1, city, zip, lat, lng, status, confirmed_at) values ('${chain}', '${chain_name} Newport Beach', 'other', '300 Test Blvd', 'Newport Beach', '92660', 33.618, -117.872, 'live', now()) returning id)
      insert into store_hours (store_id, weekday, opens, closes) select s.id, d, '00:00', '23:59' from s, generate_series(0, 6) d;
    insert into stores (id, chain_id, name, category, line1, city, zip, lat, lng, status, source_url) values ('${branch}', '${chain}', '${chain_name} Irvine', 'other', '20 Test Dr', 'Irvine', '92618', 33.65, -117.744, 'draft', 'https://example.test/irvine');
    insert into chain_items (id, chain_id, sku, name, category, price_cents, product_url, image_path, status) values
      ${items.map(([id, sku, name, cents], i) => `('${id}', '${chain}', '${sku}', '${name}', 'Home', ${cents}, 'https://example.test/${sku}', '${photos[i]}', 'live')`).join(", ")};
    update chains set status = 'live' where id = '${chain}';
    commit`);
  return { run, customer, shopper, driver, staff, owner, store, store_name, mug, candle, chain, chain_name, branch, towel, lamp, green };
}

/** The pickup the customer just booked, put on the driver's route for today. Returns its two tags. */
export function giveToDriver(db, { customer, driver }) {
  const order = sql(db, `select id from orders where user_id = '${customer.id}' order by created_at limit 1`);
  if (!order) throw new Error("The customer's booking isn't in the database.");
  sql(db, `update stops set assigned_driver_id = '${driver.id}', service_date = ${TODAY}, seq = 1 where order_id = '${order}' and kind = 'laundry_pickup'`);
  const tags = sql(db, `select tag_id from bags where order_id = '${order}' order by seq`).split("\n").filter(Boolean);
  return { order, tags };
}

/** Another two-bag pickup, already booked, on the driver's route for today. */
export function pickupForDriver(db, { shopper, driver }) {
  const order = sql(db, `insert into orders (user_id, address_id, route_id, stage, bag_count, scheduled_for, preferences, payment_status, stripe_payment_method_id)
    select '${shopper.id}', a.id, d.route_id, 'scheduled', 2, d.starts_at, '{"notes": "Garage level B2. The door by the elevator."}', 'method_saved', 'pm_local_ui' from addresses a, lateral available_pickup_days(a.id, 1) d where a.user_id = '${shopper.id}' limit 1 returning id`);
  sql(db, `update stops set assigned_driver_id = '${driver.id}', service_date = ${TODAY}, seq = 3 where order_id = '${order}' and kind = 'laundry_pickup'`);
  return { order, tags: sql(db, `select tag_id from bags where order_id = '${order}' order by seq`).split("\n").filter(Boolean) };
}

/** The clean bags, on the driver's route for today. */
export function returnToDriver(db, { customer, driver }) {
  sql(db, `update stops set assigned_driver_id = '${driver.id}', service_date = ${TODAY}, seq = 2 where kind = 'laundry_return' and order_id = (select id from orders where user_id = '${customer.id}' order by created_at limit 1)`);
}

/** The driver took the return and is next at this customer's door, with live tracking on. `stop` puts it back. */
export function driverNear(db, { customer, driver }) {
  returnToDriver(db, { customer, driver });
  const mine = `kind = 'laundry_return' and order_id = (select id from orders where user_id = '${customer.id}' order by created_at limit 1)`;
  const before = sql(db, `select coalesce((select value::text from app_settings where key = 'delight'), '')`);
  sql(db, `begin;
    insert into app_settings (key, value) values ('delight', '{"eta": true}') on conflict (key) do update set value = app_settings.value || '{"eta": true}';
    -- Only the driver's own tap may set this, so it's set as they would.
    select set_config('request.jwt.claims', '{"sub":"${driver.id}","role":"authenticated"}', true);
    update stops set accepted_at = now() where ${mine};
    insert into driver_locations (driver_id, spot, lat, lng, seen_at) values ('${driver.id}', extensions.st_setsrid(extensions.st_makepoint(-117.879, 33.618), 4326)::extensions.geography, 33.618, -117.879, now() + interval '5 minutes') on conflict (driver_id) do update set spot = excluded.spot, lat = excluded.lat, lng = excluded.lng, seen_at = excluded.seen_at;
    commit`);
  return () => sql(db, `begin; update stops set assigned_driver_id = null where ${mine}; delete from driver_locations where driver_id = '${driver.id}'; ${before ? `update app_settings set value = '${before}' where key = 'delight'` : `delete from app_settings where key = 'delight'`}; commit`);
}

/** A shop order whose money is already held, waiting for the store to say what it has. */
export function placedShopOrder(db, w) {
  const id = uuid();
  sql(db, `
    begin;
    insert into shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, confirm_by)
      values ('${id}', '${w.shopper.id}', gen_random_uuid(), '412 Test St', 'Newport Beach', '92660', 33.6155, -117.875, 6000, 599, 775, 465, 'placed', now(), now() + interval '30 minutes');
    insert into shop_order_stores (order_id, store_id, store_name) values ('${id}', '${w.store}', '${w.store_name}');
    insert into shop_order_items (order_id, store_id, product_id, name, price_cents, qty) values ('${id}', '${w.store}', '${w.mug}', 'Blue mug ${w.run}', 3000, 2);
    commit`);
  return id;
}

/** WashHQ's address is real, and last night's job measured a day that carried this customer's laundry and a store order. */
export function measuredRoute(db, w) {
  const shop = placedShopOrder(db, w);
  sql(db, `begin; set local session_replication_role = replica;
    update depots set is_placeholder = false where id = 'washhq';
    insert into stops (service_date, seq, kind, status, assigned_driver_id, shop_order_id, address_line, completed_at) select s.service_date, 90, 'retail_dropoff', 'completed', s.assigned_driver_id, '${shop}', '412 Test St', now()
      from stops s join orders o on o.id = s.order_id where o.user_id = '${w.customer.id}' and s.status = 'completed' order by s.completed_at desc limit 1;
    insert into route_day_distances (driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total) select s.assigned_driver_id, s.service_date, 16093, 14484, 9656, 4, 4 from stops s where s.shop_order_id = '${shop}' and s.seq = 90
      on conflict (driver_id, service_date) do update set combined_m = 16093, laundry_only_m = 14484, retail_only_m = 9656, status = 'ok';
    commit`);
}
