-- pgTAP for migration 0092. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc
create function public.f(n int) returns uuid language sql immutable as $$ select ('d920000' || n || '-0000-4000-8000-000000000001')::uuid $$;
create function public.said(n int, p_message text default 'The map is blank', p_photo text default null, p_install text default 'phone-1') returns uuid language sql as $$
  select public.send_feedback(public.f(n), p_install, 'problem', p_message, '/track', p_photo, '{"version": "1.2.0", "errors": ["TypeError: x"]}') $$;
create function public.nobody() returns void language plpgsql as $$ begin
  perform set_config('request.jwt.claim.sub', '', true), set_config('request.jwt.claim.role', 'anon', true), set_config('request.jwt.claims', '{"role":"anon"}', true); end $$;

-- ── Off ──
select public.t_as(1);
set local role authenticated;
select is(public.feedback_open(), false, 'off until someone turns it on');
select throws_ok('select public.said(1)', 'P0001', 'Feedback isn''t open right now. Please call us.', 'and it says so');
reset role;
update public.app_settings set value = '{"enabled": true}' where key = 'beta_feedback';

-- ── Sending ──
select public.t_as(1);
set local role authenticated;
select is(public.said(1, 'The map is blank', public.t_user(1) || '/p.jpg'), public.f(1), 'sent');
select is(public.said(1, 'again'), public.f(1), 'sent twice is saved once');
select is(public.said(2, 'Not my photo', public.t_user(2) || '/p.jpg'), public.f(2), 'someone else''s photo');
select throws_ok('select public.said(3, ''   '')', '22023', 'Add a few words first.', 'nothing to say');
select throws_ok('select public.send_feedback(public.f(3), ''x'', ''rant'', ''hi'', ''/'')', '22023', null, 'only the three kinds');
select throws_ok('select * from public.feedback', '42501', null, 'nobody reads the table');
select throws_ok('select * from public.feedback_list()', '42501', null, 'or the list');
select throws_ok(format('select public.resolve_feedback(%L, true)', public.f(1)), '42501', null, 'or closes one');
reset role;
select is((select message || coalesce(photo_path, '-') from public.feedback where id = public.f(1)), 'The map is blank' || public.t_user(1) || '/p.jpg', 'the first words are kept');
select is((select photo_path from public.feedback where id = public.f(2)), null, 'and only their own photo');

-- ── It reaches the admin ──
select results_eq($$ select title, body, url from public.notifications where user_id = public.t_user(3) and body = 'The map is blank' $$, $$ values ('A tester hit a problem'::text, 'The map is blank'::text, '/reports'::text) $$, 'in their notifications, once');
select is((select count(*)::int from public.push_dispatches where user_id = public.t_user(3) and dedupe_key like 'feedback-%'), 2, 'and a push for each');
select is((select count(*)::int from public.notifications where user_id = public.t_user(2)), 0, 'and nobody else hears');

-- ── Not signed in ──
select public.nobody();
set local role anon;
select is(public.feedback_open(), true, 'someone who can''t sign in can ask');
select lives_ok('select public.said(4, ''I can''''t sign in'', public.t_user(1) || ''/p.jpg'')', 'and send');
select lives_ok('select public.said(n) from generate_series(5, 8) n', 'five from one phone');
select throws_ok('select public.said(9)', '54000', 'Please sign in to send more, or call us.', 'then no more today');
select lives_ok('select public.said(9, ''hi'', null, ''phone-2'')', 'another phone still can');
reset role;
select is((select user_id::text || photo_path from public.feedback where id = public.f(4)), null, 'no name and no photo');

-- ── The admin answers ──
select public.t_as(3);
set local role authenticated;
select is((select count(*)::int from public.feedback_list()), 8, 'all of it');
select results_eq(format('select name, can_answer, context ->> ''version'' from public.feedback_list() where id = %L', public.f(1)), $$ values ('Person 1'::text, true, '1.2.0'::text) $$, 'with who and which version');
select is((select can_answer from public.feedback_list() where id = public.f(4)), false, 'nobody to answer');
select lives_ok(format('select public.resolve_feedback(%L, true, ''Fixed in the next build'')', public.f(1)), 'answered');
select lives_ok(format('select public.resolve_feedback(%L, true, ''Fixed in the next build'')', public.f(1)), 'twice');
select lives_ok(format('select public.resolve_feedback(%L, true, ''Thanks'')', public.f(4)), 'an answer with nowhere to go is only kept');
select is((select count(*)::int from public.feedback_list(true)), 2, 'both moved');
select lives_ok(format('select public.resolve_feedback(%L, false)', public.f(4)), 'and back');
select throws_ok('select public.resolve_feedback(gen_random_uuid(), true)', 'P0002', null, 'a made-up one');
reset role;
select is((select count(*)::int from public.notifications where user_id = public.t_user(1) and title = 'About your feedback' and body = 'Fixed in the next build'), 1, 'the tester hears once');

-- ── A busy tester ──
insert into public.feedback (id, user_id, install_id, kind, message, screen) select gen_random_uuid(), public.t_user(2), 'p', 'idea', 'x', '/' from generate_series(1, 40);
select public.t_as(2);
set local role authenticated;
select throws_ok('select public.said(3)', '54000', null, 'forty a day');
reset role;

-- ── Email ──
select public.t_as(3);
set local role authenticated;
select throws_ok(format('select public.claim_feedback_email(%L)', public.f(1)), '42501', null, 'only the server');
reset role;
select public.t_server();
select is(public.claim_feedback_email(public.f(1)) ->> 'email', 'od-1@rapidual.test', 'who to reply to');
select is(public.claim_feedback_email(public.f(1)), null, 'one sender at a time');
select public.finish_feedback_email(public.f(1), 'email provider returned 500');
select isnt(public.claim_feedback_email(public.f(1)), null, 'a failure goes again');
select public.finish_feedback_email(public.f(1), null);
select is(public.claim_feedback_email(public.f(1)), null, 'and a success doesn''t');
select is(public.retry_feedback_emails(), 0, 'nothing is posted until the email is set up');

-- ── Leaving ──
select ok((select confdeltype = 'c' from pg_constraint where conrelid = 'public.feedback'::regclass and contype = 'f'), 'what someone sent goes with their account');
select * from finish();
rollback;
