-- pgTAP for migration 0075. Local database only.

begin;
select plan(8);

select has_table('public', 'route_sustainability', 'sustainability table exists');
select has_column('public', 'route_sustainability', 'saved_m', 'saved meters are stored');
select has_column('public', 'route_sustainability', 'miles_saved', 'saved miles are stored');
select has_column('public', 'route_sustainability', 'co2_kg', 'co2 is stored');
select col_is_null('public', 'route_sustainability', 'driver_id', 'unassigned days can be stored');
select ok(
  (select relrowsecurity from pg_class where oid = 'public.route_sustainability'::regclass),
  'row level security is on'
);

\ir 0075_rollback_body.sqlinc
select hasnt_table('public', 'route_sustainability', 'rolls back');
\ir 0075_apply_body.sqlinc
select has_table('public', 'route_sustainability', 'and applies again');

select * from finish();
rollback;
