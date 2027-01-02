-- pgTAP for migration 0121. Local database only. The retailers are real by name. The branch, items, and photos are made up here.

begin;
select no_plan();
\ir 0148_rollback_body.sqlinc
\ir 0146_rollback_body.sqlinc
\ir on_demand_fixture.sqlinc
create function public.hrs(p text, q text) returns jsonb language sql immutable as $$ select jsonb_agg(jsonb_build_object('weekday', d, 'opens', p, 'closes', q)) from generate_series(0, 6) d $$;

-- ── The chains ──
select is((select count(*)::int from public.chains where launch), 6, 'six chains are in the launch');
select is((select count(*)::int from public.chains where not launch and status = 'draft'), 14, 'and the rest are here, off');

-- ── What we won't sell ──
select is(private.blocked_item(n, null, c, w), null, 'fine: ' || n) from (values
  ('Tylenol Extra Strength, 100 caplets', 'Medicine', null::numeric), ('Sudafed PE Head Congestion', 'Medicine', null), ('Claritin 24 hour, 30 tablets', 'Medicine', null), ('Wine glasses, set of 4', 'Home > Kitchen > Glassware', null),
  ('Beer mug', 'Home > Barware', null), ('Root beer scented candle', 'Home', null), ('Rubbing alcohol, 16 oz', 'Health', null), ('Alcohol-free toner', 'Beauty > Skin care', null), ('Glass food storage set', 'Home > Food Storage', null),
  ('Dog food bowl', 'Pet Food & Supplies', null), ('Sofa cover, gray', 'Home', null), ('24-inch monitor', 'Tech > Monitors', 9), ('43 in. bath towel', 'Home', null), ('Cordless drill', 'Tools', 6), ('Red wine color lipstick', 'Beauty', null), ('Mattress protector, queen', 'Home', null),
  ('Vaporizer refills with eucalyptus', 'Health', null), ('Gun metal picture frame', 'Home > Frames', null), ('Trampoline toy for cats', 'Pet', null)) t(n, c, w);
select matches(private.blocked_item(n, null, c, w), r, 'refused: ' || n) from (values
  ('Sudafed 12 Hour', 'Medicine', null::numeric, 'ID check'), ('Claritin-D 24 Hour', 'Medicine', null, 'ID check'), ('Pseudoephedrine HCl 30 mg', 'Medicine', null, 'ID check'), ('Mucinex DM, 20 tablets', 'Medicine', null, 'under 18'), ('Vicks NyQuil Cold & Flu', 'Medicine', null, 'under 18'),
  ('Nicorette gum', 'Health', null, 'nicotine'), ('Disposable vape', 'Other', null, 'nicotine'), ('CBD gummies', 'Health', null, 'cannabis'), ('Tito''s Vodka 750 ml', 'Other', null, 'alcohol'), ('Josh Cabernet Sauvignon', 'Other', null, 'alcohol'), ('Modelo Especial, 12 pack', 'Beer, Wine & Spirits', null, 'alcohol'),
  ('9 mm ammunition, 50 rounds', 'Sports', null, 'weapon'), ('Crosman BB gun', 'Sports', null, 'weapon'), ('Gloss black spray paint', 'Paint', null, 'age-checked'), ('Propane cylinder', 'Camping', null, 'age-checked'), ('Organic bananas', 'Grocery > Produce', null, 'grocery'),
  ('Adjustable dumbbell', 'Sports', 52.5, '40 pounds'), ('Sleeper sofa', 'Furniture', null, 'too big'), ('65" Class 4K TV', 'Tech', null, 'too big'), ('Amoxicillin 500 mg, Rx only', 'Medicine', null, 'prescription'), ('Eye drops', 'Prescriptions', null, 'prescription')) t(n, c, w, r);

-- ── Loading a file ──
select public.t_as(1);
set local role authenticated;
select throws_ok($$ select * from public.review_chain_items('target', '[]') $$, '42501', null, 'only an admin checks a file');
select throws_ok($$ select public.publish_chain_items('target', '{}') $$, '42501', null, 'or puts items up');
select throws_ok($$ select public.set_item_image(gen_random_uuid(), null, 'x') $$, '42501', null, 'or a photo');
select throws_ok($$ select public.check_branch(gen_random_uuid(), 'place', true) $$, '42501', null, 'or ticks a branch');
select throws_ok($$ select public.edit_branch(gen_random_uuid()) $$, '42501', null, 'or changes one');
select throws_ok($$ select public.set_chain_launch('rei', true) $$, '42501', null, 'or opens a chain');
reset role;
select public.t_as(3);
set local role authenticated;
select results_eq($$ select * from public.review_chain_items('target', '[{"name":"Mug"},{"name":"Zyn pouches"},{"name":"Milk","category":"Dairy","path":"Grocery > Dairy"},{"name":"Bench","weight_lb":"61"}]') $$,
  $$ values (1, 'It''s tobacco or nicotine.'), (2, 'It''s grocery, and we don''t carry that yet.'), (3, 'It''s over 40 pounds.') $$, 'a file is checked line by line, and nothing is saved');
select is((select count(*)::int from public.chain_items), 0, 'nothing');
select throws_like($$ select public.save_chain_items('target', '[{"sku":"1","name":"Mug","price_cents":900,"product_url":"https://example.test/1"},{"sku":"2","name":"Zyn pouches","price_cents":900,"product_url":"https://example.test/2"}]') $$, 'Zyn pouches: It''s tobacco%', 'and saving one of those is refused, by name, whatever the app did');
select is(public.save_chain_items('target', '[{"sku":"1","name":"Mug","price_cents":900,"product_url":"https://example.test/1","image_url":"https://img.example.test/1.jpg"},{"sku":"2","name":"Towel","price_cents":1900,"product_url":"https://example.test/2","image_url":"https://img.example.test/2.jpg"}]'), 2, 'the good ones are saved');
select public.set_item_image(id, 'items/target/mug.png', null) from public.chain_items where sku = '1';
select public.set_item_image(id, null, 'The link is broken.') from public.chain_items where sku = '2';
select throws_ok($$ select public.set_item_image((select id from public.chain_items where sku = '1'), null, null) $$, '22023', null, 'a photo, or what was wrong with it');
select is(public.publish_chain_items('target', (select array_agg(id) from public.chain_items)), 1, 'only the one with a photo goes up');
select is((select string_agg(sku || status || coalesce(image_problem, ''), ' ' order by sku) from public.chain_items), '1live 2draftThe link is broken.', 'and the other says why it didn''t');
select public.save_chain_items('target', '[{"sku":"1","name":"Mug","price_cents":950,"product_url":"https://example.test/1"},{"sku":"2","name":"Towel","price_cents":1900,"product_url":"https://example.test/2","image_url":"https://img.example.test/2b.jpg"}]');
select is((select string_agg(sku || price_cents || status || coalesce(image_problem, '-') || coalesce(image_path, '-'), ' ' order by sku) from public.chain_items), '1950live-items/target/mug.png 21900draft--', 'loading it again changes the price, keeps the photo, and tries a new link');
select is((select string_agg(sku, ' ' order by sku) from public.chain_items where image_waiting), '2', 'only the new link is waiting to be copied');
select public.save_chain_items('target', '[{"sku":"1","name":"Mug","price_cents":950,"product_url":"https://example.test/1","image_url":"https://img.example.test/1b.jpg"}]');
select is((select image_waiting::text || ' ' || image_path from public.chain_items where sku = '1'), 'true items/target/mug.png', 'a changed link is copied again, and the old photo stays up until it is');
select public.set_chain_item(id, 'live', 'items/target/ours.png', 'Our own photo') from public.chain_items where sku = '1';
select is((select image_waiting from public.chain_items where sku = '1'), false, 'a photo we took isn''t replaced by that link');

-- ── A branch, checked line by line ──
create temporary table b as select public.save_branch('target', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, '[]', '9495550100', 'https://example.test/store') as id;
select throws_like($$ select public.check_branch((select id from b), 'hours', true) $$, 'Add its hours%', 'no hours to check yet');
select throws_like($$ select public.check_branch((select id from b), 'pickup', true) $$, 'Say where%', 'and nowhere to pick up');
select public.check_branch((select id from b), 'place', true);
select public.edit_branch((select id from b), public.hrs('08:00', '22:00'), 'Order Pickup, by the front door');
select is((select string_agg(k, ' ' order by k) from public.stores s, jsonb_object_keys(s.checked) k where s.id = (select id from b)), 'hours pickup place', 'typing them in counts as checking them');
select is((select status from public.stores where id = (select id from b)), 'draft', 'and it still takes a person to say use it');
select public.confirm_branch((select id from b), true);
select is((select status from public.stores where id = (select id from b)), 'live', 'then drivers can be sent there');
select public.save_branch('target', '1 test way', 'Newport Beach', '92660', 33.6251, -117.905, public.hrs('08:00', '22:00'), null, null, 'Order Pickup, by the front door');
select is((select status || (confirmed_at is not null) || phone from public.stores where id = (select id from b)), 'livetrue9495550100', 'the same file again changes nothing');
select public.save_branch('target', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, '[]');
select is((select count(*)::int from public.store_hours where store_id = (select id from b)), 7, 'and one with no hours doesn''t wipe them');
select public.save_branch('target', '1 Test Way', 'Newport Beach', '92660', 33.625, -117.905, public.hrs('09:00', '21:00'));
select is((select status || coalesce(confirmed_at::text, ' unconfirmed') || (select string_agg(k, ' ' order by k) from jsonb_object_keys(checked) k) from public.stores where id = (select id from b)), 'draft unconfirmedpickup place', 'new hours take it away until they''re checked, and only they need it');
select throws_like($$ select public.confirm_branch((select id from b), true) $$, 'Check its address%', 'so it can''t go back yet');
select public.check_branch((select id from b), 'hours', true); select public.confirm_branch((select id from b), true);

-- ── The launch ──
select lives_ok($$ select public.set_chain('target', 'live') $$, 'a launch chain goes on sale');
select throws_like($$ select public.set_chain('rei', 'live') $$, '%part of the launch%', 'one that isn''t can''t');
select public.set_chain_launch('target', false);
select is((select status from public.chains where id = 'target'), 'paused', 'taking one out of the launch takes it down');
select public.set_chain_launch('target', true); select public.set_chain('target', 'live');
select public.check_branch((select id from b), 'pickup', false);
select is((select status from public.stores where id = (select id from b)), 'paused', 'unticking a line takes the branch away from drivers');
reset role;
select matches(pg_get_functiondef('private.make_same_day_stops(uuid)'::regprocedure), 'coalesce\(s.pickup_notes, c.pickup_help\)', 'the driver reads the branch''s own note');

-- ── Back and forth ──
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
select hasnt_column('public', 'stores', 'checked', 'rolled back');
select is((select count(*)::int from public.chains), 6, 'to the six');
\ir 0121_apply_body.sqlinc
select has_column('public', 'stores', 'checked', 'and it applies again');
select * from finish();
rollback;
