-- pgTAP for migration 0043. Local database only.
-- Monday to Friday, 8 AM to 6 PM. Friday's laundry comes back Monday.

begin;
select no_plan();
\ir 0152_rollback_body.sqlinc
-- 0045 builds on 0043, so it comes off first, as it would on a real rollback.
\ir 0045_rollback_body.sqlinc

-- ── The one config row ─────────────────────────────────────
select is(
  (select value -> 'days' from public.app_settings where key = 'pickup_windows'),
  '[1, 2, 3, 4, 5]'::jsonb, 'Rapidual drives Monday to Friday'
);
select is(
  (select min((w ->> 'start')::time)::text || ' ' || max((w ->> 'end')::time)::text
   from public.app_settings, jsonb_array_elements(value -> 'windows') w where key = 'pickup_windows'),
  '08:00:00 18:00:00', 'from 8 AM to 6 PM'
);
select is(
  (select count(*)::int from (
    select (w ->> 'end')::time as closes, lead((w ->> 'start')::time) over (order by (w ->> 'start')::time) as opens
    from public.app_settings, jsonb_array_elements(value -> 'windows') w where key = 'pickup_windows'
  ) gaps where opens is not null and opens <> closes), 0, 'with no gap and no overlap between windows'
);

-- 2027-01-04 is a Monday.
select results_eq(
  $$ select public.is_service_day(d::date) from generate_series('2027-01-04'::date, '2027-01-10'::date, '1 day') d $$,
  $$ values (true), (true), (true), (true), (true), (false), (false) $$,
  'Saturday and Sunday are closed'
);
select results_eq(
  $$ select public.next_service_day(d::date) from generate_series('2027-01-04'::date, '2027-01-10'::date, '1 day') d $$,
  $$ values ('2027-01-05'::date), ('2027-01-06'), ('2027-01-07'), ('2027-01-08'), ('2027-01-11'), ('2027-01-11'), ('2027-01-11') $$,
  'laundry comes back the next driving day, and Friday comes back Monday'
);

-- ── Booking ────────────────────────────────────────────────
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000', 'a4500000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'days@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Days"}',
  now(), now(), '', '', '', '', false, false
);
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a4500000-0000-4000-8000-0000000000aa', 'a4500000-0000-4000-8000-000000000001', 'Home', '1 Days St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);

-- The next Friday that is not today, and the Saturday after it, at 9 AM.
create temporary table slots as
  select d as friday, (d + time '09:00') at time zone 'America/Los_Angeles' as friday_9am,
         (d + time '17:30') at time zone 'America/Los_Angeles' as friday_530pm,
         (d + time '18:00') at time zone 'America/Los_Angeles' as friday_6pm,
         (d + 1 + time '09:00') at time zone 'America/Los_Angeles' as saturday_9am
  from (select (now() at time zone 'America/Los_Angeles')::date + n as d from generate_series(1, 7) n) x
  where extract(dow from d) = 5;
grant select on slots to authenticated;
update public.routes set service_day = 5
  where id = (select route_id from public.service_area_zips where zip = '92660');

select set_config('request.jwt.claim.sub', 'a4500000-0000-4000-8000-000000000001', true), set_config('request.jwt.claim.role', 'authenticated', true),
  set_config('request.jwt.claims', '{"sub":"a4500000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is(
  (select string_agg(distinct window_label, ', ' order by window_label) from public.available_pickup_days('a4500000-0000-4000-8000-0000000000aa', 1)),
  '11 AM–2 PM, 2–6 PM, 8–11 AM', 'the app is offered the three windows'
);
select lives_ok($$ insert into public.orders (id, user_id, address_id, scheduled_for, bag_count)
  select 'a4500000-0000-4000-8000-0000000000b1', auth.uid(), 'a4500000-0000-4000-8000-0000000000aa', friday_9am, 1 from slots $$, 'Friday at 9 AM is accepted');
select lives_ok($$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
  select auth.uid(), 'a4500000-0000-4000-8000-0000000000aa', friday_530pm, 1 from slots $$, 'and so is 5:30 PM');
select throws_ok($$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
  select auth.uid(), 'a4500000-0000-4000-8000-0000000000aa', friday_6pm, 1 from slots $$, '23514', 'That pickup time is outside service hours', '6 PM is too late');
select is(public.next_service_day('2027-01-08'), '2027-01-11'::date, 'a member can read the return date');
reset role;

select is(
  (select s.service_date from public.stops s where s.order_id = 'a4500000-0000-4000-8000-0000000000b1' and s.kind = 'laundry_pickup'),
  (select friday from slots), 'the driver picks up on Friday'
);
select is(
  (select s.service_date from public.stops s where s.order_id = 'a4500000-0000-4000-8000-0000000000b1' and s.kind = 'laundry_return'),
  (select friday + 3 from slots), 'and brings it back on Monday'
);

-- A route somebody sets to Saturday offers nothing and takes nothing.
update public.routes set service_day = 6
  where id = (select route_id from public.service_area_zips where zip = '92660');
set local role authenticated;
select is((select count(*)::int from public.available_pickup_days('a4500000-0000-4000-8000-0000000000aa', 6)), 0, 'a Saturday route offers no days');
select throws_ok($$ insert into public.orders (user_id, address_id, scheduled_for, bag_count)
  select auth.uid(), 'a4500000-0000-4000-8000-0000000000aa', saturday_9am, 1 from slots $$, '23514', 'We do not pick up on that day', 'and a Saturday pickup is refused');
reset role;
select set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', '', true);

-- ── Every other new stop ───────────────────────────────────
insert into public.retail_orders (id, user_id, status, subtotal_cents)
  select ('a4500000-0000-4000-8000-0000000000d' || n)::uuid, 'a4500000-0000-4000-8000-000000000001', 'pending_payment', 1000 from generate_series(1, 5) n;
insert into public.stops (id, service_date, seq, kind, status, customer_name, address_line, lat, lng, order_id, retail_order_id) values
  ('a4500000-0000-4000-8000-0000000000c1', '2027-01-09', 1, 'retail_dropoff', 'pending', 'A', '1 A St', 33.62, -117.87, null, 'a4500000-0000-4000-8000-0000000000d1'),
  ('a4500000-0000-4000-8000-0000000000c2', '2027-01-07', 1, 'retail_dropoff', 'pending', 'A', '1 A St', 33.62, -117.87, null, 'a4500000-0000-4000-8000-0000000000d2'),
  ('a4500000-0000-4000-8000-0000000000c3', '2027-01-09', 1, 'retail_dropoff', 'completed', 'A', '1 A St', 33.62, -117.87, null, 'a4500000-0000-4000-8000-0000000000d3');
select is((select service_date from public.stops where id = 'a4500000-0000-4000-8000-0000000000c1'), '2027-01-11'::date, 'a store delivery made on Saturday goes out Monday');
select is((select service_date from public.stops where id = 'a4500000-0000-4000-8000-0000000000c2'), '2027-01-07'::date, 'a weekday stop keeps its day');
select is((select service_date from public.stops where id = 'a4500000-0000-4000-8000-0000000000c3'), '2027-01-09'::date, 'finished work keeps its real date');

-- ── Rollback and apply again ───────────────────────────────
\ir 0043_rollback_body.sqlinc
select ok(to_regprocedure('public.is_service_day(date)') is null and to_regprocedure('public.next_service_day(date)') is null, 'the rollback removes the functions');
select is(
  (select jsonb_array_length(value -> 'windows')::text || (value ? 'days')::text from public.app_settings where key = 'pickup_windows'),
  '4false', 'and puts back the 0007 hours'
);
insert into public.stops (id, service_date, seq, kind, status, customer_name, address_line, lat, lng, order_id, retail_order_id) values
  ('a4500000-0000-4000-8000-0000000000c4', '2099-01-03', 1, 'retail_dropoff', 'pending', 'A', '1 A St', 33.62, -117.87, null, 'a4500000-0000-4000-8000-0000000000d4'),
  ('a4500000-0000-4000-8000-0000000000c5', '2020-01-04', 1, 'retail_dropoff', 'pending', 'A', '1 A St', 33.62, -117.87, null, 'a4500000-0000-4000-8000-0000000000d5');
\ir 0043_apply_body.sqlinc
select is((select service_date from public.stops where id = 'a4500000-0000-4000-8000-0000000000c4'), '2099-01-05'::date, 'a stop already booked for a weekend moves to Monday');
select is((select service_date from public.stops where id = 'a4500000-0000-4000-8000-0000000000c5'), '2020-01-04'::date, 'an old one is left as it was');

select * from finish();
rollback;
