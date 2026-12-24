-- pgTAP for migration 0069. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.st(p int) returns uuid language sql immutable as $$ select ('b6900000-0000-4000-8000-00000000000' || p)::uuid $$;
insert into public.partners (id, name, contact_name, phone, status) values (public.t_user(2), 'Test Partner', 'Tess', '9495550100', 'approved');
insert into public.partner_members (partner_id, user_id) values (public.t_user(2), public.t_user(2));
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values (public.st(1), public.t_user(2), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live');
insert into public.products (id, store_id, external_id, name, price_cents, status) values (public.st(5), public.st(1), 'mug', 'Big mug', 2000, 'live');
create function public.t_sale(p int, p_ago interval, p_paid boolean, p_items jsonb) returns void language plpgsql as $$
declare v uuid := ('d690000' || p || '-0000-4000-8000-000000000001')::uuid;
begin
  insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, closed_at, final_items_cents, final_tax_cents)
  values (v, public.t_user(1), gen_random_uuid(), '1 Demand St', 'Newport Beach', '92660', 33.62, -117.87, 3000, 599, 775, 233, 'confirmed', now() - p_ago, now() - p_ago, 3000, 233);
  insert into public.shop_order_stores (order_id, store_id, store_name, state) values (v, public.st(1), 'Test Gifts', 'confirmed');
  insert into public.shop_order_items (order_id, store_id, product_id, name, price_cents, qty, confirmed_qty, refunded_qty)
  select v, public.st(1), r.product_id, r.name, r.cents, r.qty, r.qty, r.back from jsonb_to_recordset(p_items) as r(product_id uuid, name text, cents int, qty int, back int);
  insert into private.shop_payments (order_id, status, held_cents, captured_cents, stripe_payment_intent_id) values (v, case when p_paid then 'captured' else 'held' end, 3832, case when p_paid then 3832 else 0 end, 'pi_69_' || p);
end $$;
select public.t_sale(1, '2 days', true, jsonb_build_array(jsonb_build_object('product_id', public.st(5), 'name', 'Mug', 'cents', 1800, 'qty', 2, 'back', 1), '{"name":"Card","cents":500,"qty":1,"back":1}'::jsonb, '{"name":"Bow","cents":300,"qty":2,"back":0}'::jsonb));
select public.t_sale(2, '1 day', true, jsonb_build_array(jsonb_build_object('product_id', public.st(5), 'name', 'Big mug', 'cents', 2000, 'qty', 3, 'back', 0)));
select public.t_sale(3, '1 day', false, '[{"name":"Bow","cents":300,"qty":9,"back":0}]');
select public.t_sale(4, '40 days', true, '[{"name":"Bow","cents":300,"qty":9,"back":0}]');

select public.t_as(2);
set local role authenticated;
select results_eq($$ select * from public.store_best_sellers(public.st(1)) $$, $$ values ('Big mug', 4, 7800), ('Bow', 2, 600) $$, 'paid for in the last 30 days, less refunds, under the newest name');
select is((select sold from public.store_best_sellers(public.st(1), 60) where name = 'Bow'), 11, 'or further back');
reset role;
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select * from public.store_best_sellers(public.st(1)) $$, '42501', null, 'nobody else''s business');
reset role;
select ok(not has_function_privilege('anon', 'public.store_best_sellers(uuid, integer)', 'execute'), 'and not signed out');

\ir 0069_rollback_body.sqlinc
select hasnt_function('public', 'store_best_sellers', 'rolls back');
\ir 0069_apply_body.sqlinc
select has_function('public', 'store_best_sellers', array['uuid', 'integer'], 'and applies again');
select * from finish();
rollback;
