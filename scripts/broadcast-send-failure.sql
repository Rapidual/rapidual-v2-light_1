-- Local database only. Run as supabase_admin, which owns realtime.send:
--   docker exec -i "$(docker ps -qf name=supabase_db_)" \
--     psql -U supabase_admin -d postgres -h 127.0.0.1 -v ON_ERROR_STOP=1 \
--     < scripts/broadcast-send-failure.sql
--
-- pgTAP runs as postgres and cannot replace realtime.send. This script makes
-- send raise, then checks that an order update and a bag insert still commit
-- and that no broadcast row is added. The transaction rolls back.

begin;

insert into public.routes (id, name, city, service_day) values
  ('qa-send-fail', 'QA Send', 'Santa Ana', 1);

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token,
  is_sso_user, is_anonymous
) values (
  '00000000-0000-0000-0000-000000000000',
  'f1111111-1111-4111-8111-111111111111',
  'authenticated', 'authenticated', 'qa-send-fail@rapidual.test', 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Send Fail"}', now(), now(),
  '', '', '', '', false, false
);

insert into public.orders (id, user_id, stage, bag_count, scheduled_for, route_id) values
  ('f2222222-2222-4222-8222-222222222222', 'f1111111-1111-4111-8111-111111111111', 'scheduled', 1, '2026-06-01T18:00:00Z', 'qa-send-fail');

create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void
language plpgsql
as $$
begin
  raise exception 'realtime send forced failure';
end;
$$;

create temp table qa_before as
select count(*)::int as n from realtime.messages;

set local client_min_messages to error;

update public.orders
  set updated_at = '2026-06-02T12:00:00Z'
  where id = 'f2222222-2222-4222-8222-222222222222';

do $$
begin
  if not exists (
    select 1 from public.orders
    where id = 'f2222222-2222-4222-8222-222222222222'
      and updated_at = timestamptz '2026-06-02 12:00:00+00'
  ) then
    raise exception 'order update rolled back when realtime.send raised';
  end if;
end $$;

insert into public.bags (order_id, tag_id, seq)
values ('f2222222-2222-4222-8222-222222222222', 'RPL-QA-SEND-FAIL', 8);

do $$
begin
  if (select count(*) from public.bags where tag_id = 'RPL-QA-SEND-FAIL') <> 1 then
    raise exception 'bag insert rolled back when realtime.send raised';
  end if;
  if (select count(*)::int from realtime.messages) <> (select n from qa_before) then
    raise exception 'realtime.send raised but a broadcast row was still inserted';
  end if;
end $$;

rollback;
