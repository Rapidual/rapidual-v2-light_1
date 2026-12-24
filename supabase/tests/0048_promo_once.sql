-- pgTAP for migration 0048. Local database only.

begin;
select no_plan();
delete from public.app_settings where key = 'closed_dates';

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated',
  name || '@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}',
  jsonb_build_object('full_name', name), now(), now(), '', '', '', '', false, false
from (values ('a4800000-0000-4000-8000-000000000001', 'promo-a'), ('a4800000-0000-4000-8000-000000000002', 'promo-b')) v(id, name);
insert into public.addresses (id, user_id, label, line1, city, state, zip, lat, lng) values
  ('a4800000-0000-4000-8000-0000000000aa', 'a4800000-0000-4000-8000-000000000001', 'Home', '1 Promo St', 'Newport Beach', 'CA', '92660', 33.62, -117.87),
  ('a4800000-0000-4000-8000-0000000000bb', 'a4800000-0000-4000-8000-000000000002', 'Home', '2 Promo St', 'Newport Beach', 'CA', '92660', 33.62, -117.87);
update public.routes set service_day = 5 where id = 'oc-newport-coast';

create function public.test_promo(p_n int, p_code text, p_user int default 1) returns void language sql as $$
  insert into public.orders (id, user_id, address_id, route_id, stage, bag_count, scheduled_for, promo_code)
  select ('a48' || lpad(p_n::text, 5, '0') || '-0000-4000-8000-000000000000')::uuid,
    ('a4800000-0000-4000-8000-00000000000' || p_user)::uuid,
    ('a4800000-0000-4000-8000-0000000000' || case p_user when 1 then 'aa' else 'bb' end)::uuid,
    'oc-newport-coast', 'scheduled', 1, (d + time '10:00') at time zone 'America/Los_Angeles', p_code
  from (select (now() at time zone 'America/Los_Angeles')::date + n as d from generate_series(1, 7) n) x where extract(dow from d) = 5
$$;
create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a4800000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a4800000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;

select public.test_as(1);
set local role authenticated;
select lives_ok($$ select public.test_promo(1, ' welcome15 ') $$, 'a first use books');
select is((select promo_code from public.orders where id::text like 'a4800001%'), 'WELCOME15', 'and is stored one way, so spelling can''t get around the rule');
select throws_ok($$ select public.test_promo(2, 'WELCOME15') $$, 'You already used that code.', 'a second use is refused');
select throws_ok($$ select public.test_promo(2, 'Welcome15 ') $$, 'You already used that code.', 'in any spelling');
select lives_ok($$ select public.test_promo(2, null) $$, 'the same pickup books without it');
select lives_ok($$ select public.test_promo(3, 'FREEDEL') $$, 'a different code still works');
select throws_ok($$ update public.orders set promo_code = 'WELCOME15' where id::text like 'a4800002%' $$,
  'You already used that code.', 'it can''t be added to an order afterward either');
select lives_ok($$ update public.orders set scheduled_for = scheduled_for where id::text like 'a4800001%' $$, 'the order that has it can still change');
select lives_ok($$ select public.test_promo(4, '') $$, 'an empty code is no code');
select lives_ok($$ select public.test_promo(5, ' ') $$, 'however many times');

-- Canceling a pickup gives the code back.
delete from public.orders where id::text like 'a4800001%';
select lives_ok($$ select public.test_promo(6, 'WELCOME15') $$, 'a canceled pickup gives its code back');

reset role;
select public.test_as(2);
set local role authenticated;
select lives_ok($$ select public.test_promo(7, 'WELCOME15', 2) $$, 'another customer has their own first use');

-- After the count, the price is set.
reset role;
select set_config('request.jwt.claim.role', '', true), set_config('request.jwt.claims', '', true);
update public.orders set counted_at = now() where id::text like 'a4800006%';
select public.test_as(1);
set local role authenticated;
update public.orders set promo_code = null where id::text like 'a4800006%';
select is((select promo_code from public.orders where id::text like 'a4800006%'), 'WELCOME15', 'a customer can''t change the code after the count');

-- The server is held to it as well.
reset role;
select set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claims', '{"role":"service_role"}', true);
select throws_ok($$ select public.test_promo(8, 'WELCOME15') $$, 'You already used that code.', 'no caller can book a second use');

\ir 0048_rollback_body.sqlinc
select lives_ok($$ select public.test_promo(9, 'WELCOME15') $$, 'rollback lifts the rule');
\ir 0048_apply_body.sqlinc
select is((select count(*)::int from public.orders where promo_code = 'WELCOME15' and user_id = 'a4800000-0000-4000-8000-000000000001'), 2,
  'applying it leaves orders that already repeat a code alone');
select throws_ok($$ select public.test_promo(10, 'WELCOME15') $$, 'You already used that code.', 'and holds from then on');

select * from finish();
rollback;
