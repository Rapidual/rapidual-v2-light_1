-- pgTAP for migration 0044. Local database only. Every secret below is a fixture.

begin;
select no_plan();
delete from vault.secrets where name in ('report_email_url', 'report_email_secret');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token, is_sso_user, is_anonymous
)
select '00000000-0000-0000-0000-000000000000', id::uuid, 'authenticated', 'authenticated', mail, 'test-not-a-login', now(),
  '{"provider":"email","providers":["email"]}', json_build_object('full_name', name)::jsonb, now(), now(), '', '', '', '', false, false
from (values
  ('a4600000-0000-4000-8000-000000000001', 'casey@rapidual.test', 'Casey'),
  ('a4600000-0000-4000-8000-000000000002', 'olive@rapidual.test', 'Olive'),
  ('a4600000-0000-4000-8000-000000000003', 'ada@rapidual.test', 'Ada Admin')
) p(id, mail, name);
update public.profiles set is_admin = true where id = 'a4600000-0000-4000-8000-000000000003';
insert into public.orders (id, user_id, stage, bag_count, scheduled_for) values
  ('b4600001-0000-4000-8000-000000000001', 'a4600000-0000-4000-8000-000000000001', 'delivered', 2, '2026-06-01T18:00:00Z'),
  ('b4600002-0000-4000-8000-000000000002', 'a4600000-0000-4000-8000-000000000002', 'delivered', 1, '2026-06-01T18:00:00Z');
insert into public.retail_orders (id, user_id, status, subtotal_cents) values
  ('c4600000-0000-4000-8000-000000000001', 'a4600000-0000-4000-8000-000000000001', 'delivered', 1000);

create function pg_temp.as_user(p text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p, true), set_config('request.jwt.claim.role', case when p = '' then '' else 'authenticated' end, true),
    set_config('request.jwt.claims', case when p = '' then '' else json_build_object('sub', p, 'role', 'authenticated')::text end, true);
$$;

-- ── A customer sends a report ──────────────────────────────
select pg_temp.as_user('a4600000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok($$ insert into public.claims (order_id, user_id, issue, details, photo_path) values
  ('b4600001-0000-4000-8000-000000000001', auth.uid(), 'damage', '  Torn shirt  ', auth.uid() || '/b4600001-0000-4000-8000-000000000001/report-1.jpg') $$,
  'a customer reports their own order');
select lives_ok($$ insert into public.claims (order_id, user_id, issue, details, photo_path) values
  ('c4600000-0000-4000-8000-000000000001', auth.uid(), 'missing', null, 'file:///var/mobile/photo.jpg') $$,
  'and a store order, from the same screen, with build 14''s phone-only photo path');
select throws_ok($$ insert into public.claims (order_id, user_id, issue) values
  ('b4600002-0000-4000-8000-000000000002', auth.uid(), 'late') $$, '42501', null, 'but not another customer''s order');
select throws_ok($$ insert into public.claims (user_id, issue) values ('a4600000-0000-4000-8000-000000000002', 'late') $$, '42501', null, 'or in another customer''s name');
select throws_ok($$ insert into public.claims (user_id, issue) values (auth.uid(), 'anything') $$, '42501', null, 'or an issue the app doesn''t have');
select throws_ok($$ update public.claims set status = 'resolved' $$, '42501', null, 'a customer cannot close a report');
select throws_ok($$ delete from public.claims $$, '42501', null, 'or delete one');
select is((select count(*)::int from public.claims), 2, 'they see their own two');
select throws_ok($$ select * from public.problem_reports() $$, '42501', 'Only an admin can read reports', 'and not the admin list');
select throws_ok($$ select public.set_report_status((select id from public.claims limit 1), true) $$, '42501', 'Only an admin can close reports', 'or its button');
select throws_ok($$ select public.claim_report_email((select id from public.claims limit 1)) $$, '42501', null, 'or the email queue');
select throws_ok($$ select * from private.report_emails $$, '42501', null, 'which they cannot read');
reset role;

select results_eq(
  $$ select issue, order_id, retail_order_id, details, photo_path is not null, status from public.claims where user_id = 'a4600000-0000-4000-8000-000000000001' order by issue $$,
  $$ values ('damage', 'b4600001-0000-4000-8000-000000000001'::uuid, null::uuid, 'Torn shirt', true, 'open'),
            ('missing', null, 'c4600000-0000-4000-8000-000000000001'::uuid, null, false, 'open') $$,
  'both are saved, the store order in its own column, and the dead photo path dropped'
);
create temporary table r as select id, issue from public.claims where user_id = 'a4600000-0000-4000-8000-000000000001';

-- ── Email ──────────────────────────────────────────────────
select is((select count(*)::int from private.report_emails e join r on r.id = e.claim_id where e.sent_at is null), 2, 'both wait for an email while nothing is configured');
select is(public.retry_report_emails(), 0, 'and the retry job has nowhere to send them');
select vault.create_secret('http://127.0.0.1:9/email-problem-report', 'report_email_url');
select vault.create_secret('test-only-not-a-secret', 'report_email_secret');
update private.report_emails set queued_at = now() - interval '3 minutes';
delete from net.http_request_queue;
select is(public.retry_report_emails(), 2, 'once configured, the job sends what was waiting');
select is(
  (select count(*)::int from net.http_request_queue q
   where q.headers ->> 'x-report-signature' = encode(extensions.hmac(q.body, convert_to('test-only-not-a-secret', 'UTF8'), 'sha256'), 'hex')),
  2, 'each request is signed over the exact bytes'
);
select ok(
  (select bool_and(headers::text || convert_from(body, 'UTF8') !~ 'not-a-secret|Torn|casey') from net.http_request_queue),
  'and holds no secret, address, or customer text'
);
delete from net.http_request_queue;
insert into public.claims (user_id, issue) values ('a4600000-0000-4000-8000-000000000002', 'other');
select is((select count(*)::int from net.http_request_queue), 1, 'a new report asks for its email as it is saved');

select pg_temp.as_user('');
select set_config('request.jwt.claim.role', 'service_role', true);
select is(
  (select j ->> 'customer_email' || ' ' || (j ->> 'customer_name') || ' ' || (j ->> 'details') from public.claim_report_email((select id from r where issue = 'damage')) j),
  'casey@rapidual.test Casey Torn shirt', 'the sender gets the report and who to reply to'
);
select is(public.claim_report_email((select id from r where issue = 'damage')), null, 'a second sender gets nothing');
select lives_ok($$ select public.finish_report_email((select id from r where issue = 'damage'), 'email provider returned 500') $$, 'a failure is recorded');
select isnt(public.claim_report_email((select id from r where issue = 'damage')), null, 'and can be tried again');
select public.finish_report_email((select id from r where issue = 'damage'));
select is(public.claim_report_email((select id from r where issue = 'damage')), null, 'a sent report is never sent again');
update private.report_emails set attempts = 20, claimed_at = null where claim_id = (select id from r where issue = 'missing');
delete from net.http_request_queue;
select is(public.retry_report_emails(), 0, 'the job stops after twenty tries');

-- A broken email path never costs a customer their report.
alter table private.report_emails rename to report_emails_away;
select lives_ok($$ insert into public.claims (user_id, issue) values ('a4600000-0000-4000-8000-000000000002', 'late') $$, 'the report is saved even when the queue is broken');
alter table private.report_emails_away rename to report_emails;

-- ── The admin list ─────────────────────────────────────────
select pg_temp.as_user('a4600000-0000-4000-8000-000000000003');
set local role authenticated;
select results_eq(
  $$ select issue, customer_name, email_state from public.problem_reports() where customer_name = 'Casey' order by issue $$,
  $$ values ('damage', 'Casey', 'sent'), ('missing', 'Casey', 'failed') $$, 'an admin sees who reported what, and whether the email went'
);
select is((select count(*)::int from public.claims), 0, 'and only through the list');
select lives_ok($$ select public.set_report_status((select id from public.problem_reports() where issue = 'damage' and customer_name = 'Casey'), true) $$, 'an admin closes one');
select is((select count(*)::int from public.problem_reports() where issue = 'damage' and customer_name = 'Casey'), 0, 'it leaves the open list');
select ok((select resolved_at is not null from public.problem_reports(true) where customer_name = 'Casey'), 'and shows as resolved');
select lives_ok($$ select public.set_report_status((select id from public.problem_reports(true) where customer_name = 'Casey'), false) $$, 'and can be opened again');
select throws_ok($$ select public.set_report_status(gen_random_uuid(), true) $$, 'P0002', 'Report not found', 'a report that is gone says so');
reset role;
select is(has_function_privilege('anon', 'public.problem_reports(boolean, integer)', 'execute'), false, 'a signed-out visitor cannot call it');

-- ── Limits and deletion ────────────────────────────────────
select pg_temp.as_user('a4600000-0000-4000-8000-000000000001');
set local role authenticated;
select lives_ok($$ insert into public.claims (user_id, issue) select auth.uid(), 'other' from generate_series(1, 18) $$, 'twenty reports in a day are fine');
select throws_ok($$ insert into public.claims (user_id, issue) values (auth.uid(), 'other') $$, '54000', 'Too many reports today. Please call us.', 'the next is refused');
reset role;
select pg_temp.as_user('');
delete from auth.users where id = 'a4600000-0000-4000-8000-000000000001';
select is((select count(*)::int from private.report_emails e where e.claim_id in (select id from r)), 0, 'deleting the account removes its reports and their queue rows');

-- ── Rollback and apply again ───────────────────────────────
insert into public.retail_orders (id, user_id, status, subtotal_cents) values ('c4600000-0000-4000-8000-000000000002', 'a4600000-0000-4000-8000-000000000002', 'delivered', 1000);
insert into public.claims (order_id, user_id, issue) values ('c4600000-0000-4000-8000-000000000002', 'a4600000-0000-4000-8000-000000000002', 'late');
select set_config('rapidual.drop_report_links', 'yes', true);
\ir 0044_rollback_body.sqlinc
select ok(
  to_regclass('private.report_emails') is null and to_regprocedure('public.problem_reports(boolean, integer)') is null
  and not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'claims' and column_name in ('retail_order_id', 'resolved_at')),
  'the rollback removes what it added'
);
select ok((select count(*) from public.claims) > 0, 'and keeps the reports');
select is((select string_agg(polname, ',') from pg_policy where polrelid = 'public.claims'::regclass), 'own claims', 'with the 0003 policy back');
\ir 0044_apply_body.sqlinc
select ok(to_regclass('private.report_emails') is not null, 'and the migration applies again');

select * from finish();
rollback;
