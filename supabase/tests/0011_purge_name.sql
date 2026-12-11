-- B-169. Purging "Sam" must not rewrite another member's "Samantha".
-- Local database only (`supabase test db --local`).

begin;
select plan(4);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values
  ('00000000-0000-0000-0000-000000000000', 'd6111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'sam@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Sam"}', now(), now(), '', '', '', '', false, false),
  ('00000000-0000-0000-0000-000000000000', 'd6222222-2222-4222-8222-222222222222', 'authenticated', 'authenticated', 'samantha@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Samantha"}', now(), now(), '', '', '', '', false, false);

update public.profiles set full_name = 'Sam' where id = 'd6111111-1111-4111-8111-111111111111';
update public.profiles set full_name = 'Samantha' where id = 'd6222222-2222-4222-8222-222222222222';

insert into public.notifications (user_id, title, body) values
  ('d6111111-1111-4111-8111-111111111111', 'Sam', 'Hello Sam today'),
  ('d6222222-2222-4222-8222-222222222222', 'Samantha', 'See Samantha');

select public.purge_customer_name('d6111111-1111-4111-8111-111111111111');

select is(
  (select title from public.notifications where user_id = 'd6111111-1111-4111-8111-111111111111'),
  'Customer',
  'the member name is replaced'
);
select is(
  (select body from public.notifications where user_id = 'd6111111-1111-4111-8111-111111111111'),
  'Hello Customer today',
  'the member name is replaced on a word boundary'
);
select is(
  (select title from public.notifications where user_id = 'd6222222-2222-4222-8222-222222222222'),
  'Samantha',
  'another member named Samantha is unchanged'
);
select is(
  (select body from public.notifications where user_id = 'd6222222-2222-4222-8222-222222222222'),
  'See Samantha',
  'Samantha is not a substring match for Sam'
);

select * from finish();
rollback;
