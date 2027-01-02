-- B-210. A failed push never undoes the write that caused it, for a retail order and for a stop given to a driver. The laundry
-- trigger has the same check in 0012_pg_net_schema.sql. The pgTAP role can't rename net.http_post, so post_push_http is
-- reinstalled here with that one call pointed at a function that doesn't exist.
begin;
select plan(9);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous)
values ('00000000-0000-0000-0000-000000000000', 'c210c210-c210-4210-8210-210210210210', 'authenticated', 'authenticated', 'dispatch-coverage@rapidual.test', 'test-not-a-login', now(), '{"provider":"email","providers":["email"]}', '{"full_name":"Coverage"}', now(), now(), '', '', '', '', false, false);

insert into private.push_dispatch (id, function_url, secret) values (1, 'https://example.test/functions/v1/send-push', 'coverage-push-secret')
on conflict (id) do update set function_url = excluded.function_url, secret = excluded.secret;
delete from vault.secrets where name = 'push_dispatch_secret';
select vault.create_secret('coverage-push-secret', 'push_dispatch_secret', 'push dispatch');

select ok(position('net.http_post(' in pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure)) > 0, 'the installed post_push_http calls net.http_post');
do $$ begin execute replace(pg_get_functiondef('public.post_push_http(jsonb)'::regprocedure), 'net.http_post', 'net.http_post_missing'); end $$;
create temp table queued as select count(*) as n from net.http_request_queue;

-- ── A retail order ──
insert into public.retail_orders (id, user_id, status, subtotal_cents) values ('d210d210-d210-4210-8210-210210210210', 'c210c210-c210-4210-8210-210210210210', 'paid', 1200);
update public.retail_orders set status = 'out_for_delivery' where id = 'd210d210-d210-4210-8210-210210210210';
select is((select status from public.retail_orders where id = 'd210d210-d210-4210-8210-210210210210'), 'out_for_delivery', 'a retail order still moves on when its push fails');
select is((select string_agg(sqlstate, ' ') from private.http_dispatch_errors where source = 'enqueue_retail_status_push'), '42883', 'and the failure is written down once');

-- ── A stop given to a driver ──
insert into public.orders (id, user_id, stage, bag_count, estimated_bag_count, scheduled_for) values ('e210e210-e210-4210-8210-210210210210', 'c210c210-c210-4210-8210-210210210210', 'scheduled', 1, 1, now() + interval '1 day');
update public.stops set assigned_driver_id = 'c210c210-c210-4210-8210-210210210210', service_date = current_date + 1, seq = 1 where order_id = 'e210e210-e210-4210-8210-210210210210' and kind = 'laundry_pickup';
select is((select count(*)::int from public.stops where order_id = 'e210e210-e210-4210-8210-210210210210' and assigned_driver_id = 'c210c210-c210-4210-8210-210210210210'), 1, 'a driver still gets the stop when its push fails');
select is((select string_agg(sqlstate, ' ') from private.http_dispatch_errors where source = 'enqueue_stop_assignment_push'), '42883', 'and the failure is written down once');

select is((select count(*)::int from private.http_dispatch_errors where message like '%coverage-push-secret%'), 0, 'no failure holds the push secret');
select is((select count(*) from net.http_request_queue), (select n from queued), 'nothing was sent');

-- ── Who can read them ──
set local role authenticated;
select throws_ok($$ select count(*) from private.http_dispatch_errors $$, '42501', 'permission denied for schema private', 'a signed-in person can''t read the failures');
reset role;
set local role anon;
select throws_ok($$ select count(*) from private.http_dispatch_errors $$, '42501', 'permission denied for schema private', 'and nobody else can');
reset role;
select * from finish();
rollback;
