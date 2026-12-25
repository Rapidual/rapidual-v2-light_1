-- pgTAP for migration 0081. Local database only.

begin;
select no_plan();
\ir on_demand_fixture.sqlinc

-- Later migrations write the same words in functions of their own (0083's refund_told).
create function public.says(p text) returns int language sql as $$
  select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosrc like '%' || $1 || '%' and p.proname not in ('says', 'refund_told') $$;

select is(public.says('It takes about 5 minutes'), 0, 'nothing promises how long Checkr takes');
select is(public.says('Finish your background check with Checkr.'''), 1, 'the notification still goes out');
select is(public.says('5 to 10 days'), 0, 'no refund is promised in plain days');
select is(public.says('5 to 10 business days'), 1, 'it says business days, like Stripe');

select public.t_as(1);
set local role authenticated;
select is(public.on_demand_rules() - 'night_start' - 'night_end', '{"search_seconds": 300, "wait_seconds": 300, "cancel_free_seconds": 120}'::jsonb, 'the app reads the real limits');
reset role;
update public.app_settings set value = value || '{"wait_seconds": 420}' where key = 'on_demand';
select is(public.on_demand_rules() ->> 'wait_seconds', '420', 'and follows them when they change');
select ok(not has_function_privilege('anon', 'public.on_demand_rules()', 'execute'), 'only for someone signed in');

\ir 0081_apply_body.sqlinc
select is(public.says('5 to 10 business days'), 1, 'running it again changes nothing');
\ir 0081_rollback_body.sqlinc
select is(public.says('5 to 10 days') + public.says('It takes about 5 minutes'), 2, 'rolls back');
select hasnt_function('public', 'on_demand_rules', 'and takes the function with it');
\ir 0081_apply_body.sqlinc
select has_function('public', 'on_demand_rules', 'and applies again');
select * from finish();
rollback;
