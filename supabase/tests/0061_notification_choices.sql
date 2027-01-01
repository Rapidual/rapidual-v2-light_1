-- pgTAP for migration 0061. Local database only.

begin;
select no_plan();

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', name || '-61@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '', false, false
from (values ('a6100000-0000-4000-8000-000000000001', 'one'), ('a6100000-0000-4000-8000-000000000002', 'two')) v(id, name);
create function public.test_as(p_user int) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', 'a6100000-0000-4000-8000-00000000000' || p_user, true);
  perform set_config('request.jwt.claims', json_build_object('sub', 'a6100000-0000-4000-8000-00000000000' || p_user, 'role', 'authenticated')::text, true);
end $$;

select public.test_as(1);
set local role authenticated;
select lives_ok($$ insert into public.notification_choices (user_id, muted) values (auth.uid(), array['laundry.at_washhq'])
  on conflict (user_id) do update set muted = excluded.muted, user_id = excluded.user_id $$, 'a person mutes one update, the way the app saves it');
select lives_ok($$ insert into public.notification_choices (user_id, muted) values (auth.uid(), '{}')
  on conflict (user_id) do update set muted = excluded.muted, user_id = excluded.user_id $$, 'and turns it back on');
select throws_ok($$ update public.notification_choices set muted = array['charge.failed'] $$, '23514', null, 'a charge can''t be muted');
select throws_ok($$ update public.notification_choices set muted = array['driver.offer'] $$, '23514', null, 'or a driver''s offer');
select throws_ok($$ update public.notification_choices set muted = array['laundry.delivered', null] $$, '23514', null, 'or nothing at all');
select throws_ok($$ insert into public.notification_choices (user_id) values ('a6100000-0000-4000-8000-000000000002') $$, '42501', null, 'nobody chooses for someone else');
select throws_ok($$ update public.notification_choices set user_id = 'a6100000-0000-4000-8000-000000000002' $$, '42501', null, 'or hands theirs over');
reset role;

select public.test_as(2);
set local role authenticated;
select is_empty($$ select * from public.notification_choices $$, 'nobody sees another person''s choices');
update public.notification_choices set muted = array['laundry.delivered'];
reset role;
select is((select muted from public.notification_choices), '{}'::text[], 'or changes them');
set local role anon;
select throws_ok($$ select * from public.notification_choices $$, '42501', null, 'signed out, there is nothing to read');
reset role;

delete from auth.users where id = 'a6100000-0000-4000-8000-000000000001';
select is_empty($$ select * from public.notification_choices $$, 'they go with the account');

select * from finish();
rollback;
