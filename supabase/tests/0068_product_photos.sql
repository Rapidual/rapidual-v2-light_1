-- pgTAP for migration 0068. Local database only.

begin;
select no_plan();
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', ('a6800000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', name || '-68@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values (1, 'owner'), (2, 'other')) v(n, name);
create function public.uid(p int) returns uuid language sql immutable as $$ select ('a6800000-0000-4000-8000-00000000000' || p)::uuid $$;
create function public.t_as(p int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', public.uid(p)::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
    set_config('request.jwt.claims', json_build_object('sub', public.uid(p), 'role', 'authenticated')::text, true);
end $$;
insert into public.partners (id, name, contact_name, phone, status, approved_at) select public.uid(n), 'Test ' || n, 'Tess', '7145550100', 'approved', now() from generate_series(1, 2) n;
insert into public.partner_members (partner_id, user_id) select public.uid(n), public.uid(n) from generate_series(1, 2) n;
insert into public.stores (id, partner_id, name, category, line1, city, zip, lat, lng, status, phone)
select public.uid(n), public.uid(n), 'Test ' || n, 'gifts', '100 Test Street', 'Newport Beach', '92660', 33.62, -117.90, 'live', '7145550100' from generate_series(1, 2) n;
create function public.put(p_name text) returns void language sql as $$ insert into storage.objects (bucket_id, name) values ('product-photos', p_name) $$;
create function public.photo(p text) returns text language sql security definer as $$ select image_url from public.products where store_id = public.uid(1) and external_id = p $$;

select ok((select public from storage.buckets where id = 'product-photos'), 'shoppers can open a product photo');
select ok((select not public from storage.buckets where id = 'driver-documents') and (select not public from storage.buckets where id = 'custody-photos'), 'and nobody can open the private ones');

select public.t_as(1);
set local role authenticated;
select lives_ok(format('select public.put(%L)', public.uid(1) || '/b6800000-0000-4000-8000-000000000001.jpg'), 'a store adds a photo to its own folder');
select throws_ok(format('select public.put(%L)', public.uid(2) || '/b6800000-0000-4000-8000-000000000001.jpg'), '42501', null, 'not to another store''s');
select throws_ok(format('select public.put(%L)', public.uid(1) || '/menu.html'), '42501', null, 'photos only, by a name we made');
select throws_ok(format('select public.put(%L)', public.uid(1) || '/../b6800000-0000-4000-8000-000000000001.jpg'), '42501', null, 'and no way out of the folder');
select throws_ok($$ select public.put('b6800000-0000-4000-8000-000000000009.jpg') $$, '42501', null, 'nothing loose');
select is((select count(*)::int from storage.objects where bucket_id = 'product-photos'), 0, 'nobody can list them');

select lives_ok($$ select public.save_products(public.uid(1), 'csv', '[{"external_id":"a","name":"Candle","price_cents":1850,"image_url":"https://x.test/a.jpg"},{"external_id":"b","name":"Card","price_cents":500}]') $$, 'a file with one photo and one without');
select is(public.photo('a') || coalesce(public.photo('b'), '-'), 'https://x.test/a.jpg-', 'each is as the file says');
select public.save_products(public.uid(1), 'csv', '[{"external_id":"b","name":"Card","price_cents":500,"image_url":"https://x.test/mine.jpg"}]');
select public.save_products(public.uid(1), 'csv', '[{"external_id":"a","name":"Candle","price_cents":1900,"image_url":"https://x.test/new.jpg"},{"external_id":"b","name":"Card","price_cents":600}]');
select is(public.photo('b'), 'https://x.test/mine.jpg', 'a new file with no photo keeps the one the store added');
select is(public.photo('a'), 'https://x.test/new.jpg', 'and one with a photo changes it');
select public.save_products(public.uid(1), 'csv', '[{"external_id":"b","name":"Card","price_cents":600,"image_url":""}]');
select is(public.photo('b'), null, 'taking a photo off works');
select public.save_products(public.uid(1), 'manual', '[{"external_id":"m","name":"Mug","price_cents":600,"image_url":"https://x.test/m.jpg"}]');
select public.save_products(public.uid(1), 'manual', '[{"external_id":"m","name":"Mug","price_cents":600}]');
select is(public.photo('m'), null, 'one typed in is always just as it was saved');
reset role;
select ok(not has_function_privilege('anon', 'public.can_add_product_photo(text)', 'execute'), 'signed out, there is nothing to ask');

-- Rolling back and applying again leaves the photos alone.
\ir 0068_rollback_body.sqlinc
select is((select count(*)::int from storage.buckets where id = 'product-photos'), 1, 'a bucket with photos in it stays');
select hasnt_function('public', 'can_add_product_photo', 'the rest is gone');
\ir 0068_apply_body.sqlinc
select has_function('public', 'can_add_product_photo', array['text'], 'and comes back');

select * from finish();
rollback;
