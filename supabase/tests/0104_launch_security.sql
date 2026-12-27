-- pgTAP for migration 0104. Local database only.

begin;
select no_plan();

select ok(
  not exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private')
      and c.relkind = 'r'
      and not c.relrowsecurity
  ),
  'every public and private table has row security'
);

select ok(
  not exists (
    select 1 from information_schema.role_table_grants
    where table_schema = 'private' and grantee in ('anon', 'authenticated', 'PUBLIC')
  ),
  'anon and signed-in roles have no grant on private tables'
);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'a1030000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'sec-a@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Ada Shopper"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a1030000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'sec-b@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Bea Other"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a1030000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'sec-d@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Dee Driver"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a1030000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'sec-s@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Sol Store"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'a1030000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'sec-m@rapidual.test', 'x', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Mo Admin"}', now(), now(), '', '', '', '', false, false);

update public.profiles set is_driver = true where id = 'a1030000-0000-4000-8000-000000000003';
update public.profiles set is_admin = true where id = 'a1030000-0000-4000-8000-000000000005';
update public.profiles set full_name = 'Ada Shopper', phone = '949-555-0103' where id = 'a1030000-0000-4000-8000-000000000001';

insert into public.partners (id, name, contact_name, phone, status)
values ('a1030000-0000-4000-8000-000000000004', 'Corner Shop', 'Sol', '9495550104', 'approved');
insert into public.partner_members (partner_id, user_id)
values ('a1030000-0000-4000-8000-000000000004', 'a1030000-0000-4000-8000-000000000004');
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status)
values ('b1030000-0000-4000-8000-000000000001', 'a1030000-0000-4000-8000-000000000004', 'Corner Shop', 'gifts', '9 Store St', 'Newport Beach', '92660', 33.62, -117.9, 'live');

insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('c1030000-0000-4000-8000-000000000001', 'a1030000-0000-4000-8000-000000000001', 'Home', '1 Secret St', 'Newport Beach', 'CA', '92660', 33.61, -117.91),
  ('c1030000-0000-4000-8000-000000000002', 'a1030000-0000-4000-8000-000000000002', 'Home', '2 Other St', 'Newport Beach', 'CA', '92660', 33.62, -117.92);

insert into public.shop_orders (
  id, user_id, client_request_id, state, delivery, line1, city, zip, lat, lng, instructions,
  items_cents, delivery_cents, tax_bps, tax_cents
) values
  ('d1030000-0000-4000-8000-000000000001', 'a1030000-0000-4000-8000-000000000001', 'e1030000-0000-4000-8000-000000000001', 'confirmed', 'delivered', '1 Secret St', 'Newport Beach', '92660', 33.61, -117.91, 'Gate 12', 2000, 599, 775, 155),
  ('d1030000-0000-4000-8000-000000000002', 'a1030000-0000-4000-8000-000000000002', 'e1030000-0000-4000-8000-000000000002', 'confirmed', 'waiting', '2 Other St', 'Newport Beach', '92660', 33.62, -117.92, 'Side door', 2000, 599, 775, 155);

insert into public.stops (id, service_date, seq, kind, shop_order_id, customer_name, address_line, lat, lng, notes, zip)
values
  ('f1030000-0000-4000-8000-000000000001', current_date, 1, 'retail_dropoff', 'd1030000-0000-4000-8000-000000000001', 'Ada Shopper', '1 Secret St', 33.61, -117.91, 'Gate 12', '92660'),
  ('f1030000-0000-4000-8000-000000000002', current_date, 2, 'retail_dropoff', 'd1030000-0000-4000-8000-000000000002', 'Bea Other', '2 Other St', 33.62, -117.92, 'Side door', '92660');

insert into public.jobs (id, mode, state, user_id, zip, lat, lng, bags, handoff, instructions, bag_cents, client_request_id)
values ('11030000-0000-4000-8000-000000000002', 'on_demand', 'delivered', 'a1030000-0000-4000-8000-000000000002', '92660', 33.62, -117.92, 2, 'leave_at_door', 'Side door', 1400, '21030000-0000-4000-8000-000000000002');

create function pg_temp.as_user(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
end $$;

-- Customer A sees their own door and not Bea's.
select pg_temp.as_user('a1030000-0000-4000-8000-000000000001');
set local role authenticated;
select is((select count(*)::int from public.shop_orders), 1, 'a customer reads only their own store order');
select is((select count(*)::int from public.stops where shop_order_id is not null), 1, 'a customer reads only their own store-order stop');
select is((select address_line from public.stops where id = 'f1030000-0000-4000-8000-000000000001'), '1 Secret St', 'and that stop is their own door');
select is((select count(*)::int from public.addresses), 1, 'a customer reads only their own address');
select is((select count(*)::int from public.jobs), 0, 'a customer does not read someone else''s job');
reset role;

-- Customer B cannot read A's order, stop, or address.
select pg_temp.as_user('a1030000-0000-4000-8000-000000000002');
set local role authenticated;
select is((select count(*)::int from public.shop_orders where user_id = 'a1030000-0000-4000-8000-000000000001'), 0, 'another customer cannot read that store order');
select is((select count(*)::int from public.stops where id = 'f1030000-0000-4000-8000-000000000001'), 0, 'another customer cannot read that door');
select is((select count(*)::int from public.addresses where line1 = '1 Secret St'), 0, 'another customer cannot read that address');
reset role;

-- An unassigned driver sees neither door.
select pg_temp.as_user('a1030000-0000-4000-8000-000000000003');
set local role authenticated;
select is((select count(*)::int from public.stops where shop_order_id is not null), 0, 'a driver who is not assigned sees no store-order stop');
select is((select count(*)::int from public.addresses), 0, 'and no customer address');
select is((select count(*)::int from public.shop_orders), 0, 'and no store order');
reset role;

-- Store staff do not read the shopper's order row or street.
select pg_temp.as_user('a1030000-0000-4000-8000-000000000004');
set local role authenticated;
select is((select count(*)::int from public.shop_orders), 0, 'store staff cannot read shop order rows');
select is((select count(*)::int from public.stops where shop_order_id is not null), 0, 'store staff cannot read the customer drop-off');
select throws_ok($$select * from private.shop_searches$$, '42501', null, 'store staff cannot read search rows');
reset role;

-- Admin can read the orders.
select pg_temp.as_user('a1030000-0000-4000-8000-000000000005');
set local role authenticated;
select is((select count(*)::int from public.shop_orders where id in ('d1030000-0000-4000-8000-000000000001', 'd1030000-0000-4000-8000-000000000002')), 2, 'an admin reads both store orders');
reset role;
select set_config('request.jwt.claim.sub', '', true);
select set_config('request.jwt.claim.role', 'anon', true);
select set_config('request.jwt.claims', '{"role":"anon"}', true);

set local role anon;
select is((select count(*)::int from public.addresses), 0, 'anon reads no address');
select is((select count(*)::int from public.orders), 0, 'anon reads no laundry order');
reset role;

-- Open store delivery and an open pickup both block deletion.
select pg_temp.as_server();
select is(public.account_deletion_block_reason('a1030000-0000-4000-8000-000000000002'), 'We''ll finish returning your bags first', 'an open store delivery blocks deletion');
insert into public.jobs (id, mode, state, user_id, zip, lat, lng, bags, handoff, instructions, bag_cents, client_request_id)
values ('11030000-0000-4000-8000-000000000001', 'on_demand', 'accepted', 'a1030000-0000-4000-8000-000000000001', '92660', 33.61, -117.91, 1, 'in_person', 'Buzz', 1400, '21030000-0000-4000-8000-000000000001');
select is(public.account_deletion_block_reason('a1030000-0000-4000-8000-000000000001'), 'We''ll finish returning your bags first', 'an open pickup blocks deletion');
update public.jobs set state = 'delivered' where id = '11030000-0000-4000-8000-000000000001';
select is(public.account_deletion_block_reason('a1030000-0000-4000-8000-000000000001'), null, 'a finished store order and pickup can be deleted');

select lives_ok($$select public.anonymize_deleted_account('a1030000-0000-4000-8000-000000000001')$$, 'deletion clears the finished account');
select is((select user_id from public.shop_orders where id = 'd1030000-0000-4000-8000-000000000001'), null, 'the store order no longer names the customer');
select is((select line1 from public.shop_orders where id = 'd1030000-0000-4000-8000-000000000001'), null, 'the store order street is gone');
select is((select instructions from public.shop_orders where id = 'd1030000-0000-4000-8000-000000000001'), null, 'the store order notes are gone');
select is((select lat from public.shop_orders where id = 'd1030000-0000-4000-8000-000000000001'), null, 'the store order pin is gone');
select ok((select customer_name is distinct from 'Ada Shopper' and address_line is distinct from '1 Secret St' and lat is null from public.stops where id = 'f1030000-0000-4000-8000-000000000001'), 'the drop-off name, street, and pin are gone');
select is((select notes from public.stops where id = 'f1030000-0000-4000-8000-000000000001'), null, 'the drop-off notes are gone');
select is((select user_id from public.jobs where id = '11030000-0000-4000-8000-000000000001'), null, 'the job no longer names the customer');
select is((select lat from public.jobs where id = '11030000-0000-4000-8000-000000000001'), null, 'the job pin is gone');
select is((select instructions from public.jobs where id = '11030000-0000-4000-8000-000000000001'), null, 'the job notes are gone');
select is((select count(*)::int from public.addresses where user_id = 'a1030000-0000-4000-8000-000000000001'), 0, 'saved addresses are gone');
select is((select full_name from public.profiles where id = 'a1030000-0000-4000-8000-000000000001'), null, 'the profile name is gone');
select is((select line1 from public.shop_orders where id = 'd1030000-0000-4000-8000-000000000002'), '2 Other St', 'the other customer''s street stays');

-- Searches older than 60 days are removed even when that person never searches again.
insert into private.shop_searches (user_id, term, day, found) values
  ('a1030000-0000-4000-8000-000000000002', 'old soap', (now() at time zone 'America/Los_Angeles')::date - 61, 0),
  ('a1030000-0000-4000-8000-000000000002', 'new soap', (now() at time zone 'America/Los_Angeles')::date - 2, 0);
select is(public.purge_old_shop_searches(), 1, 'the nightly purge deletes a search older than 60 days');
select is((select count(*)::int from private.shop_searches where term = 'old soap'), 0, 'the old search is gone');
select is((select count(*)::int from private.shop_searches where term = 'new soap'), 1, 'a recent search stays');

select pg_temp.as_server();
select is(public.take_edge_rate_limit('test:bucket', 2, 60), true, 'the first call is inside the limit');
select is(public.take_edge_rate_limit('test:bucket', 2, 60), true, 'the second call is inside the limit');
select is(public.take_edge_rate_limit('test:bucket', 2, 60), false, 'the next call is refused');
update public.app_settings set value = '{"enabled": false}' where key = 'edge_rate_limit';
select is(public.take_edge_rate_limit('test:bucket', 2, 60), true, 'the switch lets calls through');

select pg_temp.as_user('a1030000-0000-4000-8000-000000000002');
set local role authenticated;
select throws_ok($$select public.take_edge_rate_limit('test:bucket', 2, 60)$$, '42501', null, 'a signed-in user cannot move the counter');
select throws_ok($$select public.purge_old_shop_searches()$$, '42501', null, 'a signed-in user cannot run the purge');
reset role;

select * from finish();
rollback;
