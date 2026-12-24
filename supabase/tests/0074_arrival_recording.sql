-- pgTAP for migration 0074. Local database only.

begin;
select plan(9);

select has_column('public', 'stops', 'arrived_at', 'arrival stays');
select has_column('public', 'stops', 'departed_at', 'departure exists');
select is(
  (select attnotnull from pg_attribute where attrelid = 'public.stops'::regclass and attname = 'arrived_at' and not attisdropped),
  false,
  'arrival stays nullable'
);
select is(
  (select attnotnull from pg_attribute where attrelid = 'public.stops'::regclass and attname = 'departed_at' and not attisdropped),
  false,
  'departure stays nullable'
);
select has_table('public', 'routing_stop_events', 'event log exists');
select is(
  (select (value ->> 'geofence_m')::int from public.app_settings where key = 'routing_arrival'),
  75,
  'geofence default is 75 meters'
);

\ir 0074_rollback_body.sqlinc
select hasnt_table('public', 'routing_stop_events', 'rolls back');
\ir 0074_apply_body.sqlinc
select has_table('public', 'routing_stop_events', 'and applies again');
select has_column('public', 'stops', 'arrived_at', 'arrival remains after a second apply');

select * from finish();
rollback;
