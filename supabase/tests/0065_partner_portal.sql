-- pgTAP for migration 0065. Local database only.

begin;
select no_plan();
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', ('a6500000-0000-4000-8000-00000000000' || n)::uuid, 'authenticated', 'authenticated', name || '-65@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values (1, 'owner'), (2, 'nosy'), (3, 'boss')) v(n, name);
create function public.uid(p int) returns uuid language sql immutable as $$ select ('a6500000-0000-4000-8000-00000000000' || p)::uuid $$;
update public.profiles set is_admin = true where id = public.uid(3);
create function public.t_as(p int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', public.uid(p)::text, true), set_config('request.jwt.claim.role', 'authenticated', true),
    set_config('request.jwt.claims', json_build_object('sub', public.uid(p), 'role', 'authenticated')::text, true);
end $$;
create temporary table ids (name text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.id(p text) returns uuid language sql as $$ select id from ids where name = p $$;
create function public.today() returns date language sql stable as $$ select (now() at time zone 'America/Los_Angeles')::date $$;

select public.t_as(1);
set local role authenticated;
select throws_ok($$ select public.apply_as_partner('Test Gifts', 'Tess Owner', '9495550100') $$, 'P0001', 'We aren''t taking new stores yet', 'closed until you open it');
reset role;
update public.app_settings set value = 'true' where key = 'partner_applications_open';
set local role authenticated;
insert into ids values ('partner', public.apply_as_partner('Test Gifts', 'Tess Owner', '9495550100'));
insert into ids values ('store', public.save_store(null, 'Test Gifts', 'gifts', '1 Test Way', 'Newport Beach', '92660', 33.62, -117.90, '[{"weekday":1,"opens":"10:00","closes":"18:00"}]'));
reset role;
select is((select count(*)::int from public.notifications where user_id = public.uid(3) and url = '/stores'), 1, 'the admin hears about it');
update public.app_settings set value = 'false' where key = 'partner_applications_open';
select is(public.apply_as_partner('Test Gifts', 'Tess Owner', '9495550100'), pg_temp.id('partner'), 'closing it again doesn''t lock out who already applied');

-- Days off
set local role authenticated;
select public.set_store_closed(pg_temp.id('store'), public.today(), true);
select lives_ok($$ select public.set_store_closed(pg_temp.id('store'), public.today(), true) $$, 'twice is fine');
select is((select count(*)::int from public.store_closed_days), 1, 'closed today');
select public.set_store_closed(pg_temp.id('store'), public.today(), false);
select is((select count(*)::int from public.store_closed_days), 0, 'and open again');
select throws_ok($$ select public.set_store_closed(pg_temp.id('store'), public.today() - 1, true) $$, '22023', null, 'not yesterday');
reset role;
select public.t_as(2);
set local role authenticated;
select throws_ok($$ select public.set_store_closed(pg_temp.id('store'), public.today(), true) $$, '42501', null, 'nobody closes someone else''s store');
select throws_ok($$ insert into public.store_closed_days values (pg_temp.id('store'), public.today()) $$, '42501', null, 'by any door');
reset role;

-- Hearing back
select public.t_as(3);
select public.review_partner(pg_temp.id('partner'), 'approved');
select public.review_partner(pg_temp.id('partner'), 'approved');
select is((select string_agg(title, ',') from public.notifications where user_id = public.uid(1)), 'You''re approved', 'told once');
update public.stores set status = 'submitted' where id = pg_temp.id('store');
select public.review_store(pg_temp.id('store'), 'returned', 'Add photos, please.');
select is((select title || ': ' || body from public.notifications where user_id = public.uid(1) and title like 'Test Gifts%'), 'Test Gifts needs a change: Add photos, please.', 'with the reason');
select public.review_store(pg_temp.id('store'), 'live');
select is((select body from public.notifications where user_id = public.uid(1) and title = 'Test Gifts is approved'), 'Shoppers can find it when the shop is open.', 'and never told it''s live while the shop is closed');

-- Everyone leaves
delete from auth.users where id = public.uid(1);
select is((select status from public.partners where id = pg_temp.id('partner')), 'paused', 'with nobody to answer, its stores come down');

\ir 0065_rollback_body.sqlinc
select hasnt_function('public', 'set_store_closed', 'rollback removes it');
select public.t_as(2);
select ok(public.apply_as_partner('Again', 'Nosy Parker', '9495550102') is not null, 'and applying works as it did');
\ir 0065_apply_body.sqlinc
select has_function('public', 'set_store_closed', 'and it applies again');
select * from finish();
rollback;
