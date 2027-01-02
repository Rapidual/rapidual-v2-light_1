-- pgTAP for migration 0152. Every day, all hours. Local database only.

begin;
select no_plan();

select is(
  (select value -> 'days' from public.app_settings where key = 'pickup_windows'),
  '[0, 1, 2, 3, 4, 5, 6]'::jsonb, 'every day is a driving day'
);
select is(
  (select min(w ->> 'start') || ' ' || max(w ->> 'end')
   from public.app_settings, jsonb_array_elements(value -> 'windows') w where key = 'pickup_windows'),
  '00:00 24:00', 'windows run from midnight to midnight'
);
select is(
  (select count(*)::int from (
    select (w ->> 'end') as closes, lead(w ->> 'start') over (order by w ->> 'start') as opens
    from public.app_settings, jsonb_array_elements(value -> 'windows') w where key = 'pickup_windows'
  ) gaps where opens is not null and opens <> closes), 0, 'with no gap between windows'
);
select is((select bool_and(opens = '00:00' and closes = '24:00') from public.on_demand_areas), true, 'Pick up now is open all day');
select is((select value -> 'days' from public.app_settings where key = 'shop'), '[0, 1, 2, 3, 4, 5, 6]'::jsonb, 'stores deliver every day');
select is(public.shop_days(), array[0, 1, 2, 3, 4, 5, 6], 'including Saturday and Sunday');
select ok(private.is_shop_day('2027-01-09'), 'Saturday is a store day');
select ok(private.is_shop_day('2027-01-10'), 'Sunday is a store day');

-- 2027-01-09 is a Saturday, 2027-01-10 a Sunday.
select ok(public.is_service_day('2027-01-09'), 'Saturday is a driving day');
select ok(public.is_service_day('2027-01-10'), 'Sunday is a driving day');
select is(public.next_service_day('2027-01-08'), '2027-01-09'::date, 'Friday comes back Saturday');
select is(public.next_service_day('2027-01-09'), '2027-01-10'::date, 'Saturday comes back Sunday');
select is(public.closed_date_name('2026-12-25'), 'Christmas Day', 'Christmas stays closed');
select is(public.is_service_day('2026-12-25'), false, 'and nobody drives that day');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000', 'a1520000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'hours@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Hours"}',
  now(), now(), '', '', '', '', false, false
);
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a1520000-0000-4000-8000-0000000000aa', 'a1520000-0000-4000-8000-000000000001', 'Home', '1 Hours St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);

-- Next Saturday, Sunday, and a 2 AM on the Saturday, all still ahead.
create temporary table slots as
  select
    (sat + time '10:00') at time zone 'America/Los_Angeles' as saturday_10,
    (sat + 1 + time '10:00') at time zone 'America/Los_Angeles' as sunday_10,
    (sat + time '02:00') at time zone 'America/Los_Angeles' as saturday_2am,
    sat as saturday
  from (
    select (now() at time zone 'America/Los_Angeles')::date + n as sat
    from generate_series(1, 7) n
  ) d
  where extract(dow from sat) = 6;
grant select on slots to authenticated;

select set_config('request.jwt.claim.sub', 'a1520000-0000-4000-8000-000000000001', true),
  set_config('request.jwt.claim.role', 'authenticated', true),
  set_config('request.jwt.claims', '{"sub":"a1520000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select ok(
  exists (select 1 from public.available_pickup_days('a1520000-0000-4000-8000-0000000000aa', 8) where extract(dow from service_date) = 6),
  'Saturday is offered'
);
select ok(
  exists (select 1 from public.available_pickup_days('a1520000-0000-4000-8000-0000000000aa', 8) where extract(dow from service_date) = 0),
  'Sunday is offered'
);
select ok(
  exists (select 1 from public.available_pickup_days('a1520000-0000-4000-8000-0000000000aa', 8) where window_label = '12–4 AM'),
  'and a window that covers 2 AM'
);
select lives_ok($$ insert into public.orders (id, user_id, address_id, scheduled_for, bag_count)
  select 'a1520000-0000-4000-8000-0000000000b1', auth.uid(), 'a1520000-0000-4000-8000-0000000000aa', saturday_10, 1 from slots $$, 'a Saturday pickup is accepted');
select lives_ok($$ insert into public.orders (id, user_id, address_id, scheduled_for, bag_count)
  select 'a1520000-0000-4000-8000-0000000000b2', auth.uid(), 'a1520000-0000-4000-8000-0000000000aa', sunday_10, 1 from slots $$, 'a Sunday pickup is accepted');
select lives_ok($$ insert into public.orders (id, user_id, address_id, scheduled_for, bag_count)
  select 'a1520000-0000-4000-8000-0000000000b3', auth.uid(), 'a1520000-0000-4000-8000-0000000000aa', saturday_2am, 1 from slots $$, 'a 2 AM pickup is accepted');
reset role;

select is(
  (select s.service_date from public.stops s where s.order_id = 'a1520000-0000-4000-8000-0000000000b1' and s.kind = 'laundry_return'),
  (select saturday + 1 from slots), 'Saturday comes back Sunday'
);

-- On-demand stays open at night. The night fee can still apply. The fixture already opens this ZIP all day.
update public.app_settings set value = value || '{"enabled": true, "testers": ["a1520000-0000-4000-8000-000000000001"]}' where key = 'on_demand';
select is(public.on_demand_status('a1520000-0000-4000-8000-0000000000aa', '2027-01-06 02:00-08') ->> 'reason', 'open', 'Pick up now is open at 2 AM');
select is((public.on_demand_status('a1520000-0000-4000-8000-0000000000aa', '2027-01-06 02:00-08') ->> 'night')::boolean, true, 'and 2 AM is still night');
select is(public.quote_pickup_coverage('92660', '2027-01-06 02:00-08') -> 'onDemand' ->> 'reason', 'open', 'the quote says the same');
select is(public.quote_pickup_coverage('92660', '2027-01-06 12:00-08') -> 'scheduled' ->> 'end', '24:00', 'and scheduled hours run to midnight');

-- A Saturday store order goes out Saturday. The store's own hours still decide whether it can be ordered.
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000', 'a1520000-0000-4000-8000-000000000002', 'authenticated', 'authenticated',
  'saturday-shop@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Sam"}',
  now(), now(), '', '', '', '', false, false
);
insert into public.partners (id, name, contact_name, phone, status) values
  ('a1520000-0000-4000-8000-000000000002', 'Saturday Shop', 'Sam', '9495550101', 'approved');
insert into public.partner_members (partner_id, user_id) values
  ('a1520000-0000-4000-8000-000000000002', 'a1520000-0000-4000-8000-000000000002');
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values
  ('a1520000-0000-4000-8000-0000000000a1', 'a1520000-0000-4000-8000-000000000002', 'Saturday Gifts', 'gifts', '2 Hours St', 'Newport Beach', '92660', 33.621, -117.871, 'live');
insert into public.store_hours (store_id, weekday, opens, closes) values
  ('a1520000-0000-4000-8000-0000000000a1', 6, '09:00', '18:00');
insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, closed_at, final_items_cents, final_tax_cents)
values ('a1520000-0000-4000-8000-0000000000a2', 'a1520000-0000-4000-8000-000000000001', gen_random_uuid(), '1 Hours St', 'Newport Beach', '92660', 33.62, -117.87, 3000, 599, 775, 233, 'confirmed', now(), now(), 3000, 233);
insert into public.stops (service_date, seq, kind, shop_order_id, address_line)
values ('2027-01-09', 1, 'retail_dropoff', 'a1520000-0000-4000-8000-0000000000a2', '1 Hours St');
select is(
  (select service_date from public.stops where shop_order_id = 'a1520000-0000-4000-8000-0000000000a2' and kind = 'retail_dropoff'),
  '2027-01-09'::date, 'a Saturday store order goes out Saturday'
);
select is((select opens || '-' || closes from public.store_hours where store_id = 'a1520000-0000-4000-8000-0000000000a1' and weekday = 6), '09:00:00-18:00:00', 'and the store keeps its own Saturday hours');
select is((select value ->> 'order_from' || '-' || (value ->> 'cutoff') from public.app_settings where key = 'same_day'), '08:00-16:00', 'same-day ordering stays 8 AM to 4 PM');

\ir 0152_rollback_body.sqlinc
select is(
  (select value -> 'days' from public.app_settings where key = 'pickup_windows'),
  '[1, 2, 3, 4, 5]'::jsonb, 'undo puts Monday to Friday back'
);
select is(public.is_service_day('2027-01-09'), false, 'and Saturday is closed again');
\ir 0152_apply_body.sqlinc
select ok(public.is_service_day('2027-01-09'), 'applying it again opens Saturday');
select * from finish();
rollback;
