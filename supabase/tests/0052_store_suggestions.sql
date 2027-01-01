-- pgTAP for migration 0052. Local database only.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '-52@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values ('a5200000-0000-4000-8000-000000000001', 'one'), ('a5200000-0000-4000-8000-000000000002', 'two'), ('a5200000-0000-4000-8000-000000000003', 'boss')) v(id, name);
update public.profiles set is_admin = true where id = 'a5200000-0000-4000-8000-000000000003';
create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a5200000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a5200000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;

select is(private.store_key('  Joe’s   Café & Books, Inc. '), 'joes cafe and books inc', 'a store''s name reads one way');

select public.test_as(1);
set local role authenticated;
select lives_ok($$ select public.suggest_store('Test Books', 'Balboa Island', 'Kids'' books') $$, 'a customer suggests a store');
select lives_ok($$ select public.suggest_store('  TEST   books!') $$, 'and again');
select throws_ok($$ select public.suggest_store('?!') $$, 'Enter the store''s name', 'a name is needed');
select throws_ok($$ select public.suggest_store(repeat('a', 81)) $$, 'Enter the store''s name', 'a real one');
select throws_ok($$ select * from public.store_requests() $$, '42501', null, 'customers can''t read requests');
select throws_ok($$ select * from public.store_suggestions $$, '42501', null, 'not even their own rows');
select throws_ok($$ insert into public.store_leads (key, name) values ('x y', 'x y') $$, '42501', null, 'or write one directly');
select throws_ok($$ select public.set_store_request('test books', 'signed') $$, '42501', null, 'or sign a store up');
select public.suggest_store('Limit ' || n) from generate_series(1, 9) n;
select throws_ok($$ select public.suggest_store('One more') $$, 'That is plenty for today', 'ten new ones a day');
select lives_ok($$ select public.suggest_store('Test Books', null, 'and gifts') $$, 'though they can add to one they asked for');
reset role;

select public.test_as(2);
set local role authenticated;
select public.suggest_store('Test Books', 'Corona del Mar');
reset role;
select public.test_as(3);
set local role authenticated;
select results_eq($$ select name collate "default", people, areas::text collate "default", notes::text collate "default" from public.store_requests() limit 1 $$,
  $$ values ('Test Books', 2, '{"Balboa Island","Corona del Mar"}', '{"and gifts"}') $$, 'most wanted first, one vote each');
select throws_ok($$ select public.set_store_request('test books', 'maybe') $$, '23514', null, 'a status we know');
select throws_ok($$ select public.set_store_request('nobody', 'passed') $$, 'That store is gone', 'for a store that was asked for');
select public.set_store_request('test books', 'signed');
select is((select count(*)::int from public.store_requests() where key = 'test books'), 0, 'done ones leave the list');
select is((select status from public.store_requests(true) where key = 'test books'), 'signed', 'and are kept');
reset role;
delete from auth.users where id = 'a5200000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.store_suggestions where key = 'test books'), 1, 'deleting an account takes its words with it');

\ir 0052_rollback_body.sqlinc
select hasnt_table('public', 'store_leads', 'rollback removes it');
\ir 0052_apply_body.sqlinc
select has_table('public', 'store_leads', 'and it applies again');
select * from finish();
rollback;
