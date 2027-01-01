-- Duplicate live charges are named before the index is rebuilt.
-- Pickup is the next Tuesday 08:30 America/Los_Angeles, ZIP 92618.

begin;
select plan(3);

select ok(
  (
    select indexdef ~* 'unique'
      and indexdef ~* 'processing'
      and indexdef ~* 'succeeded'
      and indexdef !~* 'failed'
    from pg_indexes
    where schemaname = 'public'
      and indexname = 'payments_one_live_charge'
  ),
  'payments_one_live_charge still allows one processing or succeeded row'
);

select lives_ok(
  'select public.raise_if_duplicate_live_charges()',
  'no duplicate live charges is not an error'
);

create temp table fixture_pickup as
select (
  (
    (now() at time zone 'America/Los_Angeles')::date
    + (((2 - extract(dow from (now() at time zone 'America/Los_Angeles'))::int + 7) % 7))
    + case
        when extract(dow from (now() at time zone 'America/Los_Angeles'))::int = 2 then 7
        else 0
      end
  )::timestamp + time '08:30'
) at time zone 'America/Los_Angeles' as scheduled_for;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'e23c0000-0000-4000-8000-0000000000c1',
  'authenticated', 'authenticated', 'dup-charge@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Dup Charge"}',
  now(), now(), '', '', '', '', false, false
);

insert into public.addresses (id, user_id, line1, city, state, zip, lat, lng)
values (
  'e23a0000-0000-4000-8000-0000000000a1',
  'e23c0000-0000-4000-8000-0000000000c1',
  '23 Dup St', 'Irvine', 'CA', '92618', 33.65, -117.74
);

insert into public.orders (
  id, user_id, address_id, stage, bag_count, scheduled_for, paid, payment_status
) values (
  'e23b0000-0000-4000-8000-0000000000b1',
  'e23c0000-0000-4000-8000-0000000000c1',
  'e23a0000-0000-4000-8000-0000000000a1',
  'washing', 2, (select scheduled_for from fixture_pickup), false, 'method_saved'
);

drop index public.payments_one_live_charge;
insert into public.payments (order_id, status, amount_cents, bag_count)
values
  ('e23b0000-0000-4000-8000-0000000000b1', 'processing', 1400, 2),
  ('e23b0000-0000-4000-8000-0000000000b1', 'succeeded', 1400, 2);

select throws_ok(
  'select public.raise_if_duplicate_live_charges()',
  '23505',
  'payments_one_live_charge cannot be rebuilt: orders with more than one live charge: e23b0000-0000-4000-8000-0000000000b1',
  'a duplicate live charge names the order id and is not swallowed'
);

select * from finish();
rollback;
