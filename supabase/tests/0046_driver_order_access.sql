-- pgTAP for migration 0046. Local database only.
-- A driver never reads laundry_charge_token or stripe_payment_method_id.

begin;
select no_plan();

delete from public.app_settings where key = 'closed_dates';

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated',
  name || '@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}',
  jsonb_build_object('full_name', name), now(), now(), '', '', '', '', false, false
from (values
  ('a4600000-0000-4000-8000-000000000001', 'owner'),
  ('a4600000-0000-4000-8000-000000000002', 'driver'),
  ('a4600000-0000-4000-8000-000000000003', 'idle'),
  ('a4600000-0000-4000-8000-000000000004', 'washhq'),
  ('a4600000-0000-4000-8000-000000000005', 'admin')
) v(id, name);
update public.profiles set is_driver = true
  where id in ('a4600000-0000-4000-8000-000000000002', 'a4600000-0000-4000-8000-000000000003');
update public.profiles set is_washhq = true where id = 'a4600000-0000-4000-8000-000000000004';
update public.profiles set is_admin = true where id = 'a4600000-0000-4000-8000-000000000005';

insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a4600000-0000-4000-8000-0000000000aa', 'a4600000-0000-4000-8000-000000000001', 'Home', '1 Column St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);

-- 10 AM on the next day the route drives, so the order books as a real one does.
update public.routes set service_day = 5 where id = 'oc-newport-coast';
insert into public.orders (id, user_id, address_id, route_id, stage, bag_count, scheduled_for, preferences, payment_status, stripe_payment_method_id, laundry_charge_token)
select v.id::uuid, 'a4600000-0000-4000-8000-000000000001', 'a4600000-0000-4000-8000-0000000000aa', 'oc-newport-coast',
  'scheduled', 2, (d + time '10:00') at time zone 'America/Los_Angeles', '{"detergent":"free_clear"}',
  'method_saved', 'pm_secret_' || v.tag, 'a4600000-0000-4000-8000-0000000000ff'
from (values ('a4600001-0000-4000-8000-000000000001', 'one'), ('a4600002-0000-4000-8000-000000000002', 'two')) v(id, tag),
  (select (now() at time zone 'America/Los_Angeles')::date + n as d from generate_series(1, 7) n) x
where extract(dow from d) = 5;
update public.stops set assigned_driver_id = 'a4600000-0000-4000-8000-000000000002'
  where order_id = 'a4600001-0000-4000-8000-000000000001';
update public.orders set tip_cents = 500, tip_status = 'charged', tip_charged_at = now()
  where id = 'a4600001-0000-4000-8000-000000000001';
insert into storage.buckets (id, name, public) values ('custody-photos', 'custody-photos', false) on conflict do nothing;
insert into storage.objects (bucket_id, name) values
  ('custody-photos', 'a4600000-0000-4000-8000-000000000001/a4600001-0000-4000-8000-000000000001/x.jpg'),
  ('custody-photos', 'a4600000-0000-4000-8000-000000000001/a4600002-0000-4000-8000-000000000002/x.jpg');

create function public.test_act_as(p_user text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

select is((select count(*)::int from public.orders where stripe_payment_method_id like 'pm_secret_%' and laundry_charge_token is not null),
  2, 'both orders carry the values this test protects');

-- ── The standing rule: nobody but the owner and admins reads the table ──
select results_eq(
  $$ select policyname::text collate "default" from pg_policies where schemaname = 'public' and tablename = 'orders'
     and cmd in ('SELECT', 'UPDATE', 'ALL') order by 1 $$,
  $$ values ('admin reads orders'::text), ('admin updates orders'), ('own orders') $$,
  'a new policy on orders must come back here first'
);
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute')
     and (pg_get_function_result(p.oid) ~ '(payment_method|charge_token)'
       or pg_get_function_result(p.oid) ~ '^(SETOF )?(public\.)?orders$')),
  0, 'no callable function returns an order row or a payment column'
);

-- ── Assigned driver ────────────────────────────────────────
select public.test_act_as('a4600000-0000-4000-8000-000000000002');
set local role authenticated;
select is((select count(*)::int from public.orders), 0, 'an assigned driver reads no row of orders');
select is_empty(
  $$ select laundry_charge_token, stripe_payment_method_id from public.orders $$,
  'so no charge token and no payment method'
);
select is_empty(
  $$ update public.orders set stage = 'delivered' returning id $$,
  'and cannot write one'
);
select results_eq(
  $$ select id, stage::text, bag_count, preferences ->> 'detergent' from public.staff_orders(array[
       'a4600001-0000-4000-8000-000000000001', 'a4600002-0000-4000-8000-000000000002']::uuid[]) $$,
  $$ values ('a4600001-0000-4000-8000-000000000001'::uuid, 'scheduled', 2, 'free_clear') $$,
  'staff_orders gives the assigned order and what the job needs, not the other one'
);
select is_empty($$ select * from public.staff_orders(null) $$, 'no list, no orders');
select is((select count(*)::int from public.stops where order_id is not null), 2, 'the driver still sees their stops');
select is((select count(*)::int from public.bags), 2, 'and the bags on them');
select is((select count(*)::int from storage.objects where bucket_id = 'custody-photos'), 1, 'and the photos of the order they carry');
select is(
  (select sum(charged_cents)::int from public.driver_attributed_tips(
    (now() at time zone 'America/Los_Angeles')::date - 1, (now() at time zone 'America/Los_Angeles')::date + 14)),
  500, 'and their tip'
);
select is(
  (select (public.driver_earnings((now() at time zone 'America/Los_Angeles')::date - 1, (now() at time zone 'America/Los_Angeles')::date + 14)
     -> 'days' -> 0 ->> 'service_date') is not null), true, 'and their earnings'
);

-- ── A driver with no stop ──────────────────────────────────
reset role;
select public.test_act_as('a4600000-0000-4000-8000-000000000003');
set local role authenticated;
select is((select count(*)::int from public.orders), 0, 'a driver with no stop reads no orders');
select is_empty($$ select * from public.staff_orders(array['a4600001-0000-4000-8000-000000000001']::uuid[]) $$, 'not through staff_orders either');
select is((select count(*)::int from storage.objects where bucket_id = 'custody-photos'), 0, 'nor any photo');
select is(
  (select count(*)::int from public.driver_attributed_tips('2000-01-01', '2100-01-01')), 0, 'nor someone else''s tip'
);

-- ── WashHQ ─────────────────────────────────────────────────
reset role;
select public.test_act_as('a4600000-0000-4000-8000-000000000004');
set local role authenticated;
select is((select count(*)::int from public.orders), 0, 'WashHQ reads no row of orders');
select is(
  (select count(*)::int from public.staff_orders(array['a4600001-0000-4000-8000-000000000001', 'a4600002-0000-4000-8000-000000000002']::uuid[])),
  2, 'and gets every order it asks for through staff_orders'
);

-- ── The customer and an admin are unchanged ────────────────
reset role;
select public.test_act_as('a4600000-0000-4000-8000-000000000001');
set local role authenticated;
select results_eq(
  $$ select stripe_payment_method_id from public.orders order by 1 $$,
  $$ values ('pm_secret_one'), ('pm_secret_two') $$,
  'the customer still reads their own card id, which the released app uses'
);
select is((select count(*)::int from storage.objects where bucket_id = 'custody-photos'), 2, 'and their own photos');
select is_empty($$ select * from public.staff_orders(array['a4600001-0000-4000-8000-000000000001']::uuid[]) $$, 'staff_orders is not for customers');
reset role;
select public.test_act_as('a4600000-0000-4000-8000-000000000005');
set local role authenticated;
select is((select count(*)::int from public.orders where id::text like 'a460000%'), 2, 'an admin still reads orders');

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;
select throws_ok($$ select * from public.staff_orders(array['a4600001-0000-4000-8000-000000000001']::uuid[]) $$, '42501', null, 'signed out: no access');
reset role;

-- ── Rollback and re-apply ──────────────────────────────────
\ir 0046_rollback_body.sqlinc
select hasnt_function('public', 'staff_orders', array['uuid[]'], 'rollback drops staff_orders');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'orders'), 7, 'and puts the three policies back');
\ir 0046_apply_body.sqlinc
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'orders'), 4, 're-apply takes them off again');

select * from finish();
rollback;
