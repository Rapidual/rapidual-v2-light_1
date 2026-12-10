-- pgTAP for migration 0011. Local database only (`supabase test db --local`).

begin;
select plan(77);

-- Hosted Supabase raises on every DELETE from storage.objects. The storage
-- schema is owned by supabase_storage_admin, so install the same
-- statement-level guard as that role, then return to the test role.
do $$
begin
  begin
    execute 'set role supabase_storage_admin';
  exception when others then
    execute 'set role supabase_admin';
  end;
  execute $fn$
    create or replace function storage.protect_delete()
    returns trigger
    language plpgsql
    security definer
    set search_path = storage, public
    as $body$
    begin
      raise exception 'Direct deletion from storage tables is not allowed. Use the Storage API instead.'
        using errcode = '42501';
    end;
    $body$
  $fn$;
  execute 'grant execute on function storage.protect_delete() to public';
  execute 'drop trigger if exists protect_objects_delete on storage.objects';
  execute 'create trigger protect_objects_delete before delete on storage.objects for each statement execute procedure storage.protect_delete()';
  execute 'reset role';
end $$;
reset role;

create temp table deletion_slots as
select (
  (date_trunc('week', (now() at time zone 'America/Los_Angeles') + interval '7 days')::date + 4)::timestamp
  + time '09:00'
) at time zone 'America/Los_Angeles' as friday;

select has_function(
  'public', 'anonymize_deleted_account', array['uuid'],
  'anonymize_deleted_account exists'
);
select has_function(
  'public', 'account_deletion_block_reason', array['uuid'],
  'account_deletion_block_reason exists'
);
select hasnt_function('public', 'delete_custody_storage', array['uuid'], 'storage rows are not deleted from SQL');
select has_function('public', 'begin_account_deletion', array['uuid'], 'begin_account_deletion exists');
select has_trigger('auth', 'users', 'on_auth_user_deleted_storage', 'auth delete removes custody files');
select has_column('public', 'orders', 'zip', 'orders keep a tax zip');
select has_column('public', 'retail_orders', 'zip', 'retail orders keep a tax zip');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'delete-m1@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Jane Rivera"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'delete-m2@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Other Member"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'delete-m3@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Active Member"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'delete-m4@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Charging Member"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd1000000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'delete-m5@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Retail Member"}', now(), now(), '', '', '', '', false, false);

update public.profiles
set full_name = 'Jane Rivera', phone = '714-555-0199', stripe_customer_id = 'cus_m1'
where id = 'd1000000-0000-4000-8000-000000000001';
update public.profiles
set full_name = 'Other Member', phone = '949-555-0100'
where id = 'd1000000-0000-4000-8000-000000000002';

insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('d4000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'Home', '123 Main St', 'Santa Ana', 'CA', '92660', 33.7455123, -117.8677123),
  ('d4000000-0000-4000-8000-000000000002', 'd1000000-0000-4000-8000-000000000002', 'Home', '9 Other Ave', 'Irvine', 'CA', '92660', 33.68, -117.82),
  ('d4000000-0000-4000-8000-000000000003', 'd1000000-0000-4000-8000-000000000003', 'Home', '99 Active St', 'Tustin', 'CA', '92660', 33.74, -117.82);

insert into public.orders (
  id, user_id, address_id, stage, bag_count, scheduled_for, preferences, driver, promo_code,
  paid, payment_status, amount_cents, tip_cents, pending_tip_cents,
  stripe_payment_intent_id, stripe_payment_method_id, counted_at
) values (
  'd2111111-1111-4111-8111-111111111111',
  'd1000000-0000-4000-8000-000000000001',
  'd4000000-0000-4000-8000-000000000001',
  'delivered', 2, (select friday from deletion_slots),
  '{"detergent":"eco","notes":"Gate code 1234, call 714-555-0199"}'::jsonb,
  '{"name":"Driver Dan","lat":33.7455123,"lng":-117.8677123}'::jsonb,
  'JANECODE',
  true, 'charged', 2100, 500, 500,
  'pi_laundry_kept', 'pm_card_gone', (select friday from deletion_slots)
);

insert into public.orders (id, user_id, address_id, stage, bag_count, scheduled_for, paid, payment_status, amount_cents) values
  ('d2222222-2222-4222-8222-222222222222', 'd1000000-0000-4000-8000-000000000002', 'd4000000-0000-4000-8000-000000000002', 'delivered', 1, (select friday from deletion_slots), true, 'charged', 800),
  ('d2333333-3333-4333-8333-333333333333', 'd1000000-0000-4000-8000-000000000003', 'd4000000-0000-4000-8000-000000000003', 'picked_up', 1, (select friday from deletion_slots), false, 'method_saved', 700),
  ('d2444444-4444-4444-8444-444444444444', 'd1000000-0000-4000-8000-000000000004', null, 'delivered', 1, (select friday from deletion_slots), false, 'failed', 999);

insert into public.retail_orders (id, user_id, status, subtotal_cents) values
  ('d3000000-0000-4000-8000-000000000001', 'd1000000-0000-4000-8000-000000000001', 'pending_payment', 3498);
insert into public.retail_order_items (retail_order_id, retailer_id, product_id, name, qty, unit_price_cents) values
  ('d3000000-0000-4000-8000-000000000001', 'target', 'tg1', 'Hand Soap Refill', 1, 549);
update public.retail_orders
set status = 'paid', stripe_payment_intent_id = 'pi_retail_kept'
where id = 'd3000000-0000-4000-8000-000000000001';
update public.retail_orders
set status = 'delivered'
where id = 'd3000000-0000-4000-8000-000000000001';

insert into public.retail_orders (id, user_id, status, subtotal_cents, stripe_payment_intent_id) values
  ('d3000000-0000-4000-8000-000000000005', 'd1000000-0000-4000-8000-000000000005', 'out_for_delivery', 1200, 'pi_retail_open');

update public.stops
set notes = 'Call Jane Rivera 714-555-0199', proof_photo_path = 'proofs/jane-door.jpg'
where order_id = 'd2111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup';

insert into public.ratings (order_id, user_id, driver, timeliness, quality, tip_cents, comments) values
  ('d2111111-1111-4111-8111-111111111111', 'd1000000-0000-4000-8000-000000000001', 5, 4, 5, 500, 'Jane was lovely');

insert into public.custody_photos (order_id, stage, storage_path, captured_by) values
  ('d2111111-1111-4111-8111-111111111111', 'delivered', 'd1000000-0000-4000-8000-000000000001/door.jpg', 'driver');

insert into storage.objects (bucket_id, name, owner) values
  ('custody-photos', 'd1000000-0000-4000-8000-000000000001/door.jpg', 'd1000000-0000-4000-8000-000000000001'),
  ('custody-photos', 'proofs/jane-door.jpg', 'd1000000-0000-4000-8000-000000000001');

insert into public.bag_events (bag_id, from_status, to_status, actor_id, note)
select id, 'ready', 'delivered', 'd1000000-0000-4000-8000-000000000001', 'Left with Jane Rivera at 123 Main St'
from public.bags
where order_id = 'd2111111-1111-4111-8111-111111111111'
limit 1;

insert into public.push_tokens (token, user_id, platform) values
  ('ExponentPushToken[m1]', 'd1000000-0000-4000-8000-000000000001', 'ios'),
  ('ExponentPushToken[m2]', 'd1000000-0000-4000-8000-000000000002', 'ios');
insert into public.standing_pickups (user_id, weekday, bags) values
  ('d1000000-0000-4000-8000-000000000001', 2, 1);
insert into public.subscriptions (user_id, plan, pickup_day, preferences) values
  ('d1000000-0000-4000-8000-000000000001', 'household', 2, '{"notes":"Jane Rivera"}'::jsonb);
insert into public.notifications (user_id, title, body) values
  ('d1000000-0000-4000-8000-000000000001', 'Hi Jane', 'Your laundry is ready');
insert into public.referrals (user_id, code) values
  ('d1000000-0000-4000-8000-000000000001', 'JANECODE'),
  ('d1000000-0000-4000-8000-000000000002', 'OTHERCODE');
insert into public.loyalty_ledger (user_id, delta, reason) values
  ('d1000000-0000-4000-8000-000000000001', 10, 'Jane signup');
insert into public.chat_messages (order_id, sender_id, role, body) values
  ('d2111111-1111-4111-8111-111111111111', 'd1000000-0000-4000-8000-000000000001', 'customer', 'Meet Jane Rivera at 123 Main St');
insert into public.claims (user_id, order_id, issue, details, photo_path) values
  ('d1000000-0000-4000-8000-000000000001', 'd2111111-1111-4111-8111-111111111111', 'stain', 'Call 714-555-0199', 'claims/jane.jpg');

do $$
begin
  if to_regclass('public.waitlist') is null then
    create table public.waitlist (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null,
      email text not null
    );
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'waitlist' and column_name = 'consent'
  ) then
    insert into public.waitlist (user_id, email, zip, consent) values
      ('d1000000-0000-4000-8000-000000000001', 'jane@example.com', '92660', true),
      ('d1000000-0000-4000-8000-000000000002', 'other@example.com', '92660', true);
  else
    insert into public.waitlist (user_id, email) values
      ('d1000000-0000-4000-8000-000000000001', 'jane@example.com'),
      ('d1000000-0000-4000-8000-000000000002', 'other@example.com');
  end if;
  if to_regclass('public.push_dispatches') is null then
    create table public.push_dispatches (
      dedupe_key text primary key,
      user_id uuid,
      title text,
      body text
    );
  end if;
  insert into public.push_dispatches (dedupe_key, user_id, title, body) values
    ('b43-jane', 'd1000000-0000-4000-8000-000000000002', 'Jane Rivera assigned', 'Stop for Jane Rivera');
  insert into public.notifications (user_id, title, body) values
    ('d1000000-0000-4000-8000-000000000002', 'Pickup for Jane Rivera', 'Jane Rivera has bags ready');
end $$;

create table public.saved_preferences (
  user_id uuid primary key,
  notes text
);
insert into public.saved_preferences (user_id, notes) values
  ('d1000000-0000-4000-8000-000000000001', 'Jane likes eco soap');

create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  amount_cents int not null,
  stripe_payment_intent_id text,
  zip text,
  email text,
  line1 text,
  created_at timestamptz not null default '2026-05-01T18:05:00Z'
);
insert into public.receipts (user_id, amount_cents, stripe_payment_intent_id, zip, email, line1) values
  ('d1000000-0000-4000-8000-000000000001', 2100, 'pi_laundry_kept', '92660', 'jane@example.com', '123 Main St');

create temp table money_before as
select
  (select coalesce(sum(amount_cents), 0) from public.orders) as laundry_cents,
  (select coalesce(sum(subtotal_cents), 0) from public.retail_orders) as retail_cents,
  (select count(*) from public.orders) as order_count,
  (public.impact_network()->>'bags_washed')::int as bags;

select is(
  public.account_deletion_block_reason('d1000000-0000-4000-8000-000000000003'),
  'We''ll finish returning your bags first',
  'picked-up laundry is active'
);
select throws_ok(
  $$ select public.anonymize_deleted_account('d1000000-0000-4000-8000-000000000003') $$,
  'P0001',
  'We''ll finish returning your bags first',
  'anonymize refuses picked-up laundry'
);
select is(
  (select count(*) from public.addresses where user_id = 'd1000000-0000-4000-8000-000000000003')::int,
  1,
  'active member keeps their address'
);
select is(
  (select user_id::text from public.orders where id = 'd2333333-3333-4333-8333-333333333333'),
  'd1000000-0000-4000-8000-000000000003',
  'active order stays linked'
);

select is(
  public.account_deletion_block_reason('d1000000-0000-4000-8000-000000000004'),
  'We''ll finish returning your bags first',
  'a delivered order with a failed payment blocks deletion'
);
select is(
  (select amount_cents from public.orders where id = 'd2444444-4444-4444-8444-444444444444'),
  999,
  'leaving a delivered order alone keeps its charge amount'
);

select is(
  public.account_deletion_block_reason('d1000000-0000-4000-8000-000000000005'),
  'We''ll finish returning your bags first',
  'a store order still on the way blocks deletion'
);

select ok(
  public.account_deletion_block_reason('d1000000-0000-4000-8000-000000000001') is null,
  'a delivered, charged order may be deleted'
);

select is(
  (public.anonymize_deleted_account('d1000000-0000-4000-8000-000000000001')->>'ok')::boolean,
  true,
  'finished account is anonymized'
);

select ok(
  (select user_id is null from public.orders where id = 'd2111111-1111-4111-8111-111111111111'),
  'order user link is removed'
);
select is((select zip from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), '92660', 'tax zip is kept');
select is((select amount_cents from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 2100, 'laundry total is kept');
select is((select tip_cents from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 500, 'tip total is kept');
select is((select stripe_payment_intent_id from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 'pi_laundry_kept', 'Stripe charge id is kept');
select ok((select stripe_payment_method_id is null from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 'saved card id is removed');
select ok((select paid from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 'paid flag is kept');
select ok(
  (select scheduled_for = (select friday from deletion_slots) from public.orders where id = 'd2111111-1111-4111-8111-111111111111'),
  'order date is kept'
);
select is((select preferences::text from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), '{}', 'preference notes are cleared');
select ok((select driver is null from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 'home coordinates on the driver snapshot are removed');
select ok((select promo_code is null from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 'personal promo code is removed');
select is((select bag_count from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 2, 'bag count is kept');
select is((select count(*) from public.bags where order_id = 'd2111111-1111-4111-8111-111111111111')::int, 2, 'bag rows stay');
select ok(
  (select note is null from public.bag_events where note is null or bag_id in (select id from public.bags where order_id = 'd2111111-1111-4111-8111-111111111111') limit 1),
  'bag notes are cleared'
);

select is((select driver from public.ratings where order_id = 'd2111111-1111-4111-8111-111111111111'), 5, 'rating score is kept');
select ok((select comments is null from public.ratings where order_id = 'd2111111-1111-4111-8111-111111111111'), 'rating comment is removed');
select ok((select user_id is null from public.ratings where order_id = 'd2111111-1111-4111-8111-111111111111'), 'rating is detached from the member');

select is((select count(*) from public.addresses where line1 = '123 Main St')::int, 0, 'street address row is deleted');
select is((select line1 from public.addresses where id = 'd4000000-0000-4000-8000-000000000002'), '9 Other Ave', 'another member keeps their street');
select is((select phone from public.profiles where id = 'd1000000-0000-4000-8000-000000000002'), '949-555-0100', 'another member keeps their phone');
select ok((select phone is null and full_name is null and stripe_customer_id is null from public.profiles where id = 'd1000000-0000-4000-8000-000000000001'), 'name, phone, and Stripe customer id are cleared');

select is((select count(*) from public.push_tokens where user_id = 'd1000000-0000-4000-8000-000000000001')::int, 0, 'push tokens are deleted');
select is((select count(*) from public.push_tokens where user_id = 'd1000000-0000-4000-8000-000000000002')::int, 1, 'another member keeps their push token');
select is((select count(*) from public.standing_pickups where user_id = 'd1000000-0000-4000-8000-000000000001')::int, 0, 'standing pickup is deleted');
select is((select count(*) from public.subscriptions where user_id = 'd1000000-0000-4000-8000-000000000001')::int, 0, 'saved subscription preferences are deleted');
select is((select count(*) from public.notifications where user_id = 'd1000000-0000-4000-8000-000000000001')::int, 0, 'notifications are deleted');
select is((select count(*) from public.referrals where code = 'JANECODE')::int, 0, 'referral row is deleted');
select is((select count(*) from public.referrals where code = 'OTHERCODE')::int, 1, 'another referral stays');
select is((select count(*) from public.loyalty_ledger where user_id = 'd1000000-0000-4000-8000-000000000001')::int, 0, 'loyalty rows are deleted');
select is((select count(*) from public.chat_messages where order_id = 'd2111111-1111-4111-8111-111111111111')::int, 0, 'chat is deleted');
select is((select count(*) from public.claims where user_id = 'd1000000-0000-4000-8000-000000000001')::int, 0, 'claims are deleted');
select is((select count(*) from public.custody_photos where order_id = 'd2111111-1111-4111-8111-111111111111')::int, 0, 'custody photos are deleted');
select is(
  (select count(*) from storage.objects where name in (
    'd1000000-0000-4000-8000-000000000001/door.jpg',
    'proofs/jane-door.jpg'
  ))::int,
  2,
  'bucket rows stay until the Storage API removes the files'
);

select ok(
  not exists (
    select 1 from public.orders where preferences::text ilike '%714-555-0199%' or coalesce(driver::text, '') ilike '%33.7455123%'
  )
  and not exists (select 1 from public.stops where address_line ilike '%123 Main%' or coalesce(notes, '') ilike '%Jane%' or customer_name ilike '%Jane%')
  and not exists (select 1 from public.bag_events where coalesce(note, '') ilike '%Jane%' or coalesce(note, '') ilike '%Main%')
  and not exists (select 1 from public.profiles where phone = '714-555-0199' or full_name = 'Jane Rivera'),
  'no name, phone, or street remains on the kept rows'
);

select is(
  (select address_line from public.stops where order_id = 'd2111111-1111-4111-8111-111111111111' and kind = 'laundry_pickup'),
  'Redacted',
  'laundry stop street is redacted'
);
select ok(
  (select address_line ilike '%17th%' from public.stops where retail_order_id = 'd3000000-0000-4000-8000-000000000001' and kind = 'retail_store_pickup'),
  'store counter address stays'
);
select is(
  (select address_line from public.stops where retail_order_id = 'd3000000-0000-4000-8000-000000000001' and kind = 'retail_dropoff'),
  'Redacted',
  'drop-off street is redacted'
);

select ok((select user_id is null from public.retail_orders where id = 'd3000000-0000-4000-8000-000000000001'), 'retail order is detached');
select is((select subtotal_cents from public.retail_orders where id = 'd3000000-0000-4000-8000-000000000001'), 3498, 'retail total is kept');
select is((select stripe_payment_intent_id from public.retail_orders where id = 'd3000000-0000-4000-8000-000000000001'), 'pi_retail_kept', 'retail Stripe id is kept');
select is((select zip from public.retail_orders where id = 'd3000000-0000-4000-8000-000000000001'), '92660', 'retail tax zip is kept');

select is((select count(*) from public.waitlist where email = 'jane@example.com')::int, 0, 'waitlist row is deleted');
select is((select count(*) from public.waitlist where email = 'other@example.com')::int, 1, 'another waitlist row stays');
select is((select body from public.push_dispatches where dedupe_key = 'b43-jane'), 'Stop for Jane Rivera', 'another member push copy is not rewritten');
select is((select title from public.notifications where user_id = 'd1000000-0000-4000-8000-000000000002' and title like 'Pickup%'), 'Pickup for Jane Rivera', 'another member inbox copy is not rewritten');
select is((select count(*) from public.saved_preferences where user_id = 'd1000000-0000-4000-8000-000000000001')::int, 0, 'saved preferences are deleted');
select is((select amount_cents from public.receipts where stripe_payment_intent_id = 'pi_laundry_kept'), 2100, 'receipt total is kept');
select is((select stripe_payment_intent_id from public.receipts where amount_cents = 2100), 'pi_laundry_kept', 'receipt Stripe id is kept');
select is((select zip from public.receipts where amount_cents = 2100), '92660', 'receipt zip is kept');
select ok((select user_id is null and email is null and line1 is null from public.receipts where amount_cents = 2100), 'receipt personal fields are cleared');

select is((select coalesce(sum(amount_cents), 0) from public.orders), (select laundry_cents from money_before), 'laundry totals are unchanged');
select is((select coalesce(sum(subtotal_cents), 0) from public.retail_orders), (select retail_cents from money_before), 'retail totals are unchanged');
select is((select count(*) from public.orders), (select order_count from money_before), 'orders were not deleted');
select is((public.impact_network()->>'bags_washed')::int, (select bags from money_before), 'washed bag total is unchanged');

select is(
  (public.anonymize_deleted_account('d1000000-0000-4000-8000-000000000001')->>'ok')::boolean,
  true,
  'a second deletion is a no-op success'
);
select is((select amount_cents from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), 2100, 'retry does not change the total');
select is((select zip from public.orders where id = 'd2111111-1111-4111-8111-111111111111'), '92660', 'retry does not drop the zip');

set local role service_role;
select ok(
  public.account_deletion_block_reason('d1000000-0000-4000-8000-000000000099') is null,
  'service role may check deletion'
);
select throws_ok(
  $$ select public.redact_optional_user_table('waitlist', 'd1000000-0000-4000-8000-000000000099') $$,
  '42501',
  'permission denied for function redact_optional_user_table',
  'clients and the service role cannot call the helper directly'
);
reset role;

set local role authenticated;
select throws_ok(
  $$ select public.anonymize_deleted_account('d1000000-0000-4000-8000-000000000002') $$,
  '42501',
  'permission denied for function anonymize_deleted_account',
  'members cannot anonymize from the client'
);
select throws_ok(
  $$ select public.account_deletion_block_reason('d1000000-0000-4000-8000-000000000002') $$,
  '42501',
  'permission denied for function account_deletion_block_reason',
  'members cannot probe the deletion check'
);
reset role;

select * from finish();
rollback;
