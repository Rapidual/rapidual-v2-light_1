-- pgTAP for migration 0094. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

select is((select value from public.app_settings where key = 'big_stores'), '[]'::jsonb, 'nobody is approved to start');
select ok(not has_function_privilege('anon', 'public.big_stores()', 'execute') and not has_function_privilege('anon', 'public.set_big_store(text, boolean)', 'execute'), 'signed out: neither');

select public.t_as(1);
set local role authenticated;
select is(public.big_stores(), '{}'::text[], 'a customer sees none');
select throws_ok($$ select public.set_big_store('target', true) $$, '42501', 'Admins only', 'and can''t approve one');
reset role;

select public.t_as(3);
set local role authenticated;
select is(public.set_big_store('target', true), '{target}'::text[], 'an admin approves one');
select is(public.set_big_store('target', true), '{target}'::text[], 'twice is once');
select is(public.set_big_store('lowes', true), '{target,lowes}'::text[], 'and another');
select throws_ok($$ select public.set_big_store('Target; drop', true) $$, '22023', 'Pick a store.', 'only a store''s id');
select is(public.set_big_store('target', false), '{lowes}'::text[], 'and takes one back');
reset role;
select public.t_as(1);
set local role authenticated;
select is(public.big_stores(), '{lowes}'::text[], 'now customers see it');
reset role;

-- A setting someone typed wrong hides them all. It never breaks the page.
update public.app_settings set value = '{"target": true}' where key = 'big_stores';
select is(public.big_stores(), '{}'::text[], 'a broken setting shows none');

\ir 0094_rollback_body.sqlinc
select ok(to_regprocedure('public.big_stores()') is null and not exists (select 1 from public.app_settings where key = 'big_stores'), 'rolled back');
\ir 0094_apply_body.sqlinc
\ir 0094_apply_body.sqlinc
select is((select value from public.app_settings where key = 'big_stores'), '[]'::jsonb, 'and applied twice, still nobody');

select * from finish();
rollback;
