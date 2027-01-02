-- pgTAP for migration 0149. Trash bags with a laundry scent in the name stay for sale. Local database only.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc

select is(private.laundry_care('Glad ForceFlex Tall Kitchen Trash Bags, Gain Original', '', 'Household'), false, 'fine: Glad ForceFlex Tall Kitchen Trash Bags, Gain Original');
select is(private.laundry_care('Gain Original', '', 'Laundry'), true, 'Gain Original detergent is still laundry care');
select is(private.laundry_care('Gain Flings', '76 ct', ''), true, 'and so are Gain Flings');
select is(private.laundry_care('Tide PODS Laundry Detergent Pacs, Spring Meadow', '81 ct', 'Laundry Care'), true, 'and Tide pods');

insert into public.chain_items (chain_id, sku, name, category, price_cents, product_url, image_path, status)
values ('walmart', 'TB1', 'Glad ForceFlex Tall Kitchen Trash Bags, Gain Original', 'Household', 1299, 'https://example.test/tb1', 'items/walmart/tb1.png', 'hidden');
\ir 0149_apply_body.sqlinc
select is((select status from public.chain_items where sku = 'TB1'), 'live', 'the hidden trash bags come back');
select lives_ok($$ update public.chain_items set status = 'live' where sku = 'TB1' $$, 'and they can stay on sale');

\ir 0149_rollback_body.sqlinc
select is(private.laundry_care('Glad ForceFlex Tall Kitchen Trash Bags, Gain Original', '', 'Household'), true, 'undo hides them by the old rule');
select is((select status from public.chain_items where sku = 'TB1'), 'hidden', 'and takes them off sale again');
\ir 0149_apply_body.sqlinc
select is(private.laundry_care('Glad ForceFlex Tall Kitchen Trash Bags, Gain Original', '', 'Household'), false, 'and applying it again lets them through');
select * from finish();
rollback;
