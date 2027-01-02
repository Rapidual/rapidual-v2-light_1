-- pgTAP for migration 0142: the Shop never sells laundry care. Local database only. The same list is in packages/shared/src/laundryCare.test.ts.
begin;
select no_plan();
\ir on_demand_fixture.sqlinc

select is(private.laundry_care(n, d, c), true, 'refused: ' || n) from (values
  ('Tide PODS Laundry Detergent Pacs, Spring Meadow', '81 ct', 'Laundry Care'),
  ('Tide Original Liquid Laundry Detergent', '', 'Household'),
  ('Tide Free & Gentle', '84 oz', 'Popular'),
  ('Gain Flings', '76 ct', ''),
  ('Gain Dryer Sheets, Original', '240 ct', 'Dryer Sheets'),
  ('Bounce Outdoor Fresh', '160 ct', 'Dryer Sheets'),
  ('Downy Ultra Fabric Softener', '', 'Household'),
  ('Downy Unstopables', 'Fresh', 'Popular'),
  ('Lenor Scent Booster Beads', '', 'Popular'),
  ('OxiClean Versatile', '3 lb', 'Cleaning'),
  ('Shout Triple-Acting Stain Remover', '22 oz', 'Cleaning'),
  ('Tide To Go Pen', '', 'Travel'),
  ('Arm & Hammer Clean Burst Detergent', '', 'Household > Laundry & Dish'),
  ('Borax', '65 oz', 'Household > Laundry Care'),
  ('Free & Clear Detergent Sheets', '', 'Popular'),
  ('Wool dryer balls', '6 ct', 'Home'),
  ('Clorox Laundry Sanitizer', '', 'Cleaning'),
  ('Affresh Washing Machine Cleaner', '', 'Laundry')) t(n, d, c);
select is(private.laundry_care(n, d, c), false, 'fine: ' || n) from (values
  ('Dawn Ultra Dish Soap', '', 'Cleaning'),
  ('Cascade Platinum Dishwasher Pacs', '', 'Dishwasher Detergent'),
  ('Finish Quantum', '', 'Dishwasher Detergent'),
  ('Gain Ultra Original Scent Dishwashing Liquid', '', 'Kitchen'),
  ('Dishwasher detergent pods', '', 'Kitchen'),
  ('Dove Body Wash', '', 'Beauty'),
  ('Listerine Mouthwash', '', 'Personal Care'),
  ('Band-Aid Flexible Fabric', '100 ct', 'First Aid'),
  ('Crest 3D White Stain Eraser', '', 'Oral Care'),
  ('Clorox Disinfecting Wipes, bleach free', '75 ct', 'Cleaning'),
  ('Mrs. Meyer''s Lavender Cleaner', '', 'Cleaning'),
  ('Washcloths', '6 pack', 'Bath'),
  ('Collapsible laundry basket', '', 'Household > Laundry Care'),
  ('Mesh laundry bag', '', 'Laundry'),
  ('Ironing board', '', 'Laundry'),
  ('Carpet stain remover', '', 'Cleaning'),
  ('Snuggle blanket', '', 'Bedding'),
  ('Downy soft pillow', '', 'Bedding'),
  ('Weight gain powder', '', 'Nutrition'),
  ('Tide chart wall clock', '', 'Decor'),
  ('Kitchen sponges', '6 ct', 'Cleaning'),
  ('Hand soap', '', 'Bath'),
  ('Bissell Little Green', '', 'Floor Care')) t(n, d, c);
select is(private.blocked_item('Mug', null, null, null), null, 'nothing else about the rule changed');
select is(private.blocked_item('Cascade Platinum Dishwasher Pods, 26 ct', null, 'Dishwasher Detergent', null), null, 'dishwasher pods fit in a car');
select matches(private.blocked_item('Bosch 24 in. Dishwasher', null, null, null), 'too big', 'and a dishwasher doesn''t');
select matches(private.blocked_item('Zyn pouches', null, null, null), 'nicotine', 'what was refused still is');

-- ── The importer ──
select public.t_as(3);
set local role authenticated;
select results_eq($$ select * from public.review_chain_items('target', '[{"name":"Dawn Ultra Dish Soap"},{"name":"Tide PODS"},{"name":"Borax","path":"Household > Laundry Care"}]') $$,
  $$ values (1, 'We do the laundry, so the Shop doesn''t sell laundry care.'), (2, 'We do the laundry, so the Shop doesn''t sell laundry care.') $$, 'a file is checked line by line');
select throws_like($$ select public.save_chain_items('target', '[{"sku":"1","name":"Tide PODS","price_cents":1900,"product_url":"https://example.test/1"}]') $$, 'Tide PODS: We do the laundry%', 'and not saved');
reset role;

-- ── Every other way in ──
insert into public.chain_items (chain_id, sku, name, category, price_cents, product_url, image_path) values
  ('target', 'L1', 'Downy Ultra Fabric Softener', 'Popular', 900, 'https://example.test/l1', 'items/target/l1.png'),
  ('target', 'D1', 'Dawn Ultra Dish Soap', 'Popular', 500, 'https://example.test/d1', 'items/target/d1.png');
select throws_like($$ update public.chain_items set status = 'live' where sku = 'L1' $$, 'Downy Ultra Fabric Softener: We do the laundry%', 'a draft can''t go on sale');
select lives_ok($$ update public.chain_items set status = 'live' where sku = 'D1' $$, 'dish soap can');
select throws_like($$ update public.chain_items set name = 'Woolite' where sku = 'D1' $$, 'Woolite: We do the laundry%', 'or turn into laundry care later');
insert into public.partners (id, name, contact_name, phone, status) values (public.t_user(2), 'Test Gifts', 'Tess', '9495550100', 'approved');
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status) values ('0e142000-0000-4000-8000-000000000001', public.t_user(2), 'Test Gifts', 'gifts', '1 Test St', 'Irvine', '92614', 33.68, -117.83, 'live');
insert into public.products (store_id, source, external_id, name, price_cents) values ('0e142000-0000-4000-8000-000000000001', 'csv', 'LC-1', 'Lavender laundry soap', 1800);
select throws_like($$ update public.products set status = 'live' where external_id = 'LC-1' $$, 'Lavender laundry soap: We do the laundry%', 'a partner store''s can''t either');

-- ── What's on sale already ──
alter table public.chain_items disable trigger chain_items_no_laundry_care;
alter table public.products disable trigger products_no_laundry_care;
update public.chain_items set status = 'live' where sku = 'L1';
update public.products set status = 'live' where external_id = 'LC-1';
\ir 0142_apply_body.sqlinc
select is((select string_agg(sku || ' ' || status, ', ' order by sku) from public.chain_items where sku in ('L1', 'D1')), 'D1 live, L1 hidden', 'comes off sale, and dish soap stays');
select is((select status from public.products where external_id = 'LC-1'), 'hidden', 'in a partner''s store too');

-- ── Undo and redo ──
\ir 0142_rollback_body.sqlinc
select is(private.blocked_item('Tide PODS', null, null, null), null, 'the rollback puts the old rule back');
select is(to_regprocedure('private.laundry_care(text, text, text)'), null, 'and leaves nothing behind');
\ir 0142_apply_body.sqlinc
\ir 0142_apply_body.sqlinc
select matches(private.blocked_item('Tide PODS', null, null, null), 'We do the laundry', 'and it goes on again, twice');
select * from finish();
rollback;
