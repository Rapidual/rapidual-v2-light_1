-- pgTAP for migration 0118. Local database only.
begin;
select no_plan();

create function pg_temp.server() returns void language sql as $$
  select set_config('request.jwt.claims', '{"role":"service_role"}', true), set_config('request.jwt.claim.role', 'service_role', true), set_config('request.jwt.claim.sub', '', true);
$$;
create function pg_temp.person() returns void language sql as $$
  select set_config('request.jwt.claims', '{"sub":"a1180000-0000-4000-8000-000000000001","role":"authenticated"}', true), set_config('request.jwt.claim.role', 'authenticated', true), set_config('request.jwt.claim.sub', 'a1180000-0000-4000-8000-000000000001', true);
$$;
create function pg_temp.h(n int) returns text language sql immutable as $$ select lpad(to_hex(n), 64, '0') $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

select is((select value ->> 'enabled' from public.app_settings where key = 'public_tracking_links'), 'false', 'links start off');
select is(public.public_tracking_links_enabled(), false, 'and the function agrees');

-- ── Nobody but the server ──
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.order_tracking_tokens'::regclass, 'public.tracking_link_feedback'::regclass, 'private.tracking_link_hits'::regclass)), 'every table has a row lock');
select pg_temp.person();
set local role authenticated;
select throws_ok('select * from public.order_tracking_tokens', '42501', null, 'a customer can''t read links');
select throws_ok('select * from public.tracking_link_feedback', '42501', null, 'or what people said');
select throws_ok($$ select public.issue_order_tracking_token(pg_temp.h(1), gen_random_uuid(), 'laundry', now() + interval '1 day') $$, '42501', null, 'or make one');
select throws_ok($$ select public.revoke_order_tracking_token(pg_temp.h(1)) $$, '42501', null, 'or end one');
reset role;
set local role anon;
select throws_ok('select * from public.order_tracking_tokens', '42501', null, 'neither can a visitor');
select throws_ok($$ select public.tracking_link_allow(pg_temp.h(1), 'ip', 'get') $$, '42501', null, 'or use up someone''s limit');
reset role;

-- ── The server ──
select pg_temp.server();
select throws_ok($$ select public.issue_order_tracking_token('the-raw-token', gen_random_uuid(), 'laundry', now()) $$, '22023', null, 'only a hash is ever kept');
select throws_ok($$ select public.issue_order_tracking_token(pg_temp.h(1), gen_random_uuid(), 'driver', now()) $$, '22023', null, 'for an order, and nothing else');
select isnt(public.issue_order_tracking_token(pg_temp.h(1), 'b1180000-0000-4000-8000-000000000001', 'laundry', now() + interval '1 day'), null, 'a link is made');
select is((select address_scope from public.order_tracking_tokens where token_hash = pg_temp.h(1)), 'neighborhood', 'and shows the neighborhood, not the street');
select throws_ok($$ select public.issue_order_tracking_token(pg_temp.h(1), gen_random_uuid(), 'laundry', now()) $$, '23505', null, 'the same one can''t be made twice');

select is((select count(*)::int from generate_series(1, 45) where public.tracking_link_allow(pg_temp.h(1), 'ip', 'get')), 40, 'forty looks a minute');
select is((select count(*)::int from generate_series(1, 10) where public.tracking_link_allow(pg_temp.h(1), 'ip', 'post')), 8, 'eight answers an hour');
select is(public.tracking_link_allow(pg_temp.h(2), 'ip', 'get'), true, 'one link''s limit isn''t another''s');
select is(public.tracking_link_allow(pg_temp.h(2), 'ip', 'delete'), false, 'and nothing else is allowed');

insert into public.tracking_link_feedback (token_id, order_id, rating) select id, order_id, 5 from public.order_tracking_tokens where token_hash = pg_temp.h(1);
select throws_ok($$ insert into public.tracking_link_feedback (token_id, order_id, rating) select id, order_id, 1 from public.order_tracking_tokens where token_hash = pg_temp.h(1) $$, '23505', null, 'one rating a link');

select is(public.revoke_order_tracking_token(pg_temp.h(1)), true, 'a link can be ended');
select isnt((select revoked_at from public.order_tracking_tokens where token_hash = pg_temp.h(1)), null, 'and stays ended');
select is(public.revoke_order_tracking_token(pg_temp.h(9)), false, 'one that never was, can''t');

-- ── Undo, and again ──
\ir 0118_rollback_body.sqlinc
select hasnt_table('public', 'order_tracking_tokens', 'undone');
select hasnt_table('private', 'tracking_link_hits', 'all of it');
\ir 0118_apply_body.sqlinc
\ir 0118_apply_body.sqlinc
select has_table('public', 'order_tracking_tokens', 'and it applies twice');
select is(public.public_tracking_links_enabled(), false, 'still off');
select * from finish();
rollback;
