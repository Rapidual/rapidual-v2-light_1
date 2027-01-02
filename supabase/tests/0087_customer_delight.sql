-- pgTAP for migration 0087. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
-- 0126 replaces how a friend's credit is earned, and has its own test. This one is 0087's.
\ir 0147_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir 0137_rollback_body.sqlinc
\ir 0136_rollback_body.sqlinc
\ir 0135_rollback_body.sqlinc
\ir 0134_rollback_body.sqlinc
\ir 0133_rollback_body.sqlinc
\ir 0132_rollback_body.sqlinc
\ir 0131_rollback_body.sqlinc
\ir 0130_rollback_body.sqlinc
\ir 0129_rollback_body.sqlinc
\ir 0128_rollback_body.sqlinc
\ir 0127_rollback_body.sqlinc
\ir 0126_rollback_body.sqlinc
create function public.sw(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'delight' $$;
create function public.ref(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'referrals' $$;
create function public.o(n int) returns uuid language sql immutable as $$ select ('d870000' || n || '-0000-4000-8000-000000000001')::uuid $$;
create function public.sent(p text) returns setof public.push_dispatches language sql security definer as $$ select * from public.push_dispatches where event = p $$;
create function public.pt() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;

-- ── Off ──
select is(public.delight(), '{"eta": false, "stages": false, "home": false, "referrals": false}'::jsonb, 'everything starts off');
select public.t_scheduled(public.o(1));
update public.profiles set full_name = 'Dana Driver' where id = public.t_user(5);
update public.stops set assigned_driver_id = public.t_user(5), service_date = public.pt(), seq = 5 where order_id = public.o(1) and kind = 'laundry_pickup';
select public.t_as(5);
update public.stops set accepted_at = now() where order_id = public.o(1) and kind = 'laundry_pickup';
select public.t_as(1);
set local role authenticated;
select is(public.laundry_tracking(public.o(1)), null, 'no tracking');
select is(public.my_referral(), null, 'no referral');
select throws_ok($$ select public.use_referral('ABCDEF') $$, 'P0001', 'Friend codes aren''t open right now.', 'and no codes');
reset role;

-- ── Tracking ──
select public.t_server();
select public.sw('{"eta": true}');
select public.t_scheduled(public.o(8));
update public.stops set assigned_driver_id = public.t_user(5), service_date = public.pt(), seq = 2 where order_id = public.o(8) and kind = 'laundry_pickup';
insert into public.driver_shifts (driver_id) values (public.t_user(5));
insert into public.driver_locations (driver_id, spot, lat, lng) values (public.t_user(5), extensions.st_setsrid(extensions.st_makepoint(-117.9, 33.6), 4326)::extensions.geography, 33.6, -117.9);
select public.t_as(1);
set local role authenticated;
select is(public.laundry_tracking(public.o(1)) - 'door', '{"leg": "pickup", "driver": "Dana", "vehicle": null, "plate": null, "picked_up": false, "stops_ahead": 1, "eta_min": null, "at": null}'::jsonb, 'who, and how many are first. No position yet');
reset role;
select public.t_as(2);
set local role authenticated;
select throws_ok(format('select public.laundry_tracking(%L)', public.o(1)), 'P0002', null, 'nobody else''s order');
reset role;
select public.t_server();
update public.stops set status = 'enroute' where order_id = public.o(1) and kind = 'laundry_pickup';
select public.t_as(1);
select is(public.laundry_tracking(public.o(1)) -> 'at', '{"lat": 33.6, "lng": -117.9}'::jsonb, 'where they are, once this door is next');
select public.t_server();
update public.driver_locations set seen_at = now() - interval '2 minutes';
select public.t_as(1);
select is(public.laundry_tracking(public.o(1)) -> 'at', 'null'::jsonb, 'an old position isn''t one');
select public.t_server();
update public.stops set service_date = public.pt() + 1 where order_id = public.o(1) and kind = 'laundry_pickup';
select public.t_as(1);
select is(public.laundry_tracking(public.o(1)), null, 'nothing the day before');
select public.t_server();
update public.stops set service_date = public.pt() where order_id = public.o(1) and kind = 'laundry_pickup';

-- The engine's plan, when its tables are here. Same names and columns as #144.
do $$ begin
  if to_regclass('public.route_plans') is null then
    create table public.route_plans (id uuid primary key default gen_random_uuid(), driver_id uuid, service_date date, depot_lat float8, depot_lng float8, matrix_source text, distance_m int, duration_s int, drive_s int, service_s int, wait_s int, late_stops int, on_time_stops int, feasible boolean, computed_at timestamptz default now());
    create table public.route_plan_stops (plan_id uuid, stop_id uuid, seq integer, kind text, eta_min numeric, wait_min numeric not null default 0, leg_meters int, leg_seconds int, load_bags int, load_parcels int);
  end if;
end $$;
create function public.plan(p_eta numeric) returns void language plpgsql as $$
declare v uuid;
begin
  delete from public.route_plan_stops; delete from public.route_plans;
  insert into public.route_plans (driver_id, service_date, depot_lat, depot_lng, matrix_source, distance_m, duration_s, drive_s, service_s, wait_s, late_stops, on_time_stops, feasible)
    values (public.t_user(5), public.pt(), 33.68, -117.83, 'mapbox', 1000, 600, 300, 300, 0, 0, 1, true) returning id into v;
  execute 'insert into public.route_plan_stops (plan_id, stop_id, seq, kind, eta_min, leg_meters, leg_seconds, load_bags, load_parcels) select $1, id, 1, kind::text, $2, 1000, 300, 1, 0 from public.stops where order_id = $3 and kind = ''laundry_pickup''' using v, p_eta, public.o(1);
end $$;
select public.plan(1439);
select is(private.stop_eta_words((select id from public.stops where order_id = public.o(1) and kind = 'laundry_pickup')), 'around 12:00 AM', 'rounded to five minutes');
update public.route_plan_stops set eta_min = 1000, wait_min = 439;
select is(private.stop_eta_words((select id from public.stops where order_id = public.o(1) and kind = 'laundry_pickup')), 'around 12:00 AM', 'an early driver waits for the window, and the customer hears the window');
update public.route_plans set computed_at = now() - interval '46 minutes';
select is(private.stop_eta_words((select id from public.stops where order_id = public.o(1) and kind = 'laundry_pickup')), null, 'an old plan has no time to give');

-- ── A message at each step ──
select is((select count(*)::int from public.sent('laundry.driver_on_way')), 0, 'off, so nobody heard');
select public.sw('{"stages": true}');
-- With no bags the stage is ours to set. With them, the scans decide.
delete from public.bags where order_id = public.o(1);
update public.orders set stage = 'scheduled' where id = public.o(1);
update public.orders set stage = 'driver_enroute_pickup' where id = public.o(1);
select is((select facts ->> 'driverName' from public.sent('laundry.driver_on_way')), 'Dana Driver', 'the driver is on the way');
update public.orders set stage = 'picked_up' where id = public.o(1);
select is((select count(*)::int from public.sent('laundry.picked_up')), 1, 'and the older ones still go');

insert into public.jobs (id, mode, state, user_id, address_id, zip, lat, lng, bags, bag_cents, client_request_id, hold_confirmed_at, search_started_at)
values (public.o(7), 'on_demand', 'offering', public.t_user(1), public.t_address(), '92660', 33.62, -117.87, 2, 1300, gen_random_uuid(), now(), now());
update public.jobs set state = 'accepted', driver_id = public.t_user(5) where id = public.o(7);
update public.jobs set state = 'en_route' where id = public.o(7);
update public.jobs set state = 'arrived' where id = public.o(7);
select is((select array_agg(event order by created_at, event) from public.push_dispatches where dedupe_key like 'job:%'), array['job.accepted', 'job.arrived', 'job.on_way'], 'accepted, on the way, and outside');
update public.jobs set state = 'offering', driver_id = null where id = public.o(7);
update public.jobs set state = 'accepted', driver_id = public.t_user(5) where id = public.o(7);
select is((select count(*)::int from public.sent('job.accepted')), 1, 'the same driver twice is told once');
update public.jobs set state = 'offering', driver_id = null where id = public.o(7);
update public.jobs set state = 'accepted', driver_id = public.t_user(6) where id = public.o(7);
select is((select count(*)::int from public.sent('job.accepted')), 2, 'a new one is news');
select is((select count(*)::int from public.sent('job.arrived') where url = '/pickup-now'), 1, 'and a tap opens the trip');

insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, delivery)
values (public.o(9), public.t_user(1), gen_random_uuid(), '1 Demand St', 'Newport Beach', '92660', 33.62, -117.87, 6000, 599, 775, 465, 'confirmed', 'waiting');
update public.shop_orders set delivery = 'on_the_way' where id = public.o(9);
update public.shop_orders set delivery = 'on_the_way' where id = public.o(9);
update public.shop_orders set delivery = 'delivered', delivered_at = now() where id = public.o(9);
select is((select array_agg(event order by event) from public.push_dispatches where dedupe_key like 'shop:%'), array['shop.delivered', 'shop.on_way'], 'a store order on the way, and at the door');

select public.t_as(1);
set local role authenticated;
select lives_ok($$ insert into public.notification_choices (user_id, muted) values (public.t_user(1), array['laundry.driver_on_way', 'shop.delivered']) $$, 'the new ones can be turned off');
select throws_ok($$ update public.notification_choices set muted = array['job.arrived'] where user_id = public.t_user(1) $$, '23514', null, 'but not a driver waiting outside');
reset role;

-- ── Bring a friend ──
select public.t_server();
select public.ref('{"enabled": true}');
select is((public.delight() ->> 'referrals')::boolean, false, 'on without amounts is still off');
select public.ref('{"friend_cents": 500, "credit_cents": 700, "max_friends": 1}');
select public.t_as(2);
set local role authenticated;
select matches(public.my_referral() ->> 'code', '^[A-HJKMNP-Z2-9]{6}$', 'a code that''s easy to read out');
select is(public.my_referral() ->> 'code', (select code from public.referrals), 'and it stays the same');
select throws_ok($$ update public.referrals set referred_by = public.t_user(3) $$, '42501', null, 'nobody writes their own');
select throws_ok($$ insert into public.customer_credits (code, user_id, cents, reason) values ('CR500-AAAAAA', public.t_user(2), 500, 'thanks') $$, '42501', null, 'or their own credit');
select throws_ok(format('select public.use_referral(%L)', (select code from public.referrals)), 'P0001', 'That''s your own code. Send it to a friend.', 'not your own');
reset role;
create function public.code_of(n int) returns text language sql security definer as $$ select code from public.referrals where user_id = public.t_user(n) $$;
select public.t_as(1);
set local role authenticated;
select throws_ok(format('select public.use_referral(%L)', public.code_of(2)), 'P0001', 'Friend codes are for a first pickup.', 'not after a first pickup');
reset role;
select public.t_as(4);
set local role authenticated;
select throws_ok($$ select public.use_referral('NOPE22') $$, 'P0001', 'That code isn''t valid.', 'not a made-up one');
select is(public.use_referral(' ' || lower(public.code_of(2)) || ' '), 500, 'typed any way');
select throws_ok(format('select public.use_referral(%L)', public.code_of(2)), 'P0001', 'You already used a friend''s code.', 'once');
select matches((select code from public.customer_credits), '^CR500-[A-Z0-9]{6}$', 'their credit is there');
select is((public.my_referral() -> 'credits' -> 0 ->> 'used')::boolean, false, 'and not used');
reset role;

-- On an order. Only the owner's, only once at a time, and free again after a cancel.
select public.t_server();
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  (public.o(4), public.t_user(4), 'Home', '9 Friend St', 'Newport Beach', 'CA', '92660', 33.62, -117.87), (public.o(2), public.t_user(2), 'Home', '7 Other St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
create function public.credit(n int) returns text language sql security definer as $$ select code from public.customer_credits where user_id = public.t_user(n) $$;
create function public.book(p_id uuid, n int, p_code text) returns void language sql security definer as $$
  insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, promo_code)
  select p_id, public.t_user(n), public.o(n), 'scheduled', 2, o.scheduled_for, p_code from public.orders o where o.id = public.o(1) $$;
select throws_ok(format('select public.book(public.o(5), 2, %L)', public.credit(4)), 'P0001', 'That code isn''t valid.', 'someone else''s credit');
select throws_ok($$ select public.book(public.o(5), 4, 'CR2500-ZZZZZZ') $$, 'P0001', 'That code isn''t valid.', 'or one nobody gave');
select lives_ok(format('select public.book(public.o(5), 4, %L)', public.credit(4)), 'theirs works');
select throws_ok(format('select public.book(public.o(6), 4, %L)', public.credit(4)), 'P0001', 'You already used that code.', 'on one order');
delete from public.orders where id = public.o(5);
select lives_ok(format('select public.book(public.o(6), 4, %L)', public.credit(4)), 'canceled, so it can be used again');

-- Earned when it's home and paid.
select is(public.credit(2), null, 'nothing yet');
delete from public.bags where order_id = public.o(6);
update public.orders set stage = 'delivered' where id = public.o(6);
select is((select stage::text || coalesce(public.credit(2), ' none') from public.orders where id = public.o(6)), 'delivered none', 'not before it''s paid');
update public.orders set payment_status = 'paid', amount_cents = 800, paid = true where id = public.o(6);
select matches(public.credit(2), '^CR700-', 'then the friend who sent it has theirs');
select is((select count(*)::int from public.notifications where user_id = public.t_user(2) and title = 'You earned $7.00'), 1, 'and hears about it, with no names');
update public.orders set stage = 'quality_check' where id = public.o(6);
update public.orders set stage = 'delivered' where id = public.o(6);
select is((select count(*)::int from public.customer_credits where user_id = public.t_user(2)), 1, 'once');

-- The limit, and one household.
select public.t_as(5);
select public.use_referral(public.code_of(2));
select public.t_server();
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values (public.o(5), public.t_user(5), 'Home', '7 other st ', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
select public.book(public.o(5), 5, null);
delete from public.bags where order_id = public.o(5);
update public.orders set payment_status = 'paid', amount_cents = 1300, paid = true, stage = 'delivered' where id = public.o(5);
select is((select count(*)::int from public.customer_credits where user_id = public.t_user(2)), 1, 'past the limit, nothing more');
select public.ref('{"max_friends": 20}');
update public.orders set stage = 'quality_check' where id = public.o(5);
update public.orders set stage = 'delivered' where id = public.o(5);
select is((select count(*)::int from public.customer_credits where user_id = public.t_user(2)), 1, 'and not for the same front door');
update public.addresses set line1 = '70 Far St' where id = public.o(5);
update public.orders set stage = 'quality_check', payment_status = 'charged' where id = public.o(5);
update public.orders set stage = 'delivered' where id = public.o(5);
select is((select count(*)::int from public.customer_credits where user_id = public.t_user(2)), 2, 'a different door counts, and so does a "Pick up now", which ends as charged');

-- Rolls back clean, with choices that only the new version allows, and forward again.
\ir 0087_rollback_body.sqlinc
select hasnt_table('public', 'customer_credits', 'rollback removes it');
select policies_are('public', 'referrals', array['own referral'], 'and puts the old policy back');
\ir 0087_apply_body.sqlinc
\ir 0087_apply_body.sqlinc
select has_table('public', 'customer_credits', 'and it applies again, twice');
select * from finish();
rollback;
