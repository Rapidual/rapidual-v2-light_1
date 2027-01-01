-- pgTAP for migration 0072. Local database only.

begin;
select plan(8);

select has_column('public', 'stops', 'arrived_at', 'stops record arrival');
select has_table('public', 'routing_eta_samples', 'eta samples exist');
select has_table('public', 'routing_eta_model', 'eta model exists');
select is(
  (select relrowsecurity from pg_class where relname = 'routing_eta_model'),
  true,
  'eta model uses RLS'
);
select is(public.routing_insertion_enabled(), false, 'insertion ranking stays off');

\ir 0072_rollback_body.sqlinc
select hasnt_table('public', 'routing_eta_model', 'rolls back');
\ir 0072_apply_body.sqlinc
select has_table('public', 'routing_eta_model', 'and applies again');
select has_column('public', 'stops', 'arrived_at', 'arrival column returns');

select * from finish();
rollback;
