-- pgTAP for migration 0073. Local database only.

begin;
select plan(7);

select is(
  (select (value ->> 'intake_bags')::int from public.app_settings where key = 'routing_dispatch'),
  80,
  'intake default is 80 bags'
);
select has_table('public', 'routing_dispatch_days', 'dispatch days exist');
select is(
  (select relrowsecurity from pg_class where relname = 'routing_dispatch_days'),
  true,
  'dispatch days use RLS'
);
select is(public.routing_insertion_enabled(), false, 'insertion ranking stays off');

\ir 0073_rollback_body.sqlinc
select hasnt_table('public', 'routing_dispatch_days', 'rolls back');
\ir 0073_apply_body.sqlinc
select has_table('public', 'routing_dispatch_days', 'and applies again');
select is(
  (select (value ->> 'intake_bags')::int from public.app_settings where key = 'routing_dispatch'),
  80,
  'intake stays 80 after a second apply'
);

select * from finish();
rollback;
