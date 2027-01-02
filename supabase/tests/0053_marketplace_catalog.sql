-- pgTAP for migration 0053. Local database only.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '-53@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values ('a5300000-0000-4000-8000-000000000001', 'owner'), ('a5300000-0000-4000-8000-000000000002', 'rival'),
             ('a5300000-0000-4000-8000-000000000003', 'boss'), ('a5300000-0000-4000-8000-000000000004', 'shopper')) v(id, name);
update public.profiles set is_admin = true where id = 'a5300000-0000-4000-8000-000000000003';
create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a5300000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a5300000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;
create table public.test_ids (name text primary key, id uuid);
grant all on public.test_ids to authenticated;
create function public.test_id(p_name text) returns uuid language sql stable as $$ select id from public.test_ids where name = p_name $$;
create function public.test_save(p_store uuid, p_name text default 'Test Gifts') returns uuid language sql as $$
  select public.save_store(p_store, p_name, 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[{"weekday":1,"opens":"10:00","closes":"18:00"}]') $$;

update public.app_settings set value = 'true' where key = 'partner_applications_open';
select ok(not has_table_privilege('anon', 'public.products', 'select'), 'signed-out visitors read nothing');

-- ── A partner sets up ──────────────────────────────────────
select public.test_as(1);
set local role authenticated;
select throws_ok($$ select public.test_save(null) $$, 'Only a partner can add a store', 'apply first');
insert into public.test_ids values ('partner', public.apply_as_partner('Test Gifts', 'Tess Owner', '(949) 555-0100'));
select is(public.apply_as_partner('Again', 'Tess Owner', '9495550100'), public.test_id('partner'), 'applying twice is one application');
select is((select status from public.partners), 'applied', 'and it waits');
insert into public.test_ids values ('store', public.test_save(null));
select throws_ok($$ select public.submit_store(public.test_id('store')) $$, 'Publish at least one product first', 'an empty store can''t be sent');
select throws_ok($$ select public.save_store(public.test_id('store'), 'Test Gifts', 'guns', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[]') $$, '23514', null, 'only the kinds of store we take');
select throws_ok($$ select public.save_store(public.test_id('store'), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[{"weekday":1,"opens":"18:00","closes":"10:00"}]') $$, '23514', null, 'closing before opening is refused');

select results_eq($$ select * from public.save_products(public.test_id('store'), 'csv', '[
  {"external_id":"C1","name":"Lavender Candle","price_cents":2400,"stock":5,"image_url":"https://shop.test/candle.jpg?v=1"},
  {"external_id":"C2","name":"Birthday Card","price_cents":600,"stock":0},
  {"external_id":"C3","name":"Ceramic Mug","price_cents":1800}]') $$, $$ values (3, 0) $$, 'three products from a file');
select is((select count(*)::int from public.products where status = 'draft'), 3, 'new ones wait to be looked over');
select throws_ok($$ select public.save_products(public.test_id('store'), 'csv', '[{"external_id":"C9","name":"Fine","price_cents":100},{"external_id":"C8","name":"Free","price_cents":0}]') $$, '23514', null, 'one bad row');
select is((select count(*)::int from public.products), 3, 'and nothing is saved');
select throws_ok($$ select public.save_products(public.test_id('store'), 'csv', '[{"external_id":"C9","name":"One","price_cents":100},{"external_id":"C9","name":"Two","price_cents":100}]') $$, 'Two products have the same id', 'the same id twice is refused');
select throws_ok($$ select public.save_products(public.test_id('store'), 'csv', '[{"external_id":"C9","name":"One","price_cents":100,"image_url":"http://x.test/a.jpg"}]') $$, '23514', null, 'a photo needs a secure link');
select throws_ok($$ insert into public.products (store_id, external_id, name, price_cents) values (public.test_id('store'), 'x', 'Direct', 100) $$, '42501', null, 'nobody writes a product directly');
select is(public.set_product_status(public.test_id('store'), (select array_agg(id) from public.products), 'live'), 3, 'the store publishes them');
select lives_ok($$ select public.submit_store(public.test_id('store')) $$, 'and sends the store');
select throws_ok($$ select public.review_store(public.test_id('store'), 'live') $$, '42501', null, 'but can''t approve it');
select throws_ok($$ select public.review_partner(public.test_id('partner'), 'approved') $$, '42501', null, 'or themselves');
select throws_ok($$ update public.partners set commission_bps = 0 $$, '42501', null, 'or change the commission');
reset role;
select is((select count(*)::int from public.notifications where user_id = 'a5300000-0000-4000-8000-000000000003' and title = 'A store is ready to review'), 1, 'the admin is told');

-- ── Another partner ────────────────────────────────────────
select public.test_as(2);
set local role authenticated;
select public.apply_as_partner('Rival Gifts', 'Ray Rival', '9495550101');
select throws_ok($$ select public.test_save(public.test_id('store'), 'Taken Over') $$, 'That isn''t your store', 'can''t change it');
select throws_ok($$ select public.save_products(public.test_id('store'), 'csv', '[{"external_id":"C1","name":"Lavender Candle","price_cents":1}]') $$, 'That isn''t your store', 'or its prices');
select throws_ok($$ select public.set_product_status(public.test_id('store'), '{}', 'hidden') $$, 'That isn''t your store', 'or hide its products');
select is((select count(*)::int from public.stores) + (select count(*)::int from public.products), 0, 'or see it before it''s live');
select is((select count(*)::int from public.partners), 1, 'or see anyone else''s application');
reset role;

-- ── The admin ──────────────────────────────────────────────
select public.test_as(3);
set local role authenticated;
select throws_ok($$ select public.review_store(public.test_id('store'), 'live') $$, 'Approve the partner first', 'the partner comes first');
select public.review_partner(public.test_id('partner'), 'approved');
select throws_ok($$ select public.review_store(public.test_id('store'), 'returned') $$, 'Tell them why', 'sending it back needs a reason');
select public.review_store(public.test_id('store'), 'live');
reset role;
select public.test_as(4);
set local role authenticated;
select is((select count(*)::int from public.live_stores()) + (select count(*)::int from public.products), 0, 'approved, but the marketplace is off, so shoppers see nothing');
reset role;
update public.app_settings set value = 'true' where key = 'marketplace_open';

-- ── The shopper ────────────────────────────────────────────
select public.test_as(4);
set local role authenticated;
select results_eq($$ select name collate "default", products, miles from public.live_stores(33.62, -117.90) $$, $$ values ('Test Gifts', 3, 0.0::double precision) $$, 'then the store is there');
select is((select count(*)::int from public.partners), 0, 'with nothing about the partner or its commission');
select results_eq($$ select name collate "default" from public.search_products('lavendar candel') $$, $$ values ('Lavender Candle') $$, 'search forgives typos');
select results_eq($$ select name collate "default", in_stock from public.search_products('card') $$, $$ values ('Birthday Card', false) $$, 'and says what is sold out');
select results_eq($$ select in_stock from public.search_products('mug') $$, $$ values (true) $$, 'a store that doesn''t count stock has it');
select is((select count(*)::int from public.search_products('bicycle')) + (select count(*)::int from public.search_products('a')) + (select count(*)::int from public.search_products(null)), 0, 'nothing is not a match');
select ok(public.store_open_at(public.test_id('store'), '2027-01-04 10:00-08'), 'open on the minute');
select ok(not public.store_open_at(public.test_id('store'), '2027-01-04 18:00-08'), 'closed on the minute');
select ok(not public.store_open_at(public.test_id('store'), '2027-01-05 12:00-08'), 'closed on a day it doesn''t list');
select ok(public.store_open_at(public.test_id('store'), '2027-07-05 10:00-07'), 'summer time too');
reset role;
insert into public.store_closed_days values (public.test_id('store'), '2027-01-04');
select ok(not public.store_open_at(public.test_id('store'), '2027-01-04 12:00-08'), 'and on a holiday');

-- ── Changes after it's live ────────────────────────────────
select public.test_as(3);
set local role authenticated;
select public.block_product((select id from public.products where external_id = 'C3'), 'Not allowed here');
reset role;
select public.test_as(1);
set local role authenticated;
select is(public.set_product_status(public.test_id('store'), (select array_agg(id) from public.products where external_id = 'C3'), 'hidden'), 1, 'a blocked product can be hidden');
select is(public.set_product_status(public.test_id('store'), (select array_agg(id) from public.products where external_id = 'C3'), 'live'), 0, 'but not published');
select public.set_product_status(public.test_id('store'), (select array_agg(id) from public.products where external_id = 'C2'), 'hidden');
select results_eq($$ select * from public.save_products(public.test_id('store'), 'csv', '[
  {"external_id":"C1","name":"Lavender Candle","price_cents":2600,"stock":4},{"external_id":"C2","name":"Birthday Card","price_cents":700},{"external_id":"C4","name":"Gift Wrap","price_cents":500}]') $$,
  $$ values (1, 2) $$, 'the next file updates two and adds one');
select results_eq($$ select external_id collate "default", price_cents, status collate "default" from public.products where external_id <> 'C3' order by 1 $$,
  $$ values ('C1', 2600, 'live'), ('C2', 700, 'hidden'), ('C4', 500, 'draft') $$, 'a price goes live, a hidden one stays hidden, and a new one waits');
select public.test_save(public.test_id('store'));
select is((select status from public.stores), 'live', 'new hours don''t take a store down');
select public.test_save(public.test_id('store'), 'Renamed Gifts');
select is((select status from public.stores), 'submitted', 'a new name is looked at again');
reset role;
select public.test_as(3);
set local role authenticated;
select public.review_store(public.test_id('store'), 'live');
select public.review_partner(public.test_id('partner'), 'paused', 'Closed for a remodel');
reset role;
select public.test_as(4);
set local role authenticated;
select is((select count(*)::int from public.live_stores()) + (select count(*)::int from public.search_products('candle')) + (select count(*)::int from public.stores), 0, 'pausing a partner takes everything down');
reset role;

drop function public.test_id(text), public.test_save(uuid, text);
\ir 0148_rollback_body.sqlinc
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
\ir 0125_rollback_body.sqlinc
\ir 0124_rollback_body.sqlinc
\ir 0123_rollback_body.sqlinc
\ir 0122_rollback_body.sqlinc
\ir 0121_rollback_body.sqlinc
\ir 0120_rollback_body.sqlinc
\ir 0119_rollback_body.sqlinc
\ir 0117_rollback_body.sqlinc
\ir 0110_rollback_body.sqlinc
\ir 0104_rollback_body.sqlinc
\ir 0103_rollback_body.sqlinc
\ir 0093_rollback_body.sqlinc
\ir 0086_rollback_body.sqlinc
drop policy if exists "customer reads own shop stops" on public.stops;
\ir 0067_rollback_body.sqlinc
\ir 0066_rollback_body.sqlinc
\ir 0065_rollback_body.sqlinc
\ir 0064_rollback_body.sqlinc
\ir 0053_rollback_body.sqlinc
select hasnt_table('public', 'products', 'rollback removes it');
\ir 0053_apply_body.sqlinc
\ir 0064_apply_body.sqlinc
\ir 0065_apply_body.sqlinc
\ir 0066_apply_body.sqlinc
\ir 0067_apply_body.sqlinc
\ir 0086_apply_body.sqlinc
\ir 0104_apply_body.sqlinc
select has_table('public', 'products', 'and it applies again');
select * from finish();
rollback;
