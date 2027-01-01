-- pgTAP for migration 0047. Local database only.

begin;
select no_plan();
delete from public.app_settings where key = 'closed_dates';

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000', 'a4700000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
  'tags@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Tags"}',
  now(), now(), '', '', '', '', false, false
);
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a4700000-0000-4000-8000-0000000000aa', 'a4700000-0000-4000-8000-000000000001', 'Home', '1 Tag St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
update public.routes set service_day = 5 where id = 'oc-newport-coast';

create function public.test_book(p_id uuid, p_bags int) returns void language sql as $$
  insert into public.orders (id, user_id, address_id, route_id, stage, bag_count, scheduled_for)
  select p_id, 'a4700000-0000-4000-8000-000000000001', 'a4700000-0000-4000-8000-0000000000aa', 'oc-newport-coast', 'scheduled', p_bags,
    (d + time '10:00') at time zone 'America/Los_Angeles'
  from (select (now() at time zone 'America/Los_Angeles')::date + n as d from generate_series(1, 7) n) x where extract(dow from d) = 5
$$;

-- ── The bug: order ids that share their first 8 characters ──
select lives_ok($$ select public.test_book('abcd1234-0000-4000-8000-000000000001', 2) $$, 'an order books');
select lives_ok($$ select public.test_book('abcd1234-0000-4000-8000-000000000002', 3) $$, 'and one whose id starts the same way books too');
select is((select count(distinct tag_id)::int from public.bags where order_id::text like 'abcd1234%'), 5, 'five bags, five tags');
select matches(tag_id, '^RPL-[2-9A-HJKMNP-Z]{8}-B[0-9]+$', 'a tag has no 0, 1, I, L or O') from public.bags where order_id::text like 'abcd1234%';
select is((select count(distinct split_part(tag_id, '-', 2))::int from public.bags where order_id = 'abcd1234-0000-4000-8000-000000000002'),
  1, 'bags on one order share a code');
select is((select array_agg(split_part(tag_id, '-', 3) order by seq) from public.bags where order_id = 'abcd1234-0000-4000-8000-000000000002'),
  array['B1', 'B2', 'B3'], 'and are numbered');

-- ── A taken code is skipped ─────────────────────────────────
create temporary table draws (n int);
insert into draws values (0);
grant all on draws to public;
-- The generator returns the first order's code twice, then a free one.
create or replace function private.random_bag_code() returns text language plpgsql volatile as $$
declare v int;
begin
  update pg_temp.draws set n = n + 1 returning n into v;
  if v <= 2 then
    return (select code from private.bag_codes where order_id = 'abcd1234-0000-4000-8000-000000000001');
  end if;
  return 'FREECDE' || v::text;
end $$;
select lives_ok($$ select public.test_book('abcd1234-0000-4000-8000-000000000003', 1) $$, 'an order books when the first two codes are taken');
select is((select tag_id from public.bags where order_id = 'abcd1234-0000-4000-8000-000000000003'), 'RPL-FREECDE3-B1', 'with the first free one');
create or replace function private.random_bag_code() returns text language sql volatile as $$
  select code from private.bag_codes where order_id = 'abcd1234-0000-4000-8000-000000000001' $$;
select throws_ok($$ select public.test_book('abcd1234-0000-4000-8000-000000000004', 1) $$,
  'Could not make a bag tag for this order', 'it gives up rather than reuse one');

-- ── Bags added later, and tags people ask for ──────────────
\ir 0047_apply_body.sqlinc
select set_config('request.jwt.claim.sub', 'a4700000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claims', '{"sub":"a4700000-0000-4000-8000-000000000001","role":"authenticated"}', true);
set local role authenticated;
select is((select count(distinct split_part(tag_id, '-', 2))::int from public.ensure_bag_count('abcd1234-0000-4000-8000-000000000001', 4)),
  1, 'a bag added later gets the same code');
insert into public.bags (order_id, seq, tag_id) values ('abcd1234-0000-4000-8000-000000000001', 5, 'RPL-MINE0000-B1');
select is((select split_part(tag_id, '-', 3) from public.bags where order_id = 'abcd1234-0000-4000-8000-000000000001' and seq = 5), 'B5',
  'a customer cannot choose a tag');
select is((select count(*)::int from public.bags where tag_id = 'RPL-MINE0000-B1'), 0, 'the one they asked for does not exist');
select throws_ok($$ select public.bag_tag_id('abcd1234-0000-4000-8000-000000000001', 9) $$, '42501', null, 'nor draw codes');

-- ── A code is never given out twice, even after its order is gone ──
create temporary table gone as select split_part(tag_id, '-', 2) as code from public.bags where order_id = 'abcd1234-0000-4000-8000-000000000003';
delete from public.orders where id = 'abcd1234-0000-4000-8000-000000000003';
reset role;
select results_eq($$ select c.order_id from private.bag_codes c join gone using (code) $$, $$ values (null::uuid) $$,
  'a canceled order leaves its code reserved');
select is(has_table_privilege('authenticated', 'private.bag_codes', 'select'), false, 'the codes are not readable by the app');

select is((select count(distinct c)::int from (select private.random_bag_code() as c from generate_series(1, 5000)) x), 5000, '5,000 draws, no repeat');

-- ── Orders from before keep their tags ─────────────────────
\ir 0047_rollback_body.sqlinc
select public.test_book('beef5678-0000-4000-8000-000000000005', 2);
select is((select tag_id from public.bags where order_id = 'beef5678-0000-4000-8000-000000000005' and seq = 1), 'RPL-BEEF5678-B1', 'rollback brings the old tags back');
create temporary table before as select id, tag_id from public.bags;
\ir 0047_apply_body.sqlinc
select is((select count(*)::int from public.bags b join before using (id) where b.tag_id is distinct from before.tag_id), 0, 'applying it changes no tag');
select is((select array_agg(tag_id order by seq) from public.ensure_bag_count('beef5678-0000-4000-8000-000000000005', 3)),
  array['RPL-BEEF5678-B1', 'RPL-BEEF5678-B2', 'RPL-BEEF5678-B3'], 'and a bag added to an old order matches it');

select * from finish();
rollback;
