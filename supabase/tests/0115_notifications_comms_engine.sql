-- pgTAP for migration 0115. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

select is(public.comms_engine(), false, 'the comms engine starts off');
select is(public.comms_dispatch_tick(), 'off', 'the dispatch timer does nothing while the switch is off');
select is((select count(*)::int from public.claim_notification_outbox(5)), 0, 'nothing is claimed while the switch is off');

select public.t_server();
select public.enqueue_customer_milestone(public.t_user(1), 'b5500000-0000-4000-8000-000000000001', 'bags_picked_up', '{"bagCount":2}'::jsonb, now());
select is((select count(*)::int from public.notification_outbox where order_id = 'b5500000-0000-4000-8000-000000000001'), 3, 'one row is queued per channel');
select public.enqueue_customer_milestone(public.t_user(1), 'b5500000-0000-4000-8000-000000000001', 'bags_picked_up', '{"bagCount":2}'::jsonb, now());
select is((select count(*)::int from public.notification_outbox where order_id = 'b5500000-0000-4000-8000-000000000001'), 3, 'the same milestone is not queued twice');

update public.app_settings set value = '{"enabled": true}' where key = 'comms_engine';
select is(public.comms_engine(), true, 'the switch can be turned on');
select is((select count(*)::int from public.claim_notification_outbox(5)), 3, 'due rows are claimed once the switch is on');
select is((select count(*)::int from public.notification_outbox where status = 'sending'), 3, 'claimed rows are marked sending');

select public.t_as(1);
set local role authenticated;
select lives_ok($$ insert into public.notification_preferences (user_id, sms_enabled) values (public.t_user(1), true) $$, 'a customer can save their own preferences');
select throws_ok($$ insert into public.notification_preferences (user_id) values (public.t_user(2)) $$, '42501', null, 'a customer cannot save someone else''s preferences');
select throws_ok($$ select * from public.notification_outbox $$, '42501', null, 'a customer cannot read the outbox');
reset role;

select * from finish();
rollback;
