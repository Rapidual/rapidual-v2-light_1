-- pgTAP for migration 0070. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.st(p int) returns uuid language sql immutable as $$ select ('b7000000-0000-4000-8000-00000000000' || p)::uuid $$;
insert into public.partners (id, name, contact_name, phone, status) values (public.t_user(2), 'Test Partner', 'Tess', '9495550100', 'approved');
insert into public.partner_members (partner_id, user_id) values (public.t_user(2), public.t_user(2));
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values
  (public.st(1), public.t_user(2), 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live'),
  (public.st(2), public.t_user(2), 'Test Party', 'party', '2 Test Way', 'Newport Beach', '92660', 33.625, -117.905, 'live');
create function public.t_order(p int, p_user int, p_delivery text, p_ago interval) returns void language plpgsql as $$
declare v uuid := ('d700000' || p || '-0000-4000-8000-000000000001')::uuid;
begin
  insert into public.shop_orders (id, user_id, client_request_id, line1, city, zip, lat, lng, items_cents, delivery_cents, tax_bps, tax_cents, state, placed_at, closed_at, final_items_cents, final_tax_cents, delivery, delivered_at)
  values (v, public.t_user(p_user), gen_random_uuid(), '1 Demand St', 'Newport Beach', '92660', 33.62, -117.87, 3000, 599, 775, 233, 'confirmed', now() - p_ago, now() - p_ago, 3000, 233, p_delivery, case when p_delivery = 'delivered' then now() - p_ago end);
  insert into public.shop_order_stores (order_id, store_id, store_name, state) values (v, public.st(1), 'Test Gifts', 'confirmed'), (v, public.st(2), 'Test Party', 'declined');
end $$;
select public.t_order(1, 1, 'delivered', '1 day'), public.t_order(2, 1, 'on_the_way', '1 hour'), public.t_order(3, 1, 'delivered', '31 days'), public.t_order(4, 4, 'delivered', '1 day');
create function public.rate(p int, p_store int, p_stars int, p_note text) returns void language sql as $$ select public.rate_store(('d700000' || p || '-0000-4000-8000-000000000001')::uuid, public.st(p_store), p_stars, p_note) $$;

select public.t_as(1);
set local role authenticated;
select lives_ok($$ select public.rate(1, 1, 2, ' Slow ') $$, 'they rate a store that delivered');
select lives_ok($$ select public.rate(1, 1, 5, ' Lovely wrapping ') $$, 'and can change their mind');
select throws_ok($$ select public.rate(1, 1, 6, null) $$, '22023', null, 'five is the most');
select throws_ok($$ select public.rate(1, 2, 5, null) $$, 'P0001', null, 'not a store that had nothing');
select throws_ok($$ select public.rate(2, 1, 5, null) $$, 'P0001', null, 'not before it arrives');
select throws_ok($$ select public.rate(3, 1, 5, null) $$, 'P0001', null, 'not after a month');
select throws_ok($$ select public.rate(4, 1, 1, 'Not mine') $$, 'P0001', null, 'not someone else''s order');
select throws_ok($$ update public.shop_order_stores set rating = 1 $$, '42501', null, 'and only this way');
select throws_ok($$ select public.store_ratings(public.st(1)) $$, '42501', null, 'a shopper can''t read a store''s ratings');
reset role;
select public.t_as(4);
set local role authenticated;
select public.rate(4, 1, 4, '');
reset role;
select public.t_as(2);
set local role authenticated;
select is(public.store_ratings(public.st(1)) - 'notes'::text, '{"average": 4.5, "count": 2}', 'the store sees its average');
select is((public.store_ratings(public.st(1)) #> '{notes,0}') - 'at'::text, '{"stars": 5, "note": "Lovely wrapping"}', 'and the words, with nobody''s name');
select is(public.store_ratings(public.st(2)), '{"average": null, "count": 0, "notes": []}', 'or nothing yet');
reset role;
update public.shop_orders set user_id = null where id = 'd7000001-0000-4000-8000-000000000001';
select is((select rating || coalesce(rating_note, '-') from public.shop_order_stores where order_id = 'd7000001-0000-4000-8000-000000000001' and store_id = public.st(1)), '5-', 'a deleted account takes its words, not its stars');

\ir 0070_rollback_body.sqlinc
select hasnt_column('public', 'shop_order_stores', 'rating', 'rolls back');
\ir 0070_apply_body.sqlinc
select has_column('public', 'shop_order_stores', 'rating', 'and applies again');
select * from finish();
rollback;
