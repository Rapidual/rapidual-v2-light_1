-- pgTAP for migration 0103. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

create function public.uid(p int) returns uuid language sql immutable as $$ select public.t_user(p) $$;
create function public.st() returns uuid language sql stable as $$ select 'b9400000-0000-4000-8000-000000000001'::uuid $$;
insert into public.app_settings (key, value) values (
  'closed_dates',
  '[{"date": "2026-12-25", "name": "Christmas Day"}, {"date": "2027-01-01", "name": "New Year''s Day"}]'
) on conflict (key) do update set value = excluded.value;

-- ── Off ──
select public.t_as(3);
set local role authenticated;
select is(public.retailer_ops(), false, 'off until someone turns it on');
select throws_ok($$ select public.retailer_onboard(public.uid(2), 'Westcliff Gifts', 'Pat', '9495550199', 'Open House Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[{"weekday":1,"opens":"10:00","closes":"18:00"}]') $$, 'P0001', 'Retailer ops isn''t on', 'onboarding stays closed');
reset role;

update public.app_settings set value = '{"enabled": true}' where key = 'retailer_ops';

-- ── Onboarding ──
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.retailer_onboard(public.uid(1), 'Nope', 'Pat', '9495550199', 'Nope', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[{"weekday":1,"opens":"10:00","closes":"18:00"}]') $$, '42501', 'Only an admin can open a new partner this way', 'a shopper cannot open a partner');
reset role;

select public.t_as(3);
set local role authenticated;
select throws_ok($$ select public.retailer_onboard(public.uid(2), 'Westcliff Gifts', 'Pat', '9495550199', 'Open House Gifts', 'gifts', '1 Test Way', 'Newport Beach', '90001', 33.62, -117.90, '[{"weekday":1,"opens":"10:00","closes":"18:00"}]') $$, '22023', 'That ZIP isn''t in the Orange County area', 'outside the area');
select lives_ok($$ select public.retailer_onboard(public.uid(2), 'Westcliff Gifts', 'Pat', '9495550199', 'Open House Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[{"weekday":1,"opens":"10:00","closes":"18:00"},{"weekday":2,"opens":"10:00","closes":"18:00"},{"weekday":3,"opens":"10:00","closes":"18:00"},{"weekday":4,"opens":"10:00","closes":"18:00"},{"weekday":5,"opens":"10:00","closes":"18:00"}]') $$, 'an admin can onboard a local store');
reset role;
select is((select status from public.partners where name = 'Westcliff Gifts'), 'applied', 'the partner still waits for review');
select is((select status from public.stores where name = 'Open House Gifts'), 'draft', 'and the store stays a draft');
select is((select count(*)::int from public.store_closed_days d join public.stores s on s.id = d.store_id where s.name = 'Open House Gifts' and d.day in ('2026-12-25', '2027-01-01')), 2, 'Christmas Day and New Year''s Day are closed');
select is((select count(*)::int from private.retailer_ops_events where kind = 'onboard'), 1, 'the onboard is written down');

select public.t_as(3);
-- Same owner, same store: one store.
select is((public.retailer_onboard(public.uid(2), 'Westcliff Gifts', 'Pat', '9495550199', 'Open House Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[{"weekday":1,"opens":"10:00","closes":"18:00"}]') ->> 'store_id'),
  (select id::text from public.stores where name = 'Open House Gifts'), 'onboarding twice is one store');

-- Hours and holidays
select ok(not public.retailer_store_open_at((select id from public.stores where name = 'Open House Gifts'), '2026-12-25 12:00-08'), 'closed on Christmas even if the weekday is open');
select ok(public.retailer_store_open_at((select id from public.stores where name = 'Open House Gifts'), '2026-12-21 12:00-08'), 'open on a Monday inside hours');
select ok(not public.store_open_at((select id from public.stores where name = 'Open House Gifts'), '2026-12-25 12:00-08'), 'the existing open check already sees the store day off');

-- Catalog
select is((public.retailer_ingest_catalog((select id from public.stores where name = 'Open House Gifts'), '[
  {"external_id":"C1","name":"Lavender Candle","price_cents":2400,"stock":5,"barcode":"01234567"},
  {"external_id":"C2","name":"Birthday Card","price_cents":600,"stock":0,"barcode":"01234568"}
]') ->> 'added')::int, 2, 'two products from a file');
select is((select barcode || ':' || stock from public.products where external_id = 'C1'), '01234567:5', 'the barcode and count are kept');
select throws_ok($$ select public.retailer_ingest_catalog((select id from public.stores where name = 'Open House Gifts'), '[{"external_id":"C9","name":"Free","price_cents":0}]') $$, '23514', null, 'one bad row');
select is((select count(*)::int from public.products where store_id = (select id from public.stores where name = 'Open House Gifts')), 2, 'and nothing extra is saved');
select is((public.retailer_ingest_barcodes((select id from public.stores where name = 'Open House Gifts'), '[{"barcode":"01234567","stock":1}]') ->> 'updated')::int, 1, 'a barcode scan updates the count');
select is((select stock from public.products where barcode = '01234567'), 1, 'to the number scanned');

-- Out of stock. Hold-time already took counted stock. An uncounted shortfall is confirmed only for what is left.
insert into public.shop_orders (id, user_id, client_request_id, zip, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at)
values ('d9400000-0000-4000-8000-000000000001', public.uid(1), 'e9400000-0000-4000-8000-000000000001', '92660', 3000, 599, 775, 233, 'placed', now());
insert into public.shop_order_stores (order_id, store_id, store_name) values ('d9400000-0000-4000-8000-000000000001', (select id from public.stores where name = 'Open House Gifts'), 'Open House Gifts');
insert into public.shop_order_items (id, order_id, store_id, product_id, name, price_cents, qty, counted)
values ('f9400000-0000-4000-8000-000000000001', 'd9400000-0000-4000-8000-000000000001', (select id from public.stores where name = 'Open House Gifts'), (select id from public.products where external_id = 'C1'), 'Lavender Candle', 2400, 3, false);
update public.products set stock = 1 where external_id = 'C1';
select is((public.retailer_oos_plan('d9400000-0000-4000-8000-000000000001', (select id from public.stores where name = 'Open House Gifts')) -> 'items' -> 0 ->> 'confirm')::int, 1, 'only the one left is confirmed');
select is(public.retailer_oos_apply('d9400000-0000-4000-8000-000000000001', (select id from public.stores where name = 'Open House Gifts')) ->> 'state', 'confirmed', 'and the store answer is written');
select is((select confirmed_qty from public.shop_order_items where id = 'f9400000-0000-4000-8000-000000000001'), 1, 'the shortfall is not charged');

-- Statements. Two ledger rows for this store, one sale and one refund.
insert into private.partner_ledger (partner_id, kind, amount_cents, commission_cents, order_id, source, earned_at, sold_at)
values
  ((select id from public.partners where name = 'Westcliff Gifts'), 'sale', 2000, 0, 'd9400000-0000-4000-8000-000000000001',
    'sale:d9400000-0000-4000-8000-000000000001:' || (select id from public.stores where name = 'Open House Gifts'),
    '2026-12-21 18:00-08', '2026-12-21 18:00-08'),
  ((select id from public.partners where name = 'Westcliff Gifts'), 'refund', -500, 0, 'd9400000-0000-4000-8000-000000000001',
    'refund:a9400000-0000-4000-8000-000000000099:' || (select id from public.stores where name = 'Open House Gifts'),
    '2026-12-22 10:00-08', '2026-12-21 18:00-08');
select is((public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'sales_cents')::int, 2000, 'same-day sales');
select is((public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'fee_cents')::int, 0, 'fees');
select is((public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'adjustment_cents')::int, -500, 'adjustments');
select is((public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'net_cents')::int, 1500, 'net');
select is(
  public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'digest',
  public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'digest',
  'the same period hashes the same way twice');
select is((public.retailer_close_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'version')::int, 1, 'closing writes version 1');
select is((public.retailer_close_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') ->> 'version')::int, 1, 'closing the same books again is the same statement');
select throws_ok($$ update private.retailer_statements set net_cents = 1 $$, '42501', null, 'a closed statement cannot be edited');
select throws_ok($$ delete from private.retailer_ops_events $$, '42501', null, 'or the audit log');

-- Who can read
select public.t_as(2);
set local role authenticated;
select lives_ok($$ select public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') $$, 'the store can read its statement');
select throws_ok($$ select * from private.retailer_statements $$, '42501', null, 'and not the table');
reset role;
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.retailer_statement((select id from public.stores where name = 'Open House Gifts'), '2026-12-21', '2026-12-21') $$, '42501', 'That isn''t your store', 'a shopper cannot');
reset role;

select * from finish();
rollback;
