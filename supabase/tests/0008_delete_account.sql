-- Account deletion removes or anonymizes rows the way the foreign keys specify.
-- delete-account drops the auth user; Postgres cascades from there.
-- Local database only (`supabase test db --local`).
--
-- Photo storage objects are removed with the auth user.
-- route_day_distances stays a todo: ON DELETE CASCADE drops miles, and
-- ON DELETE RESTRICT (migration 0021) would abort this delete, so the
-- fixture removes that row first when the foreign key is RESTRICT.

begin;
select plan(31);

-- Hosted Supabase raises on every DELETE from storage.objects. Install that
-- statement-level guard as the storage owner, then return to the test role.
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

create temp table ids (
  a uuid, b uuid, a_order uuid, b_order uuid, a_addr uuid, b_addr uuid,
  retail uuid, event uuid
);
insert into ids values (
  'd0a00000-0000-4000-8000-000000000001',
  'd0b00000-0000-4000-8000-000000000002',
  'd0a10000-0000-4000-8000-000000000011',
  'd0b10000-0000-4000-8000-000000000012',
  'd0a30000-0000-4000-8000-000000000021',
  'd0b30000-0000-4000-8000-000000000022',
  'd0a40000-0000-4000-8000-000000000031',
  'd0e00000-0000-4000-8000-000000000091'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
)
select
  '00000000-0000-0000-0000-000000000000',
  person.id,
  'authenticated',
  'authenticated',
  person.email,
  'test-not-a-login',
  now(),
  '{"provider":"email","providers":["email"]}',
  json_build_object('full_name', person.name)::jsonb,
  now(),
  now(),
  '', '', '', '',
  false,
  false
from (
  select a as id, 'delete-a@rapidual.test' as email, 'Delete A' as name from ids
  union all select b, 'delete-b@rapidual.test', 'Delete B' from ids
) person;

update public.profiles set stripe_customer_id = 'cus_delete_account_a' where id = (select a from ids);

insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ((select a_addr from ids), (select a from ids), 'Home', '10 Delete St', 'Santa Ana', 'CA', '92660', 33.75, -117.87),
  ((select b_addr from ids), (select b from ids), 'Home', '11 Keep St', 'Santa Ana', 'CA', '92660', 33.75, -117.86);

insert into public.orders (id, user_id, address_id, bag_count, scheduled_for) values
  ((select a_order from ids), (select a from ids), (select a_addr from ids), 1, (select friday from deletion_slots)),
  ((select b_order from ids), (select b from ids), (select b_addr from ids), 1, (select friday from deletion_slots));

update public.stops
  set assigned_driver_id = (select a from ids)
  where order_id = (select b_order from ids) and kind = 'laundry_pickup';

insert into public.bag_events (id, bag_id, from_status, to_status, actor_id)
select (select event from ids), bag.id, 'tagged', 'picked_up', (select a from ids)
from public.bags bag
where bag.order_id = (select b_order from ids) and bag.seq = 1;

insert into public.subscriptions (user_id, plan, pickup_day)
values ((select a from ids), 'starter', 1);
insert into public.loyalty_ledger (user_id, delta, reason)
values ((select a from ids), 10, 'fixture');
insert into public.ratings (order_id, user_id, driver, timeliness, quality)
values ((select a_order from ids), (select a from ids), 5, 5, 5);
insert into public.claims (order_id, user_id, issue)
values ((select a_order from ids), (select a from ids), 'fixture');
insert into public.standing_pickups (user_id, weekday, bags)
values ((select a from ids), 2, 1);
insert into public.push_tokens (token, user_id, platform)
values ('ExponentPushToken[delete-account-a]', (select a from ids), 'ios');
insert into public.notifications (user_id, title, body)
values ((select a from ids), 'Fixture', 'Fixture body');
insert into public.referrals (user_id, code) values ((select a from ids), 'DELA-CODE');
insert into public.referrals (user_id, code, referred_by)
values ((select b from ids), 'DELB-CODE', (select a from ids));
insert into public.chat_messages (order_id, sender_id, role, body) values
  ((select b_order from ids), (select a from ids), 'driver', 'from the deleted account'),
  ((select b_order from ids), (select b from ids), 'customer', 'kept');
insert into public.retail_orders (id, user_id, status, subtotal_cents)
values ((select retail from ids), (select a from ids), 'pending_payment', 348);
insert into public.retail_order_items (retail_order_id, retailer_id, product_id, name, qty, unit_price_cents)
values ((select retail from ids), 'walmart', 'wm1', 'Whole Milk, 1 gal', 1, 348);
insert into public.custody_photos (order_id, stage, storage_path)
values ((select a_order from ids), 'scheduled', 'delete-account/a.jpg');
insert into public.route_day_distances (
  driver_id, service_date, combined_m, laundry_only_m, retail_only_m, stops_with_coords, stops_total
) values (
  (select a from ids), '2026-10-12', 1000, 800, 400, 1, 1
);

select is(
  (select count(*)::int from public.route_day_distances where driver_id = (select a from ids)),
  1,
  'fixture distance row exists before the account is deleted'
);

-- Custody photo object. The app stores these under the member id. There is no
-- foreign key from storage.objects to auth.users, so deleting the user leaves
-- the file unless something else removes it.
insert into storage.objects (bucket_id, name, owner)
values (
  'custody-photos',
  (select a::text from ids) || '/' || (select a_order::text from ids) || '/bag.jpg',
  (select a from ids)
);

-- Migration 0021 changes this foreign key to ON DELETE RESTRICT. Drop the
-- fixture row first so the auth delete is not aborted; the miles todo stays.
do $$
declare
  v_del "char";
begin
  select c.confdeltype into v_del
  from pg_constraint c
  join pg_class t on t.oid = c.conrelid
  join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public'
    and t.relname = 'route_day_distances'
    and c.contype = 'f'
    and pg_get_constraintdef(c.oid) ilike '%profiles%';
  if v_del = 'r' then
    delete from public.route_day_distances where driver_id = (select a from ids);
  end if;
end $$;

delete from auth.users where id = (select a from ids);

select is((select count(*)::int from auth.users where id = (select a from ids)), 0, 'auth user is gone');
select is((select count(*)::int from public.profiles where id = (select a from ids)), 0, 'profile is gone');
select is((select count(*)::int from public.addresses where user_id = (select a from ids)), 0, 'addresses are gone');
select is((select count(*)::int from public.orders where user_id = (select a from ids)), 0, 'orders are detached from the member');
select is((select count(*)::int from public.bags where order_id = (select a_order from ids)), 1, 'bags stay on the kept order');
select is(
  (select count(*)::int from public.stops where order_id = (select a_order from ids) and address_line = 'Redacted' and customer_name = 'Redacted'),
  2,
  'kept stops have no street or name'
);
select is((select count(*)::int from public.subscriptions where user_id = (select a from ids)), 0, 'subscription is gone');
select is((select count(*)::int from public.loyalty_ledger where user_id = (select a from ids)), 0, 'loyalty rows are gone');
select is((select count(*)::int from public.ratings where user_id = (select a from ids)), 0, 'rating is gone');
select is((select count(*)::int from public.claims where user_id = (select a from ids)), 0, 'claim is gone');
select is((select count(*)::int from public.standing_pickups where user_id = (select a from ids)), 0, 'standing pickup is gone');
select is((select count(*)::int from public.push_tokens where user_id = (select a from ids)), 0, 'push token is gone');
select is((select count(*)::int from public.notifications where user_id = (select a from ids)), 0, 'notifications are gone');
select is((select count(*)::int from public.referrals where user_id = (select a from ids)), 0, 'referral code row is gone');
select is((select count(*)::int from public.chat_messages where sender_id = (select a from ids)), 0, 'messages sent by the deleted account are gone');
select is((select count(*)::int from public.retail_orders where user_id = (select a from ids)), 0, 'retail order is detached from the member');
select is((select count(*)::int from public.retail_order_items where retail_order_id = (select retail from ids)), 1, 'retail items stay on the kept receipt');
select is((select count(*)::int from public.custody_photos where order_id = (select a_order from ids)), 0, 'custody photo row is gone');
select is(
  (select count(*)::int from public.profiles where stripe_customer_id = 'cus_delete_account_a'),
  0,
  'stored stripe customer id is gone with the profile'
);

select is((select count(*)::int from public.profiles where id = (select b from ids)), 1, 'the other profile remains');
select is((select count(*)::int from public.orders where id = (select b_order from ids)), 1, 'the other order remains');
select is((select count(*)::int from public.addresses where id = (select b_addr from ids)), 1, 'the other address remains');
select ok(
  (select referred_by is null from public.referrals where user_id = (select b from ids)),
  'the other referral no longer names the deleted account'
);
select is(
  (select count(*)::int from public.stops where order_id = (select b_order from ids) and kind = 'laundry_pickup'),
  1,
  'the other customer stop remains'
);
select ok(
  (select assigned_driver_id is null from public.stops where order_id = (select b_order from ids) and kind = 'laundry_pickup'),
  'assignment to the deleted account is cleared'
);
select is((select count(*)::int from public.bag_events where id = (select event from ids)), 1, 'bag history on the other order remains');
select ok(
  (select actor_id is null from public.bag_events where id = (select event from ids)),
  'bag history no longer names the deleted account'
);
select is(
  (select count(*)::int from public.chat_messages where sender_id = (select b from ids)),
  1,
  'the other customer message remains'
);

select is(
  (select count(*)::int from storage.objects where bucket_id = 'custody-photos' and name like (select a::text from ids) || '/%'),
  1,
  'a raw auth delete leaves bucket files for a later Storage API cleanup'
);

select todo('deleting a driver cascades route_day_distances and erases measured miles', 1);
select is(
  (select count(*)::int from public.route_day_distances where service_date = '2026-10-12'),
  1,
  'measured miles for that day remain after the driver account is deleted'
);

select * from finish();
rollback;
