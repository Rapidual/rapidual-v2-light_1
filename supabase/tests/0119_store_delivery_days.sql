-- pgTAP for migration 0119. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.st(p int) returns uuid language sql immutable as $$ select ('b1190000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.shop(p jsonb) returns void language sql security definer as $$ update public.app_settings set value = value || p where key = 'shop' $$;
create function public.la() returns timestamp language sql stable as $$ select now() at time zone 'America/Los_Angeles' $$;
create function public.dow() returns int language sql stable as $$ select extract(dow from public.la())::int $$;
insert into public.partners (id, name, contact_name, phone, status) values (public.t_user(2), 'Test Partner', 'Tess', '9495550100', 'approved');
insert into public.partner_members (partner_id, user_id) values (public.t_user(2), public.t_user(2));
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values (public.st(1), public.t_user(2), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live');
insert into public.store_hours (store_id, weekday, opens, closes) select public.st(1), d, '00:00', '23:59' from generate_series(0, 6) d;
insert into public.products (id, store_id, external_id, name, price_cents, status) values (public.st(9), public.st(1), '9', 'Mug', 3000, 'live');
update public.app_settings set value = 'true' where key = 'marketplace_open';
update public.app_settings set value = '{"enabled": true}' where key = 'shop_plus';
delete from public.app_settings where key = 'closed_dates';
update public.app_settings set value = value || '{"days": [1, 2, 3, 4, 5]}' where key = 'pickup_windows';
select public.shop('{"enabled": true, "order_from": "00:00", "order_until": "23:59:59", "tax_bps": {"92660": 775}}');

-- ── Off: stores follow the laundry week ──
select is((select value -> 'days' from public.app_settings where key = 'shop'), '[0, 1, 2, 3, 4, 5, 6]'::jsonb, 'stores deliver every day');
select is(public.shop_days(), array[0, 1, 2, 3, 4, 5, 6], 'including the weekend');
-- 2027-01-08 is a Friday.
select is((select array_agg(private.is_shop_day(d::date) order by d) from generate_series('2027-01-08'::date, '2027-01-11', '1 day') d), array[true, true, true, true], 'open on the weekend');
select is(private.next_shop_day('2027-01-08'), '2027-01-09'::date, 'and next is Saturday');

-- ── On ──
select public.shop('{"days": [0, 1, 2, 3, 4, 5, 6]}');
select is(public.shop_days(), array[0, 1, 2, 3, 4, 5, 6], 'every day');
select is((select bool_and(private.is_shop_day(d::date)) from generate_series('2027-01-08'::date, '2027-01-11', '1 day') d), true, 'open on the weekend');
select is(public.is_service_day('2027-01-09'), false, 'laundry is closed that Saturday in this test');
select is(private.next_shop_day('2027-01-08'), '2027-01-09'::date, 'and next is Saturday');
insert into public.app_settings (key, value) values ('closed_dates', '[{"date": "2027-01-09", "name": "Test Day"}]');
select is(private.is_shop_day('2027-01-09'), false, 'a closed date is closed for stores too');
select is(private.next_shop_day('2027-01-08'), '2027-01-10'::date, 'and skipped');
delete from public.app_settings where key = 'closed_dates';

-- ── Checkout and "get it today" agree ──
create function public.t_problem() returns text language sql as $$ select private.price_shop_order(public.t_user(1), public.t_address(), jsonb_build_array(jsonb_build_object('product_id', public.st(9), 'qty', 1))) ->> 'problem' $$;
create function public.t_today() returns int language plpgsql as $$ begin perform public.t_as(1); return (select count(*)::int from public.shop_today('92660')); end $$;
update public.app_settings set value = value || '{"days": []}' where key = 'pickup_windows';
select public.shop(jsonb_build_object('days', jsonb_build_array(public.dow())));
select ok(public.t_problem() is distinct from 'closed', 'a store day that isn''t a laundry day');
select is(public.t_today(), case when public.la()::time < '23:29' then 1 else 0 end, 'and it comes today');
select public.shop(jsonb_build_object('days', jsonb_build_array((public.dow() + 1) % 7)));
update public.app_settings set value = value || '{"days": [0, 1, 2, 3, 4, 5, 6]}' where key = 'pickup_windows';
select is(public.t_problem(), 'closed', 'a laundry day that isn''t a store day');
select is(public.t_today(), 0, 'and nothing is promised');
update public.app_settings set value = value - 'days' where key = 'shop';
update public.app_settings set value = value || jsonb_build_object('days', jsonb_build_array((public.dow() + 1) % 7)) where key = 'pickup_windows';
select is(public.t_today(), 0, 'nor on a laundry day off when stores have no days of their own, which 0093 missed');

-- ── Stops ──
update public.app_settings set value = value || '{"days": [1, 2, 3, 4, 5]}' where key = 'pickup_windows';
insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, closed_at, final_items_cents, final_tax_cents)
values (public.st(5), public.t_user(1), gen_random_uuid(), '1 Demand St', 'Newport Beach', '92660', 33.62, -117.87, 3000, 599, 775, 233, 'confirmed', now(), now(), 3000, 233);
create function public.t_stop() returns date language sql as $$
  delete from public.stops where shop_order_id = public.st(5);
  insert into public.stops (service_date, seq, kind, shop_order_id, address_line) values ('2027-01-09', 1, 'retail_dropoff', public.st(5), 'x') returning service_date $$;
select is(public.t_stop(), '2027-01-11'::date, 'off: a Saturday store stop waits for Monday, as before');
select public.shop('{"days": [0, 1, 2, 3, 4, 5, 6]}');
select is(public.t_stop(), '2027-01-09'::date, 'on: it goes out Saturday');
select public.t_scheduled('e1190000-0000-4000-8000-000000000001');
create temporary table back as select order_id from public.stops where order_id = 'e1190000-0000-4000-8000-000000000001' limit 1;
delete from public.stops where order_id = (select order_id from back) and kind = 'laundry_return';
insert into public.stops (service_date, seq, kind, order_id, address_line) select '2027-01-09', 1, 'laundry_return', order_id, 'x' from back;
select is((select service_date from public.stops where order_id = (select order_id from back) and kind = 'laundry_return'), '2027-01-11'::date, 'clean laundry still comes back Monday');

-- ── A setting that isn''t a list changes nothing ──
select public.shop('{"days": "all"}');
select is(public.shop_days(), array[1, 2, 3, 4, 5], 'read as the laundry week');
select is(private.is_shop_day('2027-01-09'), false, 'and Saturday stays closed');
select public.shop('{"days": []}');
select is(public.shop_days(), '{}'::int[], 'an empty list is no days');
select is(private.next_shop_day('2027-01-08'), '2027-01-09'::date, 'and never loops');

-- ── Who can ask ──
select is(has_function_privilege('authenticated', 'public.shop_days()', 'execute'), true, 'the app asks');
select is(has_function_privilege('anon', 'public.shop_days()', 'execute'), false, 'signed out can''t');
select is(has_function_privilege('authenticated', 'private.is_shop_day(date)', 'execute'), false, 'the rest is the server''s');

-- ── Back and forth ──
\ir 0119_apply_body.sqlinc
select is(private.is_shop_day('2027-01-08'), false, 'applying it twice is fine');
\ir 0119_rollback_body.sqlinc
select hasnt_function('public', 'shop_days', array[]::text[], 'rolled back');
select is((select value ? 'days' from public.app_settings where key = 'shop'), false, 'and the switch is gone');
update public.app_settings set value = value || '{"days": []}' where key = 'pickup_windows';
select is(public.t_problem(), 'closed', 'checkout follows the laundry week again');
\ir 0119_apply_body.sqlinc
select has_function('public', 'shop_days', array[]::text[], 'and it applies again');
select * from finish();
rollback;
