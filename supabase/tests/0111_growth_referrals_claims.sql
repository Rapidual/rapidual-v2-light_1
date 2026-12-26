-- pgTAP for migration 0111. Local database only.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', ('a1110000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated',
  'growth-' || n || '@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', 'Growth ' || n), now(), now(), '', '', '', '', false, false
from generate_series(1, 3) n;
update public.profiles set is_admin = true where id = 'a1110000-0000-4000-8000-000000000003';
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a1110000-0000-4000-8000-0000000000aa', 'a1110000-0000-4000-8000-000000000001', 'Home', '1 Growth St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);

create function public.g_user(n int) returns uuid language sql immutable as $$
  select ('a1110000-0000-4000-8000-00000000000' || n)::uuid
$$;
create function public.g_as(n int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', public.g_user(n)::text, true),
    set_config('request.jwt.claim.role', 'authenticated', true),
    set_config('request.jwt.claims', json_build_object('sub', public.g_user(n), 'role', 'authenticated')::text, true);
end $$;

select is(public.growth_referrals_claims(), false, 'the switch starts off');
select is((select value from public.app_settings where key = 'growth_referrals_claims'), '{"enabled": false}'::jsonb, 'the flag is stored off');

insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for)
select
  'b1110000-0000-4000-8000-000000000001',
  public.g_user(1),
  'a1110000-0000-4000-8000-0000000000aa',
  'scheduled',
  2,
  (min(d::date) + time '10:00') at time zone 'America/Los_Angeles'
from generate_series(
  (now() at time zone 'America/Los_Angeles')::date + 1,
  (now() at time zone 'America/Los_Angeles')::date + 14,
  interval '1 day'
) d
where extract(dow from d) = (
  select r.service_day from public.service_area_zips z join public.routes r on r.id = z.route_id where z.zip = '92660'
)
and public.closed_date_name(d::date) is null;

-- Straight to delivered. Booking a past or closed day is refused, and this test needs a finished order.
set local session_replication_role = replica;
update public.orders
set stage = 'delivered', paid = true, payment_status = 'charged', amount_cents = 1300
where id = 'b1110000-0000-4000-8000-000000000001';
set local session_replication_role = origin;

insert into public.referral_codes (user_id, code) values (public.g_user(2), 'ABC234');
insert into public.referral_redemptions (referee_id, referrer_id, code, status)
values (public.g_user(1), public.g_user(2), 'ABC234', 'pending');

select throws_ok(
  $$ insert into public.referral_redemptions (referee_id, referrer_id, code) values (public.g_user(1), public.g_user(2), 'ABC234') $$,
  '23505',
  null,
  'one redemption per customer'
);
select throws_ok(
  $$ insert into public.referral_redemptions (referee_id, referrer_id, code) values (public.g_user(2), public.g_user(2), 'ABC234') $$,
  '23514',
  null,
  'no self-referral row'
);

insert into public.customer_credits_ledger (user_id, cents, reason, idempotency_key)
values (public.g_user(1), 1000, 'referral_give', 'give-1');
select throws_ok(
  $$ update public.customer_credits_ledger set cents = 1 where idempotency_key = 'give-1' $$,
  '42501',
  'The credit ledger is append-only',
  'ledger rows cannot be updated'
);
select throws_ok(
  $$ delete from public.customer_credits_ledger where idempotency_key = 'give-1' $$,
  '42501',
  'The credit ledger is append-only',
  'ledger rows cannot be deleted'
);

insert into public.post_delivery_reviews (order_id, user_id, stars, tip_cents, route)
values ('b1110000-0000-4000-8000-000000000001', public.g_user(1), 5, 300, 'app_store');
select throws_ok(
  $$ insert into public.post_delivery_reviews (order_id, user_id, stars, route) values ('b1110000-0000-4000-8000-000000000001', public.g_user(1), 3, 'support') $$,
  '23505',
  null,
  'one review per order'
);

insert into public.customer_claims (
  order_id, user_id, type, amount_cents, details, photo_paths, delivered_at, eligible_until, status, created_at
) values (
  'b1110000-0000-4000-8000-000000000001', public.g_user(1), 'refund', 1300, 'Not clean enough.', '{}',
  now() - interval '2 hours', now() + interval '46 hours', 'founder_review', now()
);
select throws_ok(
  $$ insert into public.customer_claims (order_id, user_id, type, amount_cents, details, delivered_at, eligible_until, created_at)
     values ('b1110000-0000-4000-8000-000000000001', public.g_user(1), 'rewash', 0, 'Still not right.', now() - interval '2 hours', now() + interval '46 hours', now()) $$,
  '23505',
  null,
  'one open rewash or refund per order'
);
select throws_ok(
  $$ insert into public.customer_claims (order_id, user_id, type, amount_cents, details, delivered_at, eligible_until, created_at)
     values ('b1110000-0000-4000-8000-000000000001', public.g_user(1), 'lost_damaged', 10001, 'A coat is torn.', now() - interval '2 hours', now() + interval '46 hours', now()) $$,
  'P0001',
  'Lost or damaged items are covered up to $100 an order',
  'lost or damaged cannot pass $100'
);
select throws_ok(
  $$ insert into public.customer_claims (order_id, user_id, type, amount_cents, details, delivered_at, eligible_until, created_at)
     values ('b1110000-0000-4000-8000-000000000001', public.g_user(1), 'refund', 1300, 'Too late.', now() - interval '50 hours', now() - interval '2 hours', now()) $$,
  '23514',
  null,
  'rewash or refund after 48 hours is refused'
);

insert into public.customer_claims (
  order_id, user_id, type, amount_cents, details, photo_paths, delivered_at, eligible_until, status
) values (
  'b1110000-0000-4000-8000-000000000001', public.g_user(1), 'lost_damaged', 6000, 'A coat is torn.',
  array['a1110000-0000-4000-8000-000000000001/b1110000-0000-4000-8000-000000000001/coat.jpg'],
  now() - interval '2 hours', now() + interval '46 hours', 'founder_review'
);
select throws_ok(
  $$ insert into public.customer_claims (order_id, user_id, type, amount_cents, details, photo_paths, delivered_at, eligible_until, status)
     values ('b1110000-0000-4000-8000-000000000001', public.g_user(1), 'lost_damaged', 5000, 'A second item.', array['x'], now() - interval '2 hours', now() + interval '46 hours', 'founder_review') $$,
  'P0001',
  'Lost or damaged items are covered up to $100 an order',
  'two damage claims cannot pass $100 together'
);

select public.g_as(1);
set local role authenticated;
select is((select count(*)::int from public.referral_codes), 0, 'a customer without a code sees none');
select is((select count(*)::int from public.customer_credits_ledger), 1, 'and sees their own ledger');
select is((select count(*)::int from public.customer_claims), 2, 'and their own claims');
select throws_ok(
  $$ insert into public.customer_credits_ledger (user_id, cents, reason, idempotency_key) values (public.g_user(1), 500, 'adjust', 'nope') $$,
  '42501',
  null,
  'a customer cannot write the ledger'
);
reset role;

select public.g_as(2);
set local role authenticated;
select is((select count(*)::int from public.customer_credits_ledger), 0, 'another customer cannot read that ledger');
select is((select count(*)::int from public.referral_redemptions), 1, 'the referrer can see the redemption');
reset role;

select * from finish();
rollback;
